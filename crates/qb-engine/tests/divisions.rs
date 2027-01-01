//! Varsity and JV on the same day: separate fields that share the rooms and the rounds.

use std::collections::{BTreeMap, HashSet};

use qb_engine::history::Actor;
use qb_engine::plan::{offers, Shape};
use qb_engine::sheet::{Scoresheet, SheetPlayer, SheetTeam};
use qb_engine::view::{self, Live, NextStep};
use qb_engine::*;
use serde_json::{json, Value};

struct Dice(u64);
impl Dice {
    fn roll(&mut self, n: usize) -> usize {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 % n as u64) as usize
    }
}

#[derive(Default)]
struct Day {
    h: History,
}
impl Day {
    fn t(&self) -> &Tournament {
        self.h.state()
    }
    fn go(&mut self, c: Command) {
        self.try_go(c.clone()).unwrap_or_else(|r| panic!("{c:?} refused: {}", r.message));
    }
    fn try_go(&mut self, c: Command) -> Result<(), Refusal> {
        if let Some(r) = self.h.prepare(&c, Actor::Director, 0)? {
            self.h.commit(r);
        }
        Ok(())
    }
    fn refused(&mut self, c: Command) -> String {
        self.try_go(c.clone()).map_or_else(|r| r.message, |()| panic!("{c:?} went through"))
    }
    /// Divisions with this many teams each, all in the first one until they are moved.
    fn with(sizes: &[(&str, usize)], rooms: u32) -> Day {
        let mut day = Day::default();
        let list: Vec<String> = sizes.iter().flat_map(|(d, n)| (1..=*n).map(move |i| format!("{d} Team {i:02}"))).collect();
        day.go(Command::AddTeams { text: list.join("\n"), division: None, force: false });
        day.go(Command::SetRoomCount { count: rooms });
        day.go(divide(&sizes.iter().map(|(d, _)| (None, *d)).collect::<Vec<_>>()));
        for (i, (d, _)) in sizes.iter().enumerate() {
            let division = day.t().divisions[i].id;
            let teams = day.t().teams.iter().filter(|x| x.name.starts_with(&format!("{d} "))).map(|x| x.id).collect();
            day.go(Command::AssignTeams { teams, division, order: None, force: false });
        }
        day
    }
    fn id(&self, name: &str) -> DivisionId {
        self.t().divisions.iter().find(|d| d.name == name).unwrap().id
    }
    fn plan(&mut self, name: &str, shape: Shape) {
        let division = Some(self.id(name));
        self.go(Command::ChoosePlan { division, shape, force: false });
    }
    fn games(&self, name: &str) -> Vec<Game> {
        self.t().field(Some(self.id(name))).games.clone()
    }
    fn next(&self, name: &str) -> Option<NextStep> {
        view::run(&self.t().field(Some(self.id(name))), &Live::default(), None).next
    }
    fn score(&mut self, game: GameId, points: [i32; 2]) {
        self.go(Command::EnterResult { game, points, outcome: Outcome::Played, sheet: None, settles: false, force: true });
    }
    /// Settle ties and brackets that this division can settle now.
    fn settle(&mut self, name: &str) {
        while let Some(c) = self.next(name).and_then(answer) {
            self.go(c);
        }
    }
    fn play_round(&mut self, round: u32) {
        for name in self.t().divisions.iter().map(|d| d.name.clone()).collect::<Vec<_>>() {
            self.settle(&name);
        }
        self.go(Command::StartRound { round });
        for g in self.t().games.clone().into_iter().filter(|g| g.round == round) {
            // The team that was added first wins.
            let [a, b] = self.t().sides(&g).unwrap();
            self.score(g.id, if a < b { [300, 200] } else { [200, 300] });
        }
    }
}

fn divide(names: &[(Option<DivisionId>, &str)]) -> Command {
    let divisions = names.iter().map(|(id, name)| WantedDivision { id: *id, name: name.to_string(), teams: vec![] }).collect();
    Command::SetDivisions { divisions, force: false }
}
fn round_robin() -> Shape {
    Shape::RoundRobin { legs: 1, last_game: false }
}
/// Take what the Run screen suggests.
fn answer(step: NextStep) -> Option<Command> {
    match step {
        NextStep::StartRound { .. } => None,
        NextStep::SettleTie { stage, group, teams, .. } => {
            Some(Command::BreakTie { stage, group, order: teams.iter().map(|t| t.team).collect() })
        }
        NextStep::ConfirmBrackets { stage, groups, .. } => Some(Command::ConfirmBrackets {
            stage,
            groups: groups.iter().map(|g| g.seats.iter().map(|s| s.team).collect()).collect(),
        }),
    }
}

/// Numbers and rooms differ between two tournaments that are otherwise the same. Teams go by name, and games and stages
/// by their place in the list.
fn plain(t: &Tournament, value: &mut Value) {
    let at = |key: &str, id: u32| match key {
        "team" => t.team(id).map(|x| json!(x.name)),
        "id" | "game" => t.games.iter().position(|g| g.id == id).map(|i| json!(i)),
        "stage" => t.stages.iter().position(|s| s.id == id).map(|i| json!(i)),
        _ => None,
    };
    match value {
        Value::Object(all) => {
            for (key, v) in all.iter_mut() {
                if key == "room" || key == "room_name" {
                    *v = Value::Null;
                } else if let Some(new) = v.as_u64().and_then(|n| at(key, n as u32)) {
                    *v = new;
                } else {
                    plain(t, v);
                }
            }
        }
        Value::Array(all) => all.iter_mut().for_each(|v| plain(t, v)),
        _ => {}
    }
}
fn seen<T: serde::Serialize>(t: &Tournament, view: T) -> Value {
    let mut value = serde_json::to_value(view).unwrap();
    plain(t, &mut value);
    value
}
fn brackets(t: &Tournament) -> Vec<Vec<Option<Vec<String>>>> {
    let names = |ids: &Vec<TeamId>| ids.iter().map(|id| t.team(*id).unwrap().name.clone()).collect();
    t.stages.iter().map(|s| s.groups.iter().map(|g| g.teams.as_ref().map(names)).collect()).collect()
}

/// A made-up game, the same wherever it is played: few different scores, so that there are ties, and a box score.
fn played(names: [&str; 2], round: u32, seed: u64) -> ([i32; 2], Scoresheet) {
    let mut dice = Dice(names.iter().flat_map(|n| n.bytes()).fold(seed ^ (u64::from(round) << 7) | 1, |h, b| (h ^ u64::from(b)).wrapping_mul(0x0100_0000_01b3)));
    dice.roll(2);
    let mut tens = [dice.roll(4) as u32 + 1, dice.roll(4) as u32 + 1];
    if tens[0] == tens[1] {
        tens[dice.roll(2)] += 1;
    }
    let side = |i: usize| SheetTeam {
        players: vec![SheetPlayer { name: format!("{} Star", names[i]), heard: 20, counts: vec![(10, tens[i])] }],
        bonus_points: 0,
        ..SheetTeam::default()
    };
    (tens.map(|n| n as i32 * 10), Scoresheet { tossups: 20, teams: [side(0), side(1)], ..Scoresheet::default() })
}

fn play(day: &mut Day, game: GameId, seed: u64) {
    let g = day.t().game(game).unwrap().clone();
    let sides = day.t().sides(&g).unwrap().map(|id| day.t().team(id).unwrap().name.clone());
    let (points, sheet) = played([&sides[0], &sides[1]], g.round, seed);
    day.go(Command::EnterResult { game, points, outcome: Outcome::Played, sheet: Some(sheet), settles: false, force: true });
}

/// The one that matters most: a division is what the same teams would have had on a day of their own.
#[test]
fn a_division_goes_as_it_would_alone() {
    let mut dice = Dice(20_261_231);
    let mut kinds = HashSet::new();
    for case in 0..60u64 {
        let sizes: Vec<(&str, usize)> = ["Varsity", "JV", "Novice"][..2 + dice.roll(2)].iter().map(|d| (*d, 3 + dice.roll(12))).collect();
        let mut both = Day::with(&sizes, 40);
        let mut ties = vec![TieStep::HeadToHead, TieStep::PointsPerGame];
        if dice.roll(2) == 0 {
            ties.insert(dice.roll(3), TieStep::PlayOff);
        }
        both.go(Command::SetTieOrder { order: ties.clone() });
        let mut alone: Vec<(&str, Day)> = vec![];
        for (name, n) in &sizes {
            let mut own = Day::default();
            let list: Vec<String> = (1..=*n).map(|i| format!("{name} Team {i:02}")).collect();
            own.go(Command::AddTeams { text: list.join("\n"), division: None, force: false });
            own.go(Command::SetRoomCount { count: 40 });
            own.go(Command::SetTieOrder { order: ties.clone() });
            let all = offers(*n, 40, 12);
            let shape = all[dice.roll(all.len())].shape.clone();
            kinds.insert(std::mem::discriminant(&shape));
            let packets: Vec<String> = (1..=dice.roll(20)).map(|r| format!("{name} packet {r}")).collect();
            let division = Some(both.id(name));
            both.go(Command::ChoosePlan { division, shape: shape.clone(), force: false });
            both.go(Command::SetPackets { division, names: packets.clone(), spare: None });
            own.go(Command::ChoosePlan { division: None, shape, force: false });
            own.go(Command::SetPackets { division: None, names: packets, spare: None });
            alone.push((name, own));
        }
        assert!(!no_room_twice(both.t()), "case {case}");
        for round in 1..=both.t().last_round() + 1 {
            for (name, own) in &mut alone {
                // What has to be decided is the same, and so is what comes of it.
                loop {
                    let field = both.t().field(Some(both.id(name))).into_owned();
                    let (theirs, ours) = (both.next(name), view::run(own.t(), &Live::default(), None).next);
                    assert_eq!(seen(&field, &theirs), seen(own.t(), &ours), "case {case}, {name}, before round {round}");
                    let (Some(a), Some(b)) = (theirs.and_then(answer), ours.and_then(answer)) else { break };
                    both.go(a);
                    own.go(b);
                }
            }
            if round > both.t().last_round() {
                break;
            }
            both.go(Command::StartRound { round });
            for (name, own) in &mut alone {
                if own.t().last_round() < round {
                    continue;
                }
                own.go(Command::StartRound { round });
                let theirs = both.games(name);
                for i in 0..own.t().games.len() {
                    let ours = own.t().games[i].clone();
                    assert_eq!((ours.round, ours.seats), (theirs[i].round, theirs[i].seats));
                    if ours.round == round && !own.t().is_off(&ours) {
                        play(own, ours.id, case);
                        play(&mut both, theirs[i].id, case);
                    }
                }
            }
        }
        for (name, own) in &alone {
            let field = both.t().field(Some(both.id(name)));
            assert_eq!(brackets(&field), brackets(own.t()), "case {case}, {name}");
            assert_eq!(seen(&field, view::reports(&field)), seen(own.t(), view::reports(own.t())), "case {case}, {name}");
            assert_eq!(field.clashes().len(), 0);
            assert!(view::reports(&field).finished);
        }
        // The log makes the same tournament again.
        assert_eq!(History::load(both.h.records().to_vec()).state(), both.t());
    }
    assert!(kinds.len() >= 3, "several kinds of format came up");
}

fn no_room_twice(t: &Tournament) -> bool {
    let mut used = HashSet::new();
    !t.games.iter().all(|g| g.room.is_some_and(|r| used.insert((g.round, r))))
}

#[test]
fn a_tournament_without_divisions_is_its_own_field() {
    let mut day = Day::default();
    day.go(Command::AddTeams { text: "A\nB\nC\nD".into(), division: None, force: false });
    day.go(Command::ChoosePlan { division: None, shape: round_robin(), force: false });
    assert!(matches!(day.t().field(None), std::borrow::Cow::Borrowed(_)));
    assert_eq!(&*day.t().field(None), day.t());
    assert_eq!(day.t().fields(), [None]);
}

#[test]
fn the_first_division_takes_over_what_is_there() {
    let mut day = Day::default();
    day.go(Command::AddTeams { text: "A\nB\nC\nD\nE\nF".into(), division: None, force: false });
    day.go(Command::ChoosePlan { division: None, shape: round_robin(), force: false });
    day.go(Command::SetPackets { division: None, names: vec!["One".into(), "Two".into()], spare: None });
    day.go(Command::SetRounds { division: None, count: 7 });
    let before = day.t().clone();
    assert_eq!(day.refused(divide(&[(None, "Varsity")])), "Name at least two divisions.");
    assert_eq!(day.refused(divide(&[(None, "JV"), (None, "jv")])), "There are two divisions called jv.");
    day.go(divide(&[(None, "Varsity"), (None, "JV")]));
    let v = day.id("Varsity");
    let first = day.t().field(Some(v));
    assert_eq!((&first.plan, &first.packets, first.rounds_wanted), (&before.plan, &before.packets, Some(7)));
    assert_eq!((first.games.clone(), first.teams.len()), (before.games.clone(), 6));
    assert_eq!((&day.t().plan, day.t().packets.len()), (&None, 0));
    assert!(day.t().field(Some(day.id("JV"))).games.is_empty());

    // Two teams move, and only the first division needs a new schedule.
    let teams: Vec<TeamId> = day.t().teams[4..].iter().map(|x| x.id).collect();
    let jv = day.id("JV");
    day.go(Command::AssignTeams { teams, division: jv, order: None, force: false });
    assert_eq!(day.games("Varsity").len(), 6);
    // Back to one field, with everyone in it and the format that the first one had.
    day.go(divide(&[(Some(v), "Varsity")]));
    assert!(day.t().divisions.is_empty() && day.t().teams.iter().all(|x| x.division.is_none()) && day.t().stages.iter().all(|s| s.division.is_none()));
    assert_eq!((&day.t().plan, &day.t().packets, day.t().rounds_wanted), (&before.plan, &before.packets, Some(7)));
    assert_eq!(day.t().games.len(), 15);
    assert!(!no_room_twice(day.t()));
}

#[test]
fn a_pasted_list_can_make_the_divisions() {
    let mut day = Day::default();
    let text = "Greenwood\tVarsity\tAna\tBo\nRiverton\tVarsity\nGreenwood JV\tJV\tCy\nDixie JV\tJV\nLakeside";
    day.go(Command::AddTeams { text: text.into(), division: None, force: false });
    let names: Vec<&str> = day.t().divisions.iter().map(|d| d.name.as_str()).collect();
    assert_eq!(names, ["Varsity", "JV"]);
    let teams = |name: &str| day.t().field(Some(day.id(name))).teams.iter().map(|x| x.name.clone()).collect::<Vec<_>>();
    assert_eq!(teams("Varsity"), ["Greenwood", "Riverton", "Lakeside"], "one that does not say goes in the first");
    assert_eq!(teams("JV"), ["Greenwood JV", "Dixie JV"]);
    assert_eq!(day.t().teams[0].players.len(), 2);
    let ids: HashSet<u32> = day.t().teams.iter().map(|x| x.id).chain(day.t().divisions.iter().map(|d| d.id)).collect();
    assert_eq!(ids.len(), 7, "no number is used twice");
    // Everybody in one division is a tournament with one field.
    let mut one = Day::default();
    one.go(Command::AddTeams { text: "Greenwood\tVarsity\nRiverton\tVarsity".into(), division: None, force: false });
    assert!(one.t().divisions.is_empty());
    let jv = day.id("JV");
    day.go(Command::AddTeams { text: "Emerald".into(), division: Some(jv), force: false });
    assert_eq!(day.t().teams.last().unwrap().division, Some(jv));
}

#[test]
fn a_change_to_one_division_leaves_the_others_as_they_were() {
    let mut day = Day::with(&[("Varsity", 8), ("JV", 6)], 7);
    day.plan("Varsity", round_robin());
    day.plan("JV", round_robin());
    let (v, jv) = (day.id("Varsity"), day.id("JV"));
    day.go(Command::SetPackets { division: Some(v), names: vec!["V1".into(), "V2".into()], spare: Some(vec!["Spare".into()]) });
    // The same set can be read in both, but a spare is one that nobody hears.
    day.go(Command::SetPackets { division: Some(jv), names: vec!["V1".into(), "J2".into()], spare: None });
    let spare = Command::SetPackets { division: Some(jv), names: vec![], spare: Some(vec!["V2".into()]) };
    assert!(day.refused(spare).starts_with("V2 is a spare"));
    let before = day.t().field(Some(v)).into_owned();
    let same = |day: &Day| {
        let now = day.t().field(Some(v)).into_owned();
        (now.games, now.stages, now.packets, now.plan) == (before.games.clone(), before.stages.clone(), before.packets.clone(), before.plan.clone())
    };
    day.plan("JV", Shape::Pools { pools: 2, per_tier: 1 });
    assert!(same(&day) && !no_room_twice(day.t()));
    let last = day.t().teams.last().unwrap().id;
    day.go(Command::RemoveTeam { team: last, force: false });
    assert!(same(&day) && !no_room_twice(day.t()));
    assert_eq!(day.t().packet_for(&day.games("JV")[0]), Some("V1"));
    // Too few rooms are left for this one.
    day.go(Command::AddTeams { text: "JV Late 1\nJV Late 2\nJV Late 3\nJV Late 4\nJV Late 5".into(), division: Some(jv), force: false });
    assert!(day.t().field(Some(jv)).games.iter().all(|g| g.room.is_some()));
    assert!(same(&day) && !no_room_twice(day.t()));
    // A change to the rooms can change them all.
    day.go(Command::SetRoomCount { count: 12 });
    assert!(!no_room_twice(day.t()));
    assert_eq!(day.games("Varsity").len(), 28);
}

#[test]
fn rooms_go_to_whoever_needs_them_that_round() {
    // Six Varsity teams end with a final, which leaves two rooms that JV did not have before.
    let mut day = Day::with(&[("Varsity", 6), ("JV", 6)], 4);
    day.plan("Varsity", Shape::RoundRobin { legs: 1, last_game: true });
    let jv = Some(day.id("JV"));
    let no = day.refused(Command::ChoosePlan { division: jv, shape: round_robin(), force: false });
    assert_eq!(no, "That format needs 3 rooms, and the other divisions leave 1.");
    day.go(Command::SetRoomCount { count: 6 });
    day.plan("JV", Shape::RoundRobin { legs: 2, last_game: false });
    assert!(!no_room_twice(day.t()));
    let rooms = |round| day.games("JV").iter().filter(|g| g.round == round).map(|g| g.room.unwrap()).collect::<Vec<_>>();
    assert_ne!(rooms(5), rooms(6), "a room had Varsity in one round and JV in the next");
}

#[test]
fn divisions_never_play_each_other_and_stay_put_once_play_starts() {
    let mut day = Day::with(&[("Varsity", 4), ("JV", 4)], 5);
    day.plan("Varsity", round_robin());
    day.plan("JV", round_robin());
    let (v, jv) = (day.t().teams[0].id, day.t().teams[4].id);
    let apart = "Those teams are in different divisions, which do not play each other.";
    let add = |teams| Command::AddGame { round: 1, teams, room: None, tiebreaker: false, force: true };
    assert_eq!(day.refused(add([v, jv])), apart);
    assert_eq!(day.refused(Command::TradeTeams { round: 1, teams: [v, jv], force: true }), apart);
    let swap = PlaceSwap { teams: [v, jv], reason: "No".into() };
    assert_eq!(day.refused(Command::SetSwaps { swaps: vec![swap] }), apart);
    // Something changed by hand in one division is not asked about when the other changes.
    let game = day.games("Varsity")[0].id;
    day.go(Command::MoveRound { game, round: 2, force: true });
    day.plan("JV", Shape::RoundRobin { legs: 2, last_game: false });
    let again = Command::ChoosePlan { division: Some(day.id("Varsity")), shape: round_robin(), force: false };
    assert!(day.refused(again.clone()).starts_with("You changed the schedule by hand."));

    day.go(Command::StartRound { round: 1 });
    let forced = Command::ChoosePlan { division: Some(day.id("JV")), shape: round_robin(), force: true };
    assert!(day.refused(forced).starts_with("Rounds have started"));
    assert!(day.refused(Command::AssignTeams { teams: vec![v], division: day.id("JV"), order: None, force: true }).starts_with("Rounds have started"));
    assert!(day.refused(divide(&[])).starts_with("Rounds have started"));
    assert!(day.refused(Command::AddTeams { text: "New".into(), division: None, force: true }).starts_with("Rounds have started"));
    let names: Vec<_> = day.t().divisions.iter().map(|d| (Some(d.id), if d.name == "JV" { "Junior varsity" } else { "Varsity" })).collect();
    day.go(divide(&names));
    assert_eq!(day.t().divisions[1].name, "Junior varsity", "a name can still be put right");
}

#[test]
fn no_round_starts_while_a_division_has_no_schedule() {
    let mut day = Day::with(&[("Varsity", 4), ("JV", 4)], 5);
    day.plan("Varsity", round_robin());
    let start = Command::StartRound { round: 1 };
    assert_eq!(day.refused(start.clone()), "Choose a format for JV first.");
    day.plan("JV", round_robin());
    day.go(start);

    let mut short = Day::with(&[("Varsity", 4), ("JV", 1)], 5);
    short.plan("Varsity", round_robin());
    assert_eq!(short.refused(Command::StartRound { round: 1 }), "JV has one team. Add another, or move that one, first.");
}

#[test]
fn a_shorter_division_ends_first() {
    let mut day = Day::with(&[("Varsity", 8), ("JV", 4)], 6);
    day.go(Command::SetTieOrder { order: vec![TieStep::PlayOff, TieStep::PointsPerGame] });
    day.plan("Varsity", round_robin());
    day.plan("JV", round_robin());
    (1..=2).for_each(|r| day.play_round(r));
    // Every JV team but the last beats one other, so three are tied.
    day.go(Command::StartRound { round: 3 });
    let ids: Vec<TeamId> = day.t().field(Some(day.id("JV"))).teams.iter().map(|x| x.id).collect();
    for g in day.t().games.clone().into_iter().filter(|g| g.round <= 3) {
        let [a, b] = day.t().sides(&g).unwrap();
        let at = |id| ids.iter().position(|x| *x == id);
        let first = match (at(a), at(b)) {
            (Some(x), Some(y)) => (y == 3) || (x != 3 && (x + 1) % 3 == y),
            _ => a < b,
        };
        day.score(g.id, if first { [300, 200] } else { [200, 300] });
    }
    let Some(NextStep::SettleTie { teams, play: true, .. }) = day.next("JV") else { panic!("{:?}", day.next("JV")) };
    assert_eq!(teams.len(), 3);
    assert!(matches!(day.next("Varsity"), Some(NextStep::StartRound { round: 4, .. })), "nobody waits for JV");
    let whole = |day: &Day| view::run(day.t(), &Live::default(), None);
    let asked: Vec<_> = whole(&day).decisions.into_iter().map(|d| d.division.unwrap().name).collect();
    assert_eq!(asked, ["JV"], "the tie is asked about now, not after Varsity's last round");
    assert!(matches!(whole(&day).next, Some(NextStep::StartRound { round: 4, .. })), "and does not stop round 4");
    day.go(Command::StartRound { round: 4 });
    day.settle("JV");
    assert_eq!(day.next("JV"), None);
    assert!(whole(&day).decisions.is_empty() && !whole(&day).finished, "all is finished when Varsity is");
    assert!(view::reports(&day.t().field(Some(day.id("JV")))).finished);
    assert!(!view::reports(&day.t().field(Some(day.id("Varsity")))).finished);
    // A game JV adds now is in a room of its own, in a round it has or the one after its last.
    let add = |round| Command::AddGame { round, teams: [ids[0], ids[1]], room: None, tiebreaker: false, force: true };
    assert_eq!(day.refused(add(6)), "There is no round 6.");
    day.go(add(4));
    assert!(!no_room_twice(day.t()));
}

#[test]
fn a_late_team_joins_its_division() {
    let mut day = Day::with(&[("Varsity", 4), ("JV", 5)], 5);
    day.plan("Varsity", round_robin());
    day.plan("JV", round_robin());
    day.play_round(1);
    let spots = qb_engine::late::spots(day.t());
    let titles: Vec<&str> = spots.iter().map(|s| s.title.as_str()).collect();
    assert_eq!(titles, ["Join JV", "Join Varsity"], "JV has a bye to give");
    day.go(Command::JoinLate { name: "Late JV".into(), players: vec![], place: spots[0].place.clone() });
    let late = day.t().teams.last().unwrap().clone();
    assert_eq!(late.division, Some(day.id("JV")));
    let hers = day.t().games.iter().filter(|g| day.t().sides(g).is_some_and(|s| s.contains(&late.id))).count();
    assert_eq!(hers, 4, "it plays whoever has a bye");
    assert!(!no_room_twice(day.t()));
}

#[test]
fn every_card_stage_is_dealt() {
    let is_cards = |s: &Shape| matches!(s, Shape::Stages { cards: 1.., .. });
    let (n, shape) = (8..=36).find_map(|n| Some((n, offers(n, 40, 40).into_iter().map(|o| o.shape).find(is_cards)?))).unwrap();
    let mut day = Day::with(&[("Varsity", n), ("JV", n)], n as u32);
    day.plan("Varsity", shape.clone());
    day.plan("JV", shape);
    for round in 1..=2 {
        assert!(day.t().games.iter().filter(|g| g.round == round).all(|g| day.t().sides(g).is_some()), "round {round}");
        day.play_round(round);
    }
}

#[test]
fn undo_and_older_files() {
    let mut day = Day::with(&[("Varsity", 4), ("JV", 4)], 4);
    day.plan("Varsity", round_robin());
    let before = day.t().clone();
    day.plan("JV", round_robin());
    let undo = day.h.prepare_undo(0).unwrap();
    day.h.commit(undo);
    assert_eq!(Tournament { next_id: before.next_id, ..day.t().clone() }, before);

    // Nothing says which division before the event that an older Director stops at.
    let log = serde_json::to_value(day.h.records()).unwrap();
    let events: Vec<&Value> = log.as_array().unwrap().iter().flat_map(|r| r["events"].as_array().unwrap()).collect();
    let set = events.iter().position(|e| e["event"] == "divisions-set").unwrap();
    let says = |e: &Value| !e["division"].is_null() || e["teams"].as_array().is_some_and(|x| x.iter().any(|x| !x["division"].is_null()));
    assert!(events.iter().position(|e| says(e)).unwrap() > set);

    // Events from before there were divisions.
    let old = json!([
        { "event": "rounds-set", "count": 5 },
        { "event": "packets-set", "names": ["One"] },
        { "event": "plan-cleared" },
        { "event": "teams-added", "teams": [{ "id": 1, "name": "A", "school": "A", "players": [], "dropped": false }] },
    ]);
    let old: Vec<Event> = serde_json::from_value(old).unwrap();
    let mut t = Tournament::default();
    old.iter().for_each(|e| apply(&mut t, e));
    assert_eq!((t.rounds_wanted, t.packets.len(), t.teams[0].division), (Some(5), 1, None));
    let mut saved = serde_json::to_value(&t).unwrap();
    saved.as_object_mut().unwrap().remove("divisions");
    assert_eq!(serde_json::from_value::<Tournament>(saved).unwrap(), t);
}

/// The Setup screen names the divisions and says who is in them in one step, which one Undo takes back.
#[test]
fn naming_the_divisions_moves_the_teams_too() {
    let mut day = Day::default();
    let list: Vec<String> = (1..=10).map(|i| format!("Team {i:02}")).collect();
    day.go(Command::AddTeams { text: list.join("\n"), division: None, force: false });
    day.go(Command::ChoosePlan { division: None, shape: round_robin(), force: false });
    let teams: Vec<TeamId> = day.t().teams.iter().map(|x| x.id).collect();
    let wanted = |id, name: &str, teams: &[TeamId]| WantedDivision { id, name: name.into(), teams: teams.to_vec() };
    day.go(Command::SetDivisions { divisions: vec![wanted(None, "Varsity", &teams[..5]), wanted(None, "JV", &teams[5..])], force: false });
    let (varsity, jv) = (day.id("Varsity"), day.id("JV"));
    assert_eq!(day.t().teams.iter().filter(|x| x.division == Some(jv)).count(), 5);
    assert_eq!(day.t().plan_of(Some(varsity)), Some(&round_robin()), "Varsity keeps the format there was, with five teams");
    assert_eq!((day.games("Varsity").len(), day.games("JV").len()), (10, 0));

    // Moving one and putting it first is also one step.
    let moved = teams[9];
    let order: Vec<TeamId> = [moved].into_iter().chain(teams.iter().copied().filter(|x| *x != moved)).collect();
    day.go(Command::AssignTeams { teams: vec![moved], division: varsity, order: Some(order), force: false });
    assert_eq!(day.t().field(Some(varsity)).teams[0].id, moved);
    assert_eq!(day.games("Varsity").len(), 15);

    // And back to one field, which plays the format the first one had.
    day.go(Command::SetDivisions { divisions: vec![wanted(Some(varsity), "Varsity", &[])], force: false });
    assert!(day.t().divisions.is_empty() && day.t().teams.iter().all(|x| x.division.is_none()));
    assert_eq!(day.t().games.len(), 45);
}

#[test]
fn setup_says_what_each_division_has() {
    let mut day = Day::with(&[("Varsity", 8), ("JV", 5)], 7);
    day.plan("Varsity", round_robin());
    let view = view::setup(day.t());
    assert_eq!(view.divisions.iter().map(|d| (d.name.as_str(), d.rooms)).collect::<Vec<_>>(), [("Varsity", 7), ("JV", 3)]);
    assert!(view.offers.is_empty() && view.chosen.is_none(), "a format is a division's own");
    assert!(view.divisions[1].offers.iter().filter(|o| o.fits).all(|o| o.rooms <= 3));

    day.plan("JV", round_robin());
    day.go(Command::SetPackets { division: Some(day.id("JV")), names: (1..=5).map(|n| format!("Novice {n}")).collect(), spare: None });
    let schedule = view::setup(day.t()).schedule;
    let first = &schedule[0];
    assert_eq!((first.packet.as_str(), first.parts.len()), ("", 2), "no one packet is everybody's");
    let jv = &first.parts[1];
    assert_eq!((jv.division.name.as_str(), jv.packet.as_str(), jv.byes.len()), ("JV", "Novice 1", 1));
    assert_eq!(first.byes, jv.byes, "only JV has an odd number");
    assert!(first.games.iter().all(|g| g.division.as_ref().unwrap().name == if g.names[0].starts_with("JV") { "JV" } else { "Varsity" }));
    assert_eq!(schedule[6].parts.len(), 1, "JV is finished by round 7");
}

/// Both divisions reach their brackets at once. Each is asked about, and the round waits for both.
#[test]
fn every_division_is_asked_and_the_round_waits_for_them() {
    let mut day = Day::with(&[("Varsity", 8), ("JV", 8)], 8);
    let playoffs = Shape::Pools { pools: 2, per_tier: 2 };
    day.plan("Varsity", playoffs.clone());
    day.plan("JV", playoffs);
    let run = |day: &Day| view::run(day.t(), &Live::default(), None);
    let first = day.t().stages.iter().map(|s| s.rounds.0).filter(|r| *r > 1).min().expect("a second stage");
    for round in 1..first {
        day.go(Command::StartRound { round });
        for g in day.t().games.clone().into_iter().filter(|g| g.round == round) {
            let [a, b] = day.t().sides(&g).unwrap();
            // Whoever was added first wins by more, so nobody is level.
            day.score(g.id, if a < b { [300 - a as i32, 100] } else { [100, 300 - b as i32] });
        }
    }
    let view = run(&day);
    let names: Vec<_> = view.decisions.iter().map(|d| d.division.as_ref().unwrap().name.as_str()).collect();
    assert_eq!(names, ["Varsity", "JV"]);
    assert!(!matches!(view.next, Some(NextStep::StartRound { .. })), "neither has its brackets");
    day.settle("JV");
    let view = run(&day);
    assert_eq!(view.decisions.len(), 1);
    assert!(!matches!(view.next, Some(NextStep::StartRound { .. })), "Varsity still needs its own");
    day.settle("Varsity");
    let view = run(&day);
    assert!(view.decisions.is_empty() && matches!(view.next, Some(NextStep::StartRound { round, .. }) if round == first));
    let round = view.round.unwrap();
    assert_eq!(round.parts.len(), 2);
    assert!(round.games.iter().all(|g| g.division.is_some()));
}

/// Copying every result is the price of a field, and every screen pays it on every change.
#[test]
#[ignore = "prints how long it takes"]
fn how_long_a_field_takes() {
    let mut day = Day::with(&[("Varsity", 24), ("JV", 24), ("Novice", 16)], 40);
    for name in ["Varsity", "JV", "Novice"] {
        let n = day.t().field(Some(day.id(name))).teams.len();
        let shape = offers(n, 40, 10).remove(0).shape;
        day.plan(name, shape);
    }
    for round in 1..=day.t().last_round() {
        for name in ["Varsity", "JV", "Novice"] {
            day.settle(name);
        }
        day.go(Command::StartRound { round });
        for g in day.t().games.clone().into_iter().filter(|g| g.round == round) {
            play(&mut day, g.id, 1);
        }
    }
    let start = std::time::Instant::now();
    let sizes: BTreeMap<_, _> = day.t().fields().into_iter().map(|d| (d, day.t().field(d).games.len())).collect();
    println!("{sizes:?} fields in {:?}", start.elapsed());
    let start = std::time::Instant::now();
    day.t().fields().into_iter().for_each(|d| drop(view::reports(&day.t().field(d))));
    println!("every report in {:?}", start.elapsed());
}

#[test]
fn a_division_is_the_same_one_however_a_file_spaces_its_name() {
    let mut day = Day::default();
    let long = "A division with a name that is far too long to keep";
    let team = |name: &str, division: &str| NewTeam {
        name: name.into(),
        school: String::new(),
        players: vec![],
        tags: vec![],
        division: Some(division.into()),
    };
    let teams = vec![team("A", "Varsity"), team("B", "Middle  School"), team("C", " middle school "), team("D", long)];
    day.go(Command::ImportTeams { teams, rules: None, details: None, day: None, force: false });
    let of: Vec<String> = day.t().teams.iter().map(|x| day.t().division(x.division.unwrap()).unwrap().name.clone()).collect();
    assert_eq!(of, ["Varsity", "Middle School", "Middle School", &long[..40]]);
}
