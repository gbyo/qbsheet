//! Every plan the engine offers, played from the first round to the last with made-up scores.

use std::collections::{HashMap, HashSet};

use qb_engine::history::Actor;
use qb_engine::formats::Tier;
use qb_engine::plan::{offers, Shape};
use qb_engine::day::{NewDay, NewGame, NewGroup, NewStage};
use qb_engine::swaps::Style;
use qb_engine::sheet::{Scoresheet, SheetPlayer, SheetTeam};
use qb_engine::view::{self, OpenProtest, Live, LiveDevice, LiveGame, NextStep};
use qb_engine::*;

struct Dice(u64);
impl Dice {
    fn roll(&mut self, n: u64) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0 % n
    }
}

const ROUND_ROBIN: Command = Command::ChoosePlan { division: None, shape: Shape::RoundRobin { legs: 1, last_game: false }, force: false };

fn labels(ask: &view::Ask) -> Vec<&str> {
    ask.choices.iter().map(|c| c.label.as_str()).collect()
}

struct Day {
    h: History,
}
impl Day {
    fn new(teams: usize, rooms: u32, rounds: u32) -> Self {
        let mut day = Day { h: History::default() };
        let list: Vec<String> = (0..teams).map(|i| format!("School {} {}", i / 2, if i % 2 == 0 { "A" } else { "B" })).collect();
        day.go(Command::AddTeams { text: list.join("\n"), division: None, force: false });
        day.go(Command::SetRoomCount { count: rooms });
        day.go(Command::SetRounds { division: None, count: rounds });
        day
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
    fn t(&self) -> &Tournament {
        self.h.state()
    }
    fn room_final(&mut self, game: GameId, log: &str, points: [i32; 2]) {
        self.final_between(None, game, log, points);
    }
    fn final_between(&mut self, teams: Option<[TeamId; 2]>, game: GameId, log: &str, points: [i32; 2]) {
        let c = Command::RecordFinal { game, log: log.into(), teams, points, tossups: Some(20), protest: false, protests: vec![], qbj: None };
        if let Some(r) = self.h.prepare(&c, Actor::Room, 0).unwrap() {
            self.h.commit(r);
        }
    }

    fn begin(&mut self, game: GameId) -> [TeamId; 2] {
        let teams = self.t().sides(self.t().game(game).unwrap()).unwrap();
        let c = Command::RecordBegun { game, teams, rules: self.t().rules.clone() };
        if let Some(r) = self.h.prepare(&c, Actor::Room, 0).unwrap() {
            self.h.commit(r);
        }
        teams
    }
    fn undo(&mut self) -> Result<(), Refusal> {
        let r = self.h.prepare_undo(0)?;
        self.h.commit(r);
        Ok(())
    }
    /// Six teams, with a room scoring the first game of round 1.
    fn playing() -> (Self, GameId, [TeamId; 2]) {
        let mut day = Day::new(6, 3, 5);
        day.go(ROUND_ROBIN);
        day.go(Command::StartRound { round: 1 });
        let g = day.t().games[0].id;
        let teams = day.begin(g);
        (day, g, teams)
    }

    /// Do what the Run screen says until the day is over.
    fn play(&mut self, dice: &mut Dice) {
        for _ in 0..200 {
            let v = view::run(self.t(), &Live::default(), None);
            if v.finished {
                return;
            }
            match v.next.expect("a day that is not over always has a next step") {
                NextStep::StartRound { round, .. } => {
                    self.go(Command::StartRound { round });
                    let games: Vec<GameId> = self.t().games.iter().filter(|g| g.round == round && !self.t().is_off(g)).map(|g| g.id).collect();
                    for g in games {
                        let a = dice.roll(40) as i32 * 10;
                        let mut b = dice.roll(40) as i32 * 10;
                        if a == b {
                            b += 5;
                        }
                        self.room_final(g, &format!("log{g}"), [a, b]);
                    }
                }
                NextStep::SettleTie { stage, group, teams, .. } => {
                    self.go(Command::BreakTie { stage, group, order: teams.iter().map(|t| t.team).collect() })
                }
                NextStep::ConfirmBrackets { stage, groups, .. } => self.go(Command::ConfirmBrackets {
                    stage,
                    groups: groups.iter().map(|g| g.seats.iter().map(|s| s.team).collect()).collect(),
                }),
            }
        }
        let v = view::run(self.t(), &Live::default(), None);
        panic!("the day never ended: {:?}, stuck on {:?}, ties {:?}", self.t().plan, v.next, self.t().ties);
    }

    fn check(&self, about: &str) {
        let t = self.t();
        let mut met: HashMap<(TeamId, TeamId), u32> = HashMap::new();
        for round in 1..=t.last_round() {
            let (mut busy, mut rooms) = (HashSet::new(), HashSet::new());
            for g in t.games.iter().filter(|g| g.round == round && !t.is_off(g)) {
                let [a, b] = t.sides(g).unwrap_or_else(|| panic!("{about}: game without teams"));
                assert_ne!(a, b, "{about}: a team plays itself");
                assert!(busy.insert(a) && busy.insert(b), "{about}: a team plays twice in round {round}");
                assert!(rooms.insert(g.room.expect("every game has a room")), "{about}: a room is used twice");
                *met.entry((a.min(b), a.max(b))).or_default() += 1;
            }
        }
        let allowed = match t.plan.as_ref().unwrap() {
            Shape::RoundRobin { legs, last_game } => legs + *last_game as u32,
            // A stage that starts again may repeat a game, but only as often as that stage says.
            Shape::Stages { first, then, last_game, .. } => {
                let often = |t: &Tier| match t.style {
                    // Two teams can meet once before either has lost, once after, and in both finals.
                    Style::DoubleElimination => 4,
                    Style::RoundRobin => t.legs,
                    _ => 1,
                };
                let most = |tiers: &Vec<Tier>| tiers.iter().filter(|t| !t.carry).map(often).max().unwrap_or(0);
                often(first) + then.iter().map(most).sum::<u32>() + *last_game as u32
            }
            _ => 1,
        };
        assert!(met.values().all(|n| *n <= allowed), "{about}: an unplanned rematch");
        for s in &t.stages {
            for g in 0..s.groups.len() {
                let rows = standings::table(t, s.id, g).unwrap();
                assert_eq!(rows.len(), s.groups[g].slots.len());
                assert!(rows.windows(2).all(|w| w[0].rank <= w[1].rank));
            }
        }
        // The log alone gives the same tournament, and survives being written down.
        let text = serde_json::to_string(self.h.records()).unwrap();
        assert_eq!(History::load(serde_json::from_str(&text).unwrap()).state(), t, "{about}: replay differs");
    }
}

#[test]
fn every_offered_plan_can_be_played_to_the_end() {
    let mut dice = Dice(7);
    let mut played = 0;
    for teams in 2..=40 {
        for rounds in [5, 7, 9, 11] {
            let rooms = (teams as u32 / 2).max(1);
            for o in offers(teams, rooms, rounds).into_iter().filter(|o| o.fits && o.best) {
                let about = format!("{teams} teams, {rounds} rounds, {}", o.title);
                let mut day = Day::new(teams, rooms, rounds);
                day.go(Command::ChoosePlan { division: None, shape: o.shape.clone(), force: false });
                assert_eq!(day.t().last_round(), o.rounds, "{about}");
                day.play(&mut dice);
                day.check(&about);
                let last_game = o.shape.has_final();
                for team in &day.t().teams {
                    let n = day.t().games.iter().filter(|g| day.t().sides(g).unwrap().contains(&team.id)).count() as u32;
                    let extra = last_game as u32;
                    assert!(n >= o.games.0 && n <= o.games.1 + extra, "{about}: promised {:?}, played {n}", o.games);
                }
                played += 1;
            }
        }
    }
    assert!(played > 200, "only {played} plans were offered");
}

/// Every format the engine knows, whatever it needs, including wild cards and card systems.
#[test]
fn every_known_format_can_be_played_to_the_end() {
    let mut dice = Dice(5);
    for teams in (4..=36).chain([41, 48, 54, 64]) {
        for shape in qb_engine::formats::known(teams).into_iter().chain(qb_engine::formats::brackets(teams, 6)) {
            let about = format!("{teams} teams, {shape:?}");
            let mut day = Day::new(teams, teams as u32 / 2, 20);
            day.go(Command::ChoosePlan { division: None, shape, force: false });
            day.play(&mut dice);
            day.check(&about);
            let report = view::reports(day.t());
            assert!(report.finished, "{about}");
            assert_eq!((report.teams.len(), report.teams[0].rank), (teams, 1), "{about}");
        }
    }
}

#[test]
fn a_card_system_pairs_equal_records_and_keeps_rounds_that_began() {
    let mut day = Day::new(16, 8, 20);
    let shape = qb_engine::formats::read("16k4 > 4+4 / 4 / 4 > F").unwrap();
    day.go(Command::ChoosePlan { division: None, shape, force: false });
    assert!(day.try_go(Command::StartRound { round: 2 }).is_err(), "round 2 is not known yet");
    let play = |day: &mut Day, round: u32| {
        let games: Vec<GameId> = day.t().games.iter().filter(|g| g.round == round).map(|g| g.id).collect();
        for g in games {
            day.room_final(g, "x", [200, 100]);
        }
    };
    day.go(Command::StartRound { round: 1 });
    play(&mut day, 1);
    let sides = |day: &Day, round: u32| -> Vec<[TeamId; 2]> {
        day.t().games.iter().filter(|g| g.round == round).map(|g| day.t().sides(g).unwrap()).collect()
    };
    let first = day.t().games[0].clone();
    let before = sides(&day, 2);
    day.go(Command::EnterResult { game: first.id, points: [0, 10], outcome: Outcome::Played, sheet: None, settles: false, force: false });
    assert_ne!(sides(&day, 2), before, "a correction before round 2 changes who plays");
    day.go(Command::StartRound { round: 2 });
    let before = sides(&day, 2);
    let late = Command::EnterResult { game: first.id, points: [20, 10], outcome: Outcome::Played, sheet: None, settles: false, force: false };
    assert!(day.try_go(late).unwrap_err().can_force);
    day.go(Command::EnterResult { game: first.id, points: [20, 10], outcome: Outcome::Played, sheet: None, settles: false, force: true });
    assert_eq!(sides(&day, 2), before, "a round that began keeps its teams");
}

/// Two tossups' worth of a real box score, worked out by hand.
#[test]
fn reports_come_from_the_box_scores() {
    let mut day = Day::new(2, 1, 1);
    day.go(Command::ChoosePlan { division: None, shape: Shape::RoundRobin { legs: 1, last_game: false }, force: false });
    day.go(Command::SetPackets { division: None, names: vec!["Packet 1".into()], spare: None });
    let g = day.t().games[0].clone();
    let [a, b] = day.t().sides(&g).unwrap();
    let count = |n: u32, v: i32| serde_json::json!({ "number": n, "answer_type": { "value": v } });
    let player = |name: &str, heard: u32, counts: Vec<serde_json::Value>| {
        serde_json::json!({ "player": { "name": name }, "tossups_heard": heard, "answer_counts": counts })
    };
    let qbj = serde_json::json!({
        "tossups_read": 20,
        "overtime_tossups_read": 0,
        "match_teams": [
            { "team": { "name": day.t().team(a).unwrap().name }, "points": 200, "bonuses_heard": 8, "bonus_points": 110,
              "match_players": [player("Ana", 20, vec![count(2, 15), count(4, 10), count(1, -5)]), player("Bo", 10, vec![count(2, 10)])] },
            { "team": { "name": day.t().team(b).unwrap().name }, "points": 60, "bonuses_heard": 3, "bonus_points": 30,
              "match_players": [player("Cy", 20, vec![count(3, 10)])] },
        ],
        "match_questions": [
            { "question_number": 1, "buzzes": [{ "team": { "name": day.t().team(a).unwrap().name }, "player": { "name": "Ana" }, "result": { "value": 15 } }], "bonus_points": 20 },
            { "question_number": 2, "buzzes": [] },
        ],
    });
    let sent = Command::RecordFinal { game: g.id, log: "x".into(), teams: None, points: [200, 60], tossups: Some(20), protest: false, protests: vec![], qbj: Some(qbj) };
    let r = day.h.prepare(&sent, Actor::Room, 0).unwrap().unwrap();
    day.h.commit(r);

    let view = view::reports(day.t());
    assert_eq!(view.values, [15, 10, -5]);
    let ana = &view.players[0];
    assert_eq!((ana.name.as_str(), ana.points, ana.games, ana.per_regulation), ("Ana", 65, 1.0, Some(65.0)));
    let bo = view.players.iter().find(|p| p.name == "Bo").unwrap();
    assert_eq!((bo.games, bo.per_regulation), (0.5, Some(40.0)), "half a game at the same rate");
    let first = &view.teams[0];
    assert_eq!((first.line.team, first.line.counts.clone(), first.line.per_bonus), (a, vec![2, 6, 1], Some(13.75)));
    let round = &view.rounds[0];
    assert_eq!((round.packet.as_str(), round.conversion, round.power_rate), ("Packet 1", Some(11.0 / 20.0), Some(0.1)));
    assert_eq!((round.points_per_team, round.negs_per_regulation), (Some(130.0), Some(0.5)));
    assert_eq!(view.packets[0].questions.iter().map(|q| q.dead).collect::<Vec<_>>(), [0, 1]);

    let file = view::qbj(day.t());
    let ids: HashSet<&str> = file["objects"].as_array().unwrap().iter().filter_map(|o| o["id"].as_str()).collect();
    let text = file.to_string();
    let refs: Vec<&str> = text.split("\"$ref\":\"").skip(1).filter_map(|p| p.split('"').next()).collect();
    assert!(refs.len() > 10 && refs.iter().all(|r| ids.contains(r)), "every reference points at something in the file");
    let phase = &file["objects"][0]["phases"][0];
    let round = &phase["rounds"][0];
    assert_eq!((&phase["type"], &round["type"], &round["name"]), (&"Phase".into(), &"Round".into(), &"1".into()));
    assert!(phase["id"].is_string() && round["id"].is_string());
}

#[test]
fn a_file_adds_teams_and_fills_in_rosters() {
    let mut day = Day::new(4, 2, 3);
    let named = |n: &str, g: &str| Player { grade: g.into(), ..Player::named(n) };
    let team = |name: &str, players: Vec<Player>| NewTeam { name: name.into(), school: String::new(), players, tags: vec![], division: None };
    let (a, name) = (day.t().teams[0].id, day.t().teams[0].name.clone());
    day.go(Command::SetTeam { team: a, name: name.clone(), players: vec![named("Ana Ruiz", "")], tags: vec![], fixed: vec![] });
    let file = vec![team(&name, vec![named("ana ruiz", "11"), named("Bo Chen", "9")]), team("New School", vec![])];
    let import = Command::ImportTeams { day: None, teams: file, rules: None, details: None, force: false };
    day.go(import.clone());
    assert_eq!(day.t().teams.len(), 5);
    assert_eq!(day.t().teams[0].players, [named("Ana Ruiz", "11"), named("Bo Chen", "9")]);
    assert!(day.try_go(import).unwrap_err().message.contains("already here"));
}

#[test]
fn no_two_offers_share_a_name() {
    let mut same = vec![];
    for teams in 2..=64 {
        let mut seen = HashSet::new();
        same.extend(offers(teams, teams as u32 / 2, 12).into_iter().filter(|o| !seen.insert(o.title.clone())).map(|o| (teams, o.title)));
    }
    assert!(same.is_empty(), "{same:#?}");
}

#[test]
fn most_field_sizes_get_a_plan_for_an_ordinary_day() {
    for teams in 4..=64 {
        let list = offers(teams, teams as u32 / 2, 9);
        assert!(list.iter().any(|o| o.fits), "nothing to offer {teams} teams");
    }
}

/// The V1 bug this engine was started for: carried games were played again and nobody's record came along.
#[test]
fn pool_games_carry_over_and_are_not_replayed() {
    let mut day = Day::new(8, 4, 5);
    day.go(Command::ChoosePlan { division: None, shape: Shape::Pools { pools: 2, per_tier: 2 }, force: false });
    let mut dice = Dice(3);
    for round in 1..=3 {
        day.go(Command::StartRound { round });
        let games: Vec<GameId> = day.t().games.iter().filter(|g| g.round == round).map(|g| g.id).collect();
        for g in games {
            day.room_final(g, "x", [100 + dice.roll(200) as i32, 50]);
        }
    }
    while let Some(NextStep::SettleTie { stage, group, teams, .. }) = view::run(day.t(), &Live::default(), None).next {
        day.go(Command::BreakTie { stage, group, order: teams.iter().map(|t| t.team).collect() });
    }
    let Some(NextStep::ConfirmBrackets { stage, groups, .. }) = view::run(day.t(), &Live::default(), None).next else {
        panic!("expected brackets")
    };
    let top: Vec<TeamId> = groups[0].seats.iter().map(|s| s.team).collect();
    for (pool, seats) in [(0, [0, 1]), (1, [2, 3])] {
        let table = standings::table(day.t(), day.t().stages[0].id, pool).unwrap();
        let _ = seats;
        assert!(table[..2].iter().all(|r| top.contains(&r.team)), "the top two of each pool belong in the top bracket");
    }
    day.go(Command::ConfirmBrackets { stage, groups: groups.iter().map(|g| g.seats.iter().map(|s| s.team).collect()).collect() });
    let rows = standings::table(day.t(), stage, 0).unwrap();
    assert!(rows.iter().all(|r| r.wins + r.losses == 1), "each team brings its game against its pool rival");
    day.play(&mut dice);
    day.check("8 teams in two pools");
}

#[test]
fn a_second_different_score_waits_for_a_person() {
    let mut day = Day::new(4, 2, 3);
    day.go(Command::ChoosePlan { division: None, shape: Shape::RoundRobin { legs: 1, last_game: false }, force: false });
    let g = day.t().games[0].id;
    day.room_final(g, "one", [200, 100]);
    day.room_final(g, "one", [200, 100]);
    assert_eq!(day.h.records().iter().filter(|r| r.actor == Actor::Room).count(), 1, "a repeat changes nothing");
    day.room_final(g, "one", [210, 100]);
    assert_eq!(day.t().results[&g].points, [210, 100], "the same device may correct itself");
    day.room_final(g, "two", [90, 100]);
    assert_eq!(day.t().results[&g].points, [210, 100]);
    let v = view::run(day.t(), &Live::default(), None);
    let ask = v.round.unwrap().games[0].ask.clone().unwrap();
    assert_eq!(labels(&ask), ["Use 90–100", "Keep 210–100"]);
    day.go(ask.choices[0].command.clone());
    assert_eq!(day.t().results[&g].points, [90, 100]);
    assert!(day.t().held.is_empty());
}

#[test]
fn a_file_is_never_counted_or_lost_without_asking() {
    let mut day = Day::new(4, 2, 3);
    day.go(ROUND_ROBIN);
    let g = day.t().games[0].id;
    let file = |log: &str, points, qbj: Option<&str>| Command::RecordImport {
        game: g,
        log: log.into(),
        points,
        tossups: None,
        protest: false, protests: vec![],
        qbj: qbj.map(Into::into),
        why: HoldReason::Unknown,
    };
    let ask = |d: &Day| view::run(d.t(), &Live::default(), None).round.unwrap().games[0].ask.clone();
    day.go(file("a", [200, 100], None));
    assert!(day.t().results.is_empty());
    let next = view::run(day.t(), &Live::default(), None).next;
    assert!(matches!(next, Some(view::NextStep::StartRound { round: 1, .. })), "the other room still has to be told to start");
    day.go(file("b", [200, 100], None));
    assert_eq!(day.t().held.len(), 1, "the same score is one question");
    day.go(file("c", [150, 100], None));
    day.room_final(g, "room", [300, 100]);
    assert_eq!(day.t().held.len(), 2, "the room's own score does not answer what the files say");

    assert_eq!(labels(&ask(&day).unwrap()), ["Use 200–100", "Use 150–100", "Keep 300–100"]);
    let late = Command::SettleHeld { game: g, take: Some("gone".into()), settled: false };
    assert!(day.try_go(late).is_err(), "an answer to a question that is gone does nothing");
    // Turning down one file leaves the other waiting.
    day.go(Command::RefuseHeld { game: g, log: "a".into() });
    assert_eq!(labels(&ask(&day).unwrap()), ["Use 150–100", "Keep 300–100"]);
    day.go(ask(&day).unwrap().choices[0].command.clone());
    assert_eq!((day.t().results[&g].points, ask(&day)), ([150, 100], None));

    day.go(Command::EnterResult { game: g, points: [120, 100], outcome: Outcome::Played, sheet: None, settles: false, force: false });
    day.go(file("d", [120, 100], None));
    assert_eq!(ask(&day), None, "it says nothing new");
    day.go(file("d", [120, 100], Some("box score")));
    assert_eq!(labels(&ask(&day).unwrap()), ["Add statistics", "Don’t use it"]);
    assert!(day.try_go(file("e", [99_999, 0], None)).is_err());
}

#[test]
fn turning_down_a_file_does_not_ask_the_room_to_score_again() {
    let mut day = Day::new(4, 2, 3);
    day.go(ROUND_ROBIN);
    let g = day.t().games[0].id;
    day.go(Command::StartRound { round: 1 });
    day.go(Command::RecordImport {
        game: g,
        log: "file".into(),
        points: [200, 100],
        tossups: None,
        protest: false, protests: vec![],
        qbj: None,
        why: HoldReason::Unknown,
    });
    day.go(Command::RefuseHeld { game: g, log: "file".into() });
    assert!(day.t().held.is_empty() && day.t().again.is_empty() && day.t().results.is_empty());
}

#[test]
fn a_rooms_score_turned_down_is_asked_for_again_while_a_file_waits() {
    let mut day = Day::new(4, 2, 3);
    day.go(ROUND_ROBIN);
    day.go(Command::StartRound { round: 1 });
    let g = day.t().games[0].id;
    let why = HoldReason::Unknown;
    let file = Command::RecordImport { game: g, log: "file".into(), points: [150, 100], tossups: None, protest: false, protests: vec![], qbj: None, why };
    day.go(file);
    let room = Command::RecordFinal { game: g, log: "room".into(), teams: None, points: [200, 100], tossups: None, protest: true, protests: vec![], qbj: None };
    let r = day.h.prepare(&room, Actor::Room, 0).unwrap().unwrap();
    day.h.commit(r);
    day.go(Command::RefuseHeld { game: g, log: "room".into() });
    assert!(day.t().again.contains(&g) && day.t().held.len() == 1);
    day.go(Command::RefuseHeld { game: g, log: "file".into() });
    assert!(day.t().again.contains(&g) && day.t().held.is_empty());
}

#[test]
fn a_file_that_only_corrects_players_is_asked_about() {
    let mut day = Day::new(2, 1, 1);
    day.go(ROUND_ROBIN);
    let g = day.t().games[0].id;
    let sheet = |scorer: &str| {
        let player = serde_json::json!({ "player": { "name": scorer }, "tossups_heard": 20,
            "answer_counts": [{ "number": 1, "answer_type": { "value": 10 } }] });
        serde_json::json!({ "match_teams": [{ "match_players": [player] }, { "match_players": [] }] })
    };
    let file = |log: &str, scorer: &str| Command::RecordImport {
        game: g,
        log: log.into(),
        points: [10, 0],
        tossups: None,
        protest: false, protests: vec![],
        qbj: Some(sheet(scorer)),
        why: HoldReason::OtherApp,
    };
    day.go(file("first", "Ana"));
    let ask = |d: &Day| view::run(d.t(), &Live::default(), None).round.unwrap().games[0].ask.clone();
    day.go(ask(&day).unwrap().choices[0].command.clone());
    day.go(file("same", "Ana"));
    assert_eq!(ask(&day), None);
    day.go(file("corrected", "Bo"));
    assert_eq!(labels(&ask(&day).unwrap()), ["Use these statistics", "Don’t use it"]);
    day.go(ask(&day).unwrap().choices[0].command.clone());
    assert_eq!(view::reports(day.t()).players[0].name, "Bo");
}

#[test]
fn undo_takes_back_the_latest_change_but_never_a_played_game() {
    let mut day = Day::new(4, 2, 3);
    day.go(Command::ChoosePlan { division: None, shape: Shape::RoundRobin { legs: 1, last_game: false }, force: false });
    let g = day.t().games[0].id;
    day.go(Command::StartRound { round: 1 });
    day.go(Command::EnterResult { game: g, points: [10, 20], outcome: Outcome::Played, sheet: None, settles: false, force: false });
    let undo = |d: &mut Day| d.h.prepare_undo(0).map(|r| d.h.commit(r));
    undo(&mut day).unwrap();
    assert!(day.t().results.is_empty());
    day.room_final(g, "one", [200, 100]);
    undo(&mut day).unwrap();
    assert!(day.t().started.is_empty() && day.t().results.len() == 1, "undo skips the room's result");
    let refused = undo(&mut day).unwrap_err();
    assert!(refused.message.contains("games have started"), "{}", refused.message);
}

#[test]
fn a_team_that_leaves_keeps_its_games_and_frees_the_rest() {
    let mut day = Day::new(6, 3, 5);
    day.go(Command::ChoosePlan { division: None, shape: Shape::RoundRobin { legs: 1, last_game: false }, force: false });
    day.go(Command::StartRound { round: 1 });
    let games: Vec<GameId> = day.t().games.iter().filter(|g| g.round == 1).map(|g| g.id).collect();
    for g in games {
        day.room_final(g, "x", [100, 50]);
    }
    let gone = day.t().teams[2].id;
    day.go(Command::RemoveTeam { team: gone, force: false });
    let off = day.t().games.iter().filter(|g| day.t().is_off(g)).count();
    assert_eq!(off, 4);
    assert_eq!(day.t().results.len(), 3);
    day.play(&mut Dice(11));
}

#[test]
fn changing_the_field_before_play_keeps_a_working_schedule() {
    let mut day = Day::new(8, 4, 7);
    day.go(Command::ChoosePlan { division: None, shape: Shape::RoundRobin { legs: 1, last_game: false }, force: false });
    let first = day.t().teams[0].id;
    day.go(Command::RemoveTeam { team: first, force: false });
    assert_eq!(day.t().games.len(), 21);
    day.go(Command::AddTeams { text: "Late Arrival".into(), division: None, force: false });
    assert_eq!(day.t().games.len(), 28);
    let refused = day.try_go(Command::AddTeams { text: "late arrival".into(), division: None, force: false }).unwrap_err();
    assert!(refused.message.contains("twice"));
}

#[test]
fn a_room_far_behind_the_others_is_pointed_out() {
    let mut day = Day::new(8, 4, 7);
    day.go(Command::ChoosePlan { division: None, shape: Shape::RoundRobin { legs: 1, last_game: false }, force: false });
    day.go(Command::StartRound { round: 1 });
    let games: Vec<GameId> = day.t().games.iter().filter(|g| g.round == 1).map(|g| g.id).collect();
    let mut live = Live::default();
    let behind = |live: &Live| -> Vec<bool> {
        view::run(day.t(), live, None).round.unwrap().games.iter().map(|g| g.behind.is_some()).collect()
    };
    assert_eq!(behind(&live), [false; 4], "nobody is behind before anyone has begun");
    for (i, room) in day.t().rooms.iter().enumerate() {
        let id = format!("device{i}");
        live.devices.push(LiveDevice { id, name: "iPad".into(), room: room.id, connected: true, last_heard: None, waiting: false, number: None, who: None });
    }
    for (g, question) in games.iter().zip([12, 11, 6]) {
        live.games.insert(*g, LiveGame { points: [0, -5], question });
    }
    assert_eq!(behind(&live), [false, false, true, true], "six tossups in, and not begun at all");
    live.games.get_mut(&games[2]).unwrap().question = 7;
    assert_eq!(behind(&live), [false, false, false, true]);
}

#[test]
fn formats_that_need_more_start_with_the_smallest_step_up() {
    let more: Vec<u32> = offers(4, 2, 5).iter().filter(|o| !o.fits && o.best).map(|o| o.rounds).collect();
    assert_eq!(more, [6, 9]);
}

#[test]
fn a_score_below_zero_can_be_read() {
    let mut day = Day::new(4, 2, 3);
    day.go(Command::ChoosePlan { division: None, shape: Shape::RoundRobin { legs: 1, last_game: false }, force: false });
    let g = day.t().games[0].id;
    day.room_final(g, "one", [200, -5]);
    day.room_final(g, "two", [190, -5]);
    let ask = view::run(day.t(), &Live::default(), None).round.unwrap().games[0].ask.clone().unwrap();
    assert_eq!(labels(&ask), ["Use 190 to −5", "Keep 200 to −5"]);
}

/// Setup changes while games are being scored must keep the games, or ask before taking them away.
#[test]
fn setup_changes_never_quietly_replace_games_being_played() {
    let (day, ..) = Day::playing();
    let t = day.t().clone();
    let mut order: Vec<TeamId> = t.teams.iter().map(|x| x.id).collect();
    order.swap(0, 1);
    let rules = Rules { tossups: 24, ..t.rules.clone() };
    let shape = Shape::SomeRounds { rounds: 3 };
    let ask_first = |force| {
        [
            Command::AddTeams { text: "Late".into(), division: None, force },
            Command::OrderTeams { order: order.clone(), force },
            Command::ChoosePlan { division: None, shape: shape.clone(), force },
            Command::SetRules { rules: rules.clone(), force },
        ]
    };
    for (c, forced) in ask_first(false).into_iter().zip(ask_first(true)) {
        let mut day = Day { h: day.h.clone() };
        let refused = day.try_go(c.clone()).unwrap_err();
        assert!(refused.can_force && refused.message.contains("Games have started"), "{c:?}: {}", refused.message);
        assert_eq!(*day.t(), t);
        day.go(forced);
    }
    for c in [Command::SetRoomCount { count: 5 }, Command::SetRounds { division: None, count: 9 }] {
        let mut day = Day { h: day.h.clone() };
        day.go(c.clone());
        assert_eq!((&day.t().games, &day.t().started), (&t.games, &t.started), "{c:?}");
    }
}

#[test]
fn a_new_room_mid_round_can_take_a_game() {
    let (mut day, ..) = Day::playing();
    day.go(Command::SetRoomCount { count: 4 });
    let round = view::run(day.t(), &Live::default(), None).round.unwrap();
    let free = round.free_rooms[0].id;
    let g = round.games[1].id;
    day.go(Command::MoveGame { game: g, room: free });
    assert_eq!(day.t().game(g).unwrap().room, Some(free));
}

#[test]
fn a_format_chosen_before_the_rounds_were_counted_survives_a_new_room() {
    let mut h = History::default();
    for c in [Command::AddTeams { text: "A\nB\nC\nD\nE\nF".into(), division: None, force: false }, ROUND_ROBIN, Command::SetRoomCount { count: 4 }] {
        let r = h.prepare(&c, Actor::Director, 0).unwrap().unwrap();
        h.commit(r);
    }
    assert!(h.state().plan.is_some() && !h.state().games.is_empty());
}

#[test]
fn undo_stops_at_a_schedule_that_is_being_played() {
    let (mut day, g, _) = Day::playing();
    day.undo().unwrap();
    assert!(day.undo().unwrap_err().message.contains("games have started"));
    assert!(day.t().game(g).is_some());
}

/// The room scored a game that a new schedule threw away. The score waits, and is never given to other teams.
#[test]
fn a_result_for_a_replaced_schedule_waits_for_the_director() {
    let (mut day, g, teams) = Day::playing();
    let mut order: Vec<TeamId> = day.t().teams.iter().map(|x| x.id).collect();
    order.reverse();
    let old: HashSet<GameId> = day.t().games.iter().map(|g| g.id).collect();
    day.go(Command::OrderTeams { order, force: true });
    assert!(day.t().games.iter().all(|g| !old.contains(&g.id)), "numbers are never used twice");
    day.final_between(Some(teams), g, "one", [200, 100]);
    assert!(day.t().results.is_empty());
    let ask = view::run(day.t(), &Live::default(), None).strays[0].clone();
    assert!(ask.question.contains("not on the schedule"), "{}", ask.question);
    assert!(labels(&ask)[0].starts_with("Use it for round ") && labels(&ask)[1] == "Leave it out");
    day.go(ask.choices[0].command.clone());
    let (placed, result) = day.t().results.iter().next().map(|(g, r)| (*g, r.points)).unwrap();
    let points: HashMap<TeamId, i32> = day.t().sides(day.t().game(placed).unwrap()).unwrap().into_iter().zip(result).collect();
    assert_eq!((points[&teams[0]], points[&teams[1]]), (200, 100));
    assert!(day.t().strays.is_empty());
    day.final_between(Some(teams), g, "one", [210, 100]);
    let corrected = day.t().results[&placed].points;
    assert!(corrected.contains(&210) && day.t().strays.is_empty(), "a correction follows the game to where it was placed");
}

#[test]
fn numbers_are_not_used_again_after_an_undo() {
    let mut day = Day::new(6, 3, 5);
    day.go(ROUND_ROBIN);
    let old: HashSet<GameId> = day.t().games.iter().map(|g| g.id).collect();
    day.undo().unwrap();
    day.go(ROUND_ROBIN);
    assert!(day.t().games.iter().all(|g| !old.contains(&g.id)));
}

#[test]
fn a_room_taken_away_and_brought_back_is_the_same_room() {
    let mut day = Day::new(8, 4, 7);
    let before = day.t().rooms.clone();
    day.go(Command::SetRoomCount { count: 3 });
    day.go(Command::SetRoomCount { count: 4 });
    assert_eq!(day.t().rooms, before);
}

#[test]
fn every_different_score_stays_on_the_list_until_one_is_chosen() {
    let (mut day, g, _) = Day::playing();
    for (log, points) in [("one", [200, 100]), ("two", [210, 100]), ("three", [220, 100])] {
        day.room_final(g, log, points);
    }
    let ask = |d: &Day| view::run(d.t(), &Live::default(), None).round.unwrap().games[0].ask.clone();
    let a = ask(&day).unwrap();
    assert_eq!(a.question, "Different scores arrived: 200–100, 210–100 and 220–100.");
    assert_eq!(labels(&a), ["Use 210–100", "Use 220–100", "Keep 200–100"]);
    day.go(a.choices[0].command.clone());
    assert_eq!(day.t().results[&g].points, [210, 100]);
    assert!(ask(&day).is_none());
}

#[test]
fn a_score_the_director_turns_down_is_asked_for_again() {
    let (mut day, g, _) = Day::playing();
    day.room_final(g, "one", [100, 100]);
    let game = |d: &Day| view::run(d.t(), &Live::default(), None).round.unwrap().games[0].clone();
    let ask = game(&day).ask.unwrap();
    assert_eq!(labels(&ask), ["Accept the tie", "Wait for a new score"]);
    day.go(ask.choices[1].command.clone());
    assert_eq!(game(&day).state, view::GameState::Again);
    day.room_final(g, "one", [110, 100]);
    assert_eq!((game(&day).state, day.t().again.len()), (view::GameState::Final, 0));
}

/// A copy can be older than what rooms are scoring, so what a room mentions is taken.
#[test]
fn numbers_a_room_mentions_are_never_handed_out() {
    let mut day = Day::new(6, 3, 5);
    let c = Command::RecordBegun { game: 700, teams: [500, 600], rules: Rules::default() };
    let r = day.h.prepare(&c, Actor::Room, 0).unwrap().unwrap();
    day.h.commit(r);
    day.go(Command::AddTeams { text: "Late".into(), division: None, force: false });
    assert!(day.t().teams.last().unwrap().id > 700);
    let next = day.t().next_id;
    day.go(Command::SkipNumbers);
    day.go(Command::AddTeams { text: "Later".into(), division: None, force: false });
    assert!(day.t().teams.last().unwrap().id >= next + 10_000);
}

#[test]
fn a_corrected_score_replaces_the_one_that_was_waiting() {
    let (mut day, g, _) = Day::playing();
    day.room_final(g, "one", [100, 100]);
    day.room_final(g, "two", [110, 100]);
    day.room_final(g, "one", [110, 100]);
    let ask = view::run(day.t(), &Live::default(), None).round.unwrap().games[0].ask.clone().unwrap();
    assert_eq!(ask.question, "Two scoresheets now say 110–100.");
    assert_eq!(labels(&ask), ["Use 110–100", "Wait for a new score"]);
}

#[test]
fn a_correction_that_matches_the_counted_score_stops_waiting() {
    let (mut day, g, _) = Day::playing();
    let send = |day: &mut Day, log: &str, points: [i32; 2]| {
        let qbj = Some(Default::default());
        let c = Command::RecordFinal { game: g, log: log.into(), teams: None, points, tossups: None, protest: false, protests: vec![], qbj };
        if let Some(r) = day.h.prepare(&c, Actor::Room, 0).unwrap() {
            day.h.commit(r);
        }
    };
    send(&mut day, "one", [200, 100]);
    send(&mut day, "two", [210, 100]);
    assert_eq!(day.t().held.len(), 1);
    send(&mut day, "two", [200, 100]);
    assert!(day.t().held.is_empty() && day.t().again.is_empty());
    assert_eq!(day.t().results[&g].points, [200, 100]);
}

/// The director places a score and then edits it. A later word from that scoresheet is about the same game,
/// not about the next time those teams meet.
#[test]
fn an_edited_score_still_follows_its_scoresheet() {
    let mut day = Day::new(4, 2, 6);
    day.go(Command::ChoosePlan { division: None, shape: Shape::RoundRobin { legs: 2, last_game: false }, force: false });
    day.go(Command::StartRound { round: 1 });
    let g = day.t().games[0].id;
    let teams = day.begin(g);
    let mut order: Vec<TeamId> = day.t().teams.iter().map(|x| x.id).collect();
    order.reverse();
    day.go(Command::OrderTeams { order, force: true });
    day.final_between(Some(teams), g, "one", [200, 100]);
    let ask = view::run(day.t(), &Live::default(), None).strays[0].clone();
    day.go(ask.choices[0].command.clone());
    let placed = *day.t().results.keys().next().unwrap();
    day.go(Command::EnterResult { game: placed, points: [300, 0], outcome: Outcome::Played, sheet: None, settles: false, force: true });
    day.final_between(Some(teams), g, "one", [210, 100]);
    assert!(day.t().strays.is_empty(), "it is not offered for another game");
    assert_eq!(day.t().held.iter().map(|h| h.game).collect::<Vec<_>>(), [placed]);
    assert_eq!(day.t().results.len(), 1);
}

fn typed(tossups: u32, sides: [(&[(&str, u32, u32, u32)], i32); 2]) -> Scoresheet {
    let team = |(players, bonus_points): (&[(&str, u32, u32, u32)], i32)| SheetTeam {
        players: players
            .iter()
            .map(|(name, heard, tens, negs)| SheetPlayer { name: name.to_string(), heard: *heard, counts: vec![(10, *tens), (-5, *negs)] })
            .collect(),
        bonus_points,
        ..SheetTeam::default()
    };
    Scoresheet { tossups, teams: sides.map(team), ..Scoresheet::default() }
}

#[test]
fn a_paper_scoresheet_can_be_typed_in_and_changed() {
    let mut day = Day::new(4, 2, 3);
    day.go(ROUND_ROBIN);
    let g = day.t().games[0].clone();
    let enter = |points, sheet: &Scoresheet, force| {
        Command::EnterResult { game: g.id, points, outcome: Outcome::Played, sheet: Some(sheet.clone()), settles: false, force }
    };
    let mut paper = typed(20, [(&[("Ana", 20, 3, 1), ("Bo", 10, 2, 0)], 90), (&[("Cy", 20, 4, 0)], 60)]);
    let mut nameless = paper.clone();
    nameless.teams[0].players[1].name = String::new();
    let no = day.try_go(enter([135, 100], &nameless, true)).unwrap_err();
    assert!(!no.can_force && no.message.ends_with("has numbers but no name. Type the name, or clear the line."), "{}", no.message);
    let no = day.try_go(enter([140, 100], &paper, false)).unwrap_err();
    assert!(no.can_force);
    assert!(no.message.ends_with("adds up to 135, not 140."), "{}", no.message);
    paper.teams[1].players[0].heard = 3;
    let no = day.try_go(enter([135, 100], &paper, false)).unwrap_err();
    assert!(no.message.contains("Cy answered 4 tossups but heard 3."), "{}", no.message);
    paper.teams[1].players[0].heard = 20;
    (paper.moderator, paper.notes) = ("Mrs. Bell".into(), "Protest on 4".into());
    day.go(enter([135, 100], &paper, false));

    let r = view::reports(day.t());
    assert_eq!((r.typed, r.players.len()), (0, 3));
    let ana = r.players.iter().find(|p| p.name == "Ana").unwrap();
    assert_eq!((ana.points, ana.heard, ana.games), (25, 20, 1.0));
    let game = &r.games[0];
    assert_eq!((game.sides[0].bonuses_heard, game.sides[0].bonus_points), (5, 90));
    assert_eq!((game.moderator.as_str(), game.notes.as_str()), ("Mrs. Bell", "Protest on 4"));
    let first = day.t().sides(&g).unwrap()[0];
    assert_eq!(day.t().team(first).unwrap().players.len(), 2, "the next room has the names");

    // Opened again it is the same, and saving it unchanged does nothing.
    let shown = qb_engine::sheet::sheet(day.t(), g.id).unwrap();
    assert!(shown.filled && !shown.questions);
    assert_eq!(shown.sheet.teams[0].players[1], SheetPlayer { name: "Bo".into(), heard: 10, counts: vec![(10, 2)] });
    assert!(day.h.prepare(&enter([135, 100], &shown.sheet, false), Actor::Director, 0).unwrap().is_none());
}

/// A game a room scored keeps its question record while the answers match it.
#[test]
fn changing_a_rooms_box_score_keeps_what_still_fits() {
    let mut day = Day::new(4, 2, 3);
    day.go(ROUND_ROBIN);
    let g = day.t().games[0].id;
    let player = |name: &str, n: u32| serde_json::json!({ "player": { "name": name }, "tossups_heard": 20, "answer_counts": [{ "number": n, "answer": { "value": 10 } }] });
    let qbj = serde_json::json!({
        "tossups_read": 20,
        "serial": "A1",
        "match_teams": [{ "match_players": [player("Ana", 2)], "bonus_points": 30 }, { "match_players": [player("Cy", 1)], "bonus_points": 0 }],
        "match_questions": [{ "question_number": 1 }],
    });
    let c = Command::RecordFinal { game: g, log: "a".into(), teams: None, points: [50, 10], tossups: Some(20), protest: false, protests: vec![], qbj: Some(qbj) };
    day.go(c);
    let mut now = qb_engine::sheet::sheet(day.t(), g).unwrap();
    assert!(now.questions);
    now.sheet.scorekeeper = "Sam".into();
    let save = |s: &Scoresheet, a| Command::EnterResult { game: g, points: [a, 10], outcome: Outcome::Played, sheet: Some(s.clone()), settles: false, force: false };
    day.go(save(&now.sheet, 50));
    let kept = day.t().results[&g].qbj.clone().unwrap();
    assert!(kept["match_questions"].is_array() && kept["serial"] == "A1" && kept["scorekeeper"] == "Sam");
    now.sheet.teams[0].players[0].counts = vec![(10, 3)];
    day.go(save(&now.sheet, 60));
    assert!(day.t().results[&g].qbj.as_ref().unwrap().get("match_questions").is_none());
}

#[test]
fn rules_can_have_any_values_and_uneven_bonuses() {
    let mut day = Day::new(4, 2, 3);
    let rules = Rules { super_power: Some(20), more: vec![5, -10], bonus_total: Some(50), ..Rules::default() };
    let twice = Rules { more: vec![10], ..rules.clone() };
    assert!(day.try_go(Command::SetRules { rules: twice, force: false }).is_err());
    day.go(Command::SetRules { rules: rules.clone(), force: false });
    assert_eq!(rules.values(), [20, 15, 10, 5, -5, -10]);
    day.go(ROUND_ROBIN);
    let g = day.t().games[0].id;
    let mut paper = typed(20, [(&[("Ana", 20, 1, 0)], 50), (&[("Cy", 20, 0, 0)], 0)]);
    paper.teams[1].players[0].counts = vec![(5, 2), (-10, 1)];
    day.go(Command::EnterResult { game: g, points: [60, 0], outcome: Outcome::Played, sheet: Some(paper), settles: false, force: false });
    assert_eq!(view::reports(day.t()).values, rules.values());
    let file = view::qbj(day.t());
    let out = file["objects"].as_array().unwrap().iter().find(|o| o["type"] == "ScoringRules").unwrap();
    assert_eq!((out["maximum_bonus_score"].as_i64(), out.get("points_per_bonus_part")), (Some(50), None));
    assert_eq!(out["answer_types"].as_array().unwrap().len(), 6);
}

fn new_team(name: &str) -> NewTeam {
    NewTeam { name: name.into(), school: String::new(), players: vec![Player::named(format!("{name} One"))], tags: vec![], division: None }
}
fn new_group(name: &str, tier: u32, teams: &[usize], legs: u32) -> NewGroup {
    NewGroup { name: name.into(), tier, teams: teams.to_vec(), size: teams.len() as u32, legs, ..NewGroup::default() }
}
fn new_game(stage: usize, round: u32, teams: [usize; 2], points: [i32; 2]) -> NewGame {
    NewGame { stage, round, teams, tiebreaker: false, room: String::new(), points: Some(points), outcome: Outcome::Played, qbj: None }
}

/// Two pools of four, and brackets of four that keep the games already played.
fn eight(games: Vec<NewGame>) -> Command {
    let advance = vec![(0, vec![1, 2]), (1, vec![3, 4])];
    let pool = |name: &str, teams: &[usize]| NewGroup { advance: advance.clone(), ..new_group(name, 0, teams, 1) };
    let bracket = |name: &str, tier| NewGroup { size: 4, carry: true, ..new_group(name, tier, &[], 1) };
    let day = NewDay {
        stages: vec![
            NewStage { name: "Prelims".into(), rounds: (1, 3), groups: vec![pool("Red", &[0, 1, 2, 3]), pool("Blue", &[4, 5, 6, 7])], wild: vec![] },
            NewStage { name: "Playoffs".into(), rounds: (4, 5), groups: vec![bracket("Top", 0), bracket("Bottom", 1)], wild: vec![] },
        ],
        games,
        ..NewDay::default()
    };
    let teams = "ABCDEFGH".chars().map(|c| new_team(&format!("Team {c}"))).collect();
    Command::ImportTeams { teams, rules: None, details: None, day: Some(day), force: false }
}

/// Two pools that never meet, so the teams in each place share it.
#[test]
fn traded_places_come_back_from_a_file_even_when_others_share_one() {
    let placed = |places: Vec<u32>| {
        let groups = vec![new_group("Red", 0, &[0, 1], 1), new_group("Blue", 0, &[2, 3], 1)];
        let stage = NewStage { name: "Pools".into(), rounds: (1, 1), groups, wild: vec![] };
        let games = vec![new_game(0, 1, [0, 1], [200, 100]), new_game(0, 1, [2, 3], [200, 100])];
        let teams = "ABCD".chars().map(|c| new_team(&c.to_string())).collect();
        let mut day = Day { h: History::default() };
        let file = NewDay { stages: vec![stage], games, places, ..NewDay::default() };
        day.go(Command::ImportTeams { teams, rules: None, details: None, day: Some(file), force: false });
        let mut at: Vec<_> = view::reports(day.t()).teams.iter().map(|x| (x.rank, x.line.name.clone())).collect();
        at.sort();
        (at.iter().map(|(rank, name)| format!("{rank}{name}")).collect::<Vec<_>>().join(" "), day.t().swaps.len())
    };
    assert_eq!(placed(vec![]), ("1A 1C 3B 3D".into(), 0));
    assert_eq!(placed(vec![1, 3, 1, 3]), ("1A 1C 3B 3D".into(), 0), "nothing was traded");
    assert_eq!(placed(vec![3, 1, 1, 3]), ("1B 1C 3A 3D".into(), 1));
}

#[test]
fn a_day_begun_in_another_program_is_finished_here() {
    let mut day = Day { h: History::default() };
    day.go(eight(vec![
        new_game(0, 1, [0, 1], [200, 100]),
        new_game(0, 1, [2, 3], [200, 100]),
        new_game(0, 1, [4, 5], [200, 100]),
        new_game(0, 1, [6, 7], [200, 100]),
        new_game(0, 2, [0, 2], [200, 100]),
    ]));
    let t = day.t();
    assert_eq!((t.games.len(), t.results.len(), t.rooms.len()), (12 + 8, 5, 4));
    assert_eq!(t.started, [1, 2]);
    for round in 1..=5 {
        let sides: Vec<_> = t.games.iter().filter(|g| g.round == round).map(|g| (g.group, g.seats)).collect();
        assert_eq!(sides.len(), 4, "round {round}: {sides:?}");
    }
    // Every pair in a pool meets once.
    let met: HashSet<_> = t.games.iter().filter(|g| g.round < 4).map(|g| (g.group, g.seats[0].min(g.seats[1]), g.seats[0].max(g.seats[1]))).collect();
    assert_eq!(met.len(), 12);

    // The rest of the day runs as any other.
    let left: Vec<Game> = t.games.iter().filter(|g| g.round < 4 && !t.results.contains_key(&g.id)).cloned().collect();
    for g in left {
        let [a, b] = day.t().sides(&g).unwrap();
        let better = |x: TeamId| 400 - x as i32 * 10;
        day.go(Command::EnterResult { game: g.id, points: [better(a), better(b)], outcome: Outcome::Played, sheet: None, settles: false, force: false });
    }
    let Some(NextStep::ConfirmBrackets { stage, groups, .. }) = view::run(day.t(), &Live::default(), None).next else { panic!("no brackets") };
    assert_eq!(groups[0].seats.iter().map(|s| s.name.as_str()).collect::<HashSet<_>>(), HashSet::from(["Team A", "Team B", "Team E", "Team F"]));
    day.go(Command::ConfirmBrackets { stage, groups: groups.iter().map(|g| g.seats.iter().map(|s| s.team).collect()).collect() });
    // Nobody plays a team from their own pool again.
    for g in day.t().games.iter().filter(|g| g.round > 3) {
        let [a, b] = day.t().sides(g).unwrap().map(|x| day.t().teams.iter().position(|t| t.id == x).unwrap() / 4);
        assert_ne!(a, b);
    }
    let again = day.try_go(eight(vec![])).unwrap_err();
    assert!(!again.can_force && again.message.starts_with("Make a new tournament first"));
    // One undo takes the file back out.
    let mut other = Day { h: History::default() };
    other.go(eight(vec![new_game(0, 1, [0, 1], [200, 100])]));
    other.undo().unwrap();
    assert!(other.t().teams.is_empty() && other.t().games.is_empty());
}

#[test]
fn a_file_that_contradicts_itself_is_turned_away() {
    let mut day = Day { h: History::default() };
    for wrong in [new_game(0, 5, [0, 1], [1, 2]), new_game(0, 1, [0, 0], [1, 2]), new_game(0, 1, [0, 90], [1, 2]), new_game(7, 1, [0, 1], [1, 2])] {
        assert!(day.try_go(eight(vec![wrong])).is_err());
    }
    assert!(day.t().teams.is_empty());
}

#[test]
fn a_tiebreaker_settles_a_tie_and_counts_for_nothing_else() {
    let mut day = Day::new(4, 2, 3);
    day.go(ROUND_ROBIN);
    // Everyone ends up level: each team beats the one after it, and the rest are ties.
    for g in day.t().games.clone() {
        day.go(Command::EnterResult { game: g.id, points: [100, 100], outcome: Outcome::Played, sheet: None, settles: false, force: false });
    }
    let stage = day.t().stages[0].id;
    let ids: Vec<TeamId> = day.t().teams.iter().map(|x| x.id).collect();
    let rows = |day: &Day| standings::table(day.t(), stage, 0).unwrap();
    assert!(rows(&day).iter().all(|r| r.rank == 1 && r.level));
    day.go(Command::AddGame { round: 3, teams: [ids[3], ids[2]], room: None, tiebreaker: true, force: false });
    let g = day.t().games.last().unwrap().clone();
    assert!(!day.t().stage_done(stage), "the next stage waits for it");
    assert!(day.t().started.contains(&3));
    day.go(Command::EnterResult { game: g.id, points: [50, 90], outcome: Outcome::Played, sheet: None, settles: false, force: false });
    // The other two have not played one, so nobody is placed yet. The winner is listed first.
    let after = rows(&day);
    assert!(after.iter().all(|r| r.rank == 1 && r.level));
    let listed = |id| after.iter().position(|r| r.team == id).unwrap();
    assert!(listed(ids[2]) < listed(ids[3]));

    day.go(Command::AddGame { round: 3, teams: [ids[1], ids[0]], room: None, tiebreaker: true, force: false });
    let g = day.t().games.last().unwrap().id;
    day.go(Command::EnterResult { game: g, points: [50, 90], outcome: Outcome::Played, sheet: None, settles: false, force: false });
    let after = rows(&day);
    let at = |id| after.iter().find(|r| r.team == id).unwrap();
    assert_eq!([0, 1, 2, 3].map(|i| at(ids[i]).rank), [1, 3, 1, 3]);
    assert!(after.iter().all(|r| r.level && r.because.as_deref() == Some("Tiebreaker")));
    assert_eq!((at(ids[2]).played(), at(ids[2]).points_for), (3, 300));

    // Listed with the games, and counted in no total.
    let r = view::reports(day.t());
    assert_eq!(r.games.iter().filter(|g| g.tiebreaker).count(), 2);
    assert_eq!(r.rounds[2].games, 2, "round 3 is still its own two games");
    assert_eq!(r.overall.unwrap().games, 6);
    for team in &r.teams {
        let line = &team.line;
        assert_eq!((line.wins + line.losses + line.ties, line.points_for), (3, 300), "{}", line.name);
    }
    assert_eq!(r.typed, 6);
}

/// Three level teams, and the games between them that `winners` won, each as `(winner, loser)`.
fn play_offs(winners: &[(usize, usize)]) -> Vec<(usize, usize, bool)> {
    let mut day = Day::new(3, 1, 3);
    day.go(ROUND_ROBIN);
    for g in day.t().games.clone() {
        day.go(Command::EnterResult { game: g.id, points: [100, 100], outcome: Outcome::Played, sheet: None, settles: false, force: false });
    }
    let stage = day.t().stages[0].id;
    let ids: Vec<TeamId> = day.t().teams.iter().map(|x| x.id).collect();
    for (won, lost) in winners {
        day.go(Command::AddGame { round: 3, teams: [ids[*won], ids[*lost]], room: None, tiebreaker: true, force: false });
        let g = day.t().games.last().unwrap().id;
        day.go(Command::EnterResult { game: g, points: [90, 50], outcome: Outcome::Played, sheet: None, settles: false, force: false });
    }
    let rows = standings::table(day.t(), stage, 0).unwrap();
    let team = |id| ids.iter().position(|x| *x == id).unwrap();
    let mut out: Vec<_> = rows.iter().map(|r| (team(r.team), r.rank, r.level)).collect();
    out.sort_unstable();
    out
}

#[test]
fn a_tiebreaker_never_places_a_team_that_has_not_played_one() {
    let level = vec![(0, 1, true), (1, 1, true), (2, 1, true)];
    assert_eq!(play_offs(&[(0, 1)]), level);
    assert_eq!(play_offs(&[(0, 1), (2, 1)]), vec![(0, 1, true), (1, 3, false), (2, 1, true)]);
    assert_eq!(play_offs(&[(0, 1), (2, 0)]), vec![(0, 2, false), (1, 3, false), (2, 1, false)]);
    assert_eq!(play_offs(&[(0, 1), (1, 2), (2, 0)]), level, "a circle settles nothing");
}

#[test]
fn a_game_is_changed_all_at_once_or_not_at_all() {
    let mut day = Day::new(6, 4, 5);
    day.go(ROUND_ROBIN);
    let first: Vec<Game> = day.t().games.iter().filter(|g| g.round == 1).cloned().collect();
    let [a, b] = day.t().sides(&first[0]).unwrap();
    let [c, _] = day.t().sides(&first[1]).unwrap();
    let change = |teams, round, force| Command::ChangeGame { game: first[0].id, teams, round, room: None, force };

    // One question for both changes, and saying no to it leaves the trade undone too.
    let ask = day.try_go(change(Some([a, c]), 2, false)).unwrap_err();
    assert!(ask.can_force && ask.message.contains("already has a game in round 2"), "{}", ask.message);
    assert_eq!(day.t().sides(day.t().game(first[0].id).unwrap()), Some([a, b]));

    // Nothing is kept when the last step cannot be done.
    let no = day.try_go(Command::ChangeGame { game: first[0].id, teams: Some([a, c]), round: 1, room: Some(9999), force: true });
    assert!(!no.unwrap_err().can_force);
    assert_eq!(day.t().sides(day.t().game(first[0].id).unwrap()), Some([a, b]));

    day.go(change(Some([a, c]), 2, true));
    let moved = day.t().game(first[0].id).unwrap();
    assert_eq!((moved.round, day.t().sides(moved)), (2, Some([a, c])));
    assert!(day.t().sides(day.t().game(first[1].id).unwrap()).unwrap().contains(&b));
}

#[test]
fn removing_a_team_asks_before_it_replaces_a_schedule_changed_by_hand() {
    let mut day = Day::new(6, 4, 5);
    day.go(ROUND_ROBIN);
    day.go(Command::RemoveGame { game: day.t().games[0].id, force: false });
    let team = day.t().teams[0].id;
    let ask = day.try_go(Command::RemoveTeam { team, force: false }).unwrap_err();
    assert!(ask.can_force && ask.message.contains("by hand"), "{}", ask.message);
    assert_eq!(day.t().teams.len(), 6);
    day.go(Command::RemoveTeam { team, force: true });
    assert_eq!(day.t().teams.len(), 5);
}

#[test]
fn a_swiss_group_promises_its_own_rounds() {
    let tier = |groups: Vec<u32>, legs, style| Tier { groups, legs, carry: false, style };
    let shape = Shape::Stages {
        first: tier(vec![5, 5], 1, Style::RoundRobin),
        cards: 0,
        then: vec![vec![tier(vec![4], 3, Style::Swiss), tier(vec![6], 1, Style::RoundRobin)]],
        last_game: false,
        advantage: false,
    };
    assert_eq!(qb_engine::plan::check(&shape, 10, 5, 10).unwrap().games, (7, 9));
}

#[test]
fn games_can_be_added_moved_and_traded() {
    let mut day = Day::new(6, 4, 5);
    day.go(ROUND_ROBIN);
    let sides = |day: &Day, round: u32| -> Vec<[TeamId; 2]> {
        day.t().games.iter().filter(|g| g.round == round).map(|g| day.t().sides(g).unwrap()).collect()
    };
    let [[a, b], [c, d], _] = sides(&day, 1)[..] else { panic!() };
    let ask = day.try_go(Command::TradeTeams { round: 1, teams: [b, c], force: false }).unwrap_err();
    assert!(ask.can_force && ask.message.contains("also play each other"), "{}", ask.message);
    day.go(Command::TradeTeams { round: 1, teams: [b, c], force: true });
    assert_eq!(sides(&day, 1)[..2], [[a, c], [b, d]]);
    let g = day.t().games.iter().find(|g| g.round == 1).unwrap().id;
    let ask = day.try_go(Command::MoveRound { game: g, round: 2, force: false }).unwrap_err();
    assert!(ask.message.contains("already has a game in round 2"));
    day.go(Command::MoveRound { game: g, round: 6, force: true });
    assert_eq!((day.t().last_round(), day.t().stages[0].rounds.1), (6, 6));
    // Changing the schedule by hand is not lost by adding a room, and is asked about before it is made again.
    day.go(Command::SetRoomCount { count: 5 });
    assert_eq!(day.t().last_round(), 6);
    let order: Vec<TeamId> = day.t().teams.iter().rev().map(|x| x.id).collect();
    assert!(day.try_go(Command::OrderTeams { order, force: false }).unwrap_err().message.contains("by hand"));
    day.go(Command::RemoveGame { game: g, force: false });
    assert!(day.t().game(g).is_none());
    day.go(Command::AddGame { round: 1, teams: [a, c], room: None, tiebreaker: false, force: true });
    let added = day.t().games.last().unwrap().id;
    day.go(Command::EnterResult { game: added, points: [100, 50], outcome: Outcome::Played, sheet: None, settles: false, force: false });
    assert!(day.try_go(Command::RemoveGame { game: added, force: true }).is_err());
    let rows = standings::table(day.t(), day.t().stages[0].id, 0).unwrap();
    assert_eq!(rows.iter().find(|r| r.team == a).unwrap().wins, 1);
}

#[test]
fn two_final_places_can_be_traded_with_a_reason() {
    let mut day = Day::new(4, 2, 3);
    day.go(ROUND_ROBIN);
    for g in day.t().games.clone() {
        let [a, b] = day.t().sides(&g).unwrap();
        day.go(Command::EnterResult { game: g.id, points: [500 - a as i32, 500 - b as i32], outcome: Outcome::Played, sheet: None, settles: false, force: false });
    }
    let first = view::reports(day.t()).teams.iter().map(|x| x.line.team).collect::<Vec<_>>();
    let swap = |reason: &str| Command::SetSwaps { swaps: vec![PlaceSwap { teams: [first[0], first[1]], reason: reason.into() }] };
    assert!(day.try_go(swap(" ")).is_err());
    day.go(swap("Ineligible player"));
    let r = view::reports(day.t());
    assert_eq!([r.teams[0].line.team, r.teams[1].line.team], [first[1], first[0]]);
    assert_eq!(r.swaps[0].reason, "Ineligible player");
    let file = view::qbj(day.t());
    let team = file["objects"].as_array().unwrap().iter().find(|o| o["id"] == format!("Team_{}", first[1])).unwrap();
    assert_eq!(team["ranks"][0]["position"], 1, "a file has the places the director gave");
    day.go(Command::SetSwaps { swaps: vec![] });
    assert_eq!(view::reports(day.t()).teams[0].line.team, first[0]);
}

fn best_wins(day: &mut Day, round: u32) {
    let off = |day: &Day, g: &Game| day.t().is_off(g);
    let games: Vec<Game> = day.t().games.iter().filter(|g| g.round == round && !off(day, g)).cloned().collect();
    for g in games {
        let [a, b] = day.t().sides(&g).unwrap();
        day.go(Command::EnterResult { game: g.id, points: [500 - a as i32, 500 - b as i32], outcome: Outcome::Played, sheet: None, settles: false, force: false });
    }
}

#[test]
fn an_elimination_bracket_ranks_teams_by_how_far_they_got() {
    let mut day = Day::new(6, 3, 5);
    day.go(Command::ChoosePlan { division: None, shape: formats::read("6e").unwrap(), force: false });
    let ids: Vec<TeamId> = day.t().teams.iter().map(|x| x.id).collect();
    let first = view::run(day.t(), &Live::default(), Some(1)).round.unwrap();
    assert_eq!((first.games.len(), first.byes.len()), (2, 2), "the top two sit out the first round");
    let semis = view::run(day.t(), &Live::default(), Some(2)).round.unwrap();
    assert!(semis.games[0].names[1].starts_with("Winner of "), "{:?}", semis.games[0].names);
    for round in 1..=3 {
        day.go(Command::StartRound { round });
        best_wins(&mut day, round);
        let left = view::run(day.t(), &Live::default(), Some(round)).round.unwrap().byes;
        assert!(round == 1 || left.is_empty(), "a team that is out has no bye");
    }
    let v = view::reports(day.t());
    assert!(v.finished);
    let places: Vec<(usize, TeamId)> = v.teams.iter().map(|x| (x.rank, x.line.team)).collect();
    assert_eq!(places, [(1, ids[0]), (2, ids[1]), (3, ids[2]), (4, ids[3]), (5, ids[4]), (5, ids[5])]);
}

#[test]
fn a_second_final_is_played_only_if_it_is_needed() {
    let mut day = Day::new(4, 2, 9);
    day.go(Command::ChoosePlan { division: None, shape: formats::read("4d").unwrap(), force: false });
    let last = day.t().last_round();
    for round in 1..last {
        day.go(Command::StartRound { round });
        best_wins(&mut day, round);
    }
    assert!(view::reports(day.t()).finished, "the unbeaten team won, so it is over");
    let before = day.t().games.iter().find(|g| g.round == last - 1).unwrap().clone();
    let sides = day.t().sides(&before).unwrap();
    // The other team wins the first final instead.
    let points = if sides[0] < sides[1] { [10, 20] } else { [20, 10] };
    day.go(Command::EnterResult { game: before.id, points, outcome: Outcome::Played, sheet: None, settles: false, force: true });
    assert!(!view::reports(day.t()).finished);
    day.go(Command::StartRound { round: last });
    best_wins(&mut day, last);
    let v = view::reports(day.t());
    assert!(v.finished);
    assert_eq!(v.teams[0].line.team, sides[0].min(sides[1]));
}

#[test]
fn first_place_has_an_advantage_in_the_final_only_if_it_is_ahead() {
    // Six teams, everyone once. How many games second place is behind decides the final.
    for (upsets, finals) in [(0u32, 1), (1, 1), (2, 0)] {
        let mut day = Day::new(6, 3, 9);
        day.go(Command::ChoosePlan { division: None, shape: formats::read("6 > F2").unwrap(), force: false });
        let ids: Vec<TeamId> = day.t().teams.iter().map(|x| x.id).collect();
        for g in day.t().games.iter().filter(|g| g.round <= 5).cloned().collect::<Vec<_>>() {
            let [a, b] = day.t().sides(&g).unwrap();
            // Second place loses one game more to a lower team, or first place loses one.
            let seed = |x: TeamId| ids.iter().position(|i| *i == x).unwrap() as i32;
            let mut won = seed(a) < seed(b);
            let pair = [seed(a).min(seed(b)), seed(a).max(seed(b))];
            if upsets == 0 && pair == [0, 5] || upsets == 2 && pair == [1, 5] {
                won = !won;
            }
            let points = if won { [300, 100] } else { [100, 300] };
            day.go(Command::EnterResult { game: g.id, points, outcome: Outcome::Played, sheet: None, settles: false, force: false });
        }
        let Some(NextStep::ConfirmBrackets { stage, groups, .. }) = view::run(day.t(), &Live::default(), None).next else {
            panic!("no final")
        };
        day.go(Command::ConfirmBrackets { stage, groups: groups.iter().map(|g| g.seats.iter().map(|s| s.team).collect()).collect() });
        let on = |day: &Day| day.t().games.iter().filter(|g| g.round > 5 && !day.t().is_off(g)).count();
        if finals == 0 {
            assert_eq!(on(&day), 0, "two games ahead, so there is no final");
            assert!(view::reports(day.t()).finished);
            assert_eq!(view::reports(day.t()).teams[0].line.team, groups[0].seats[0].team);
            continue;
        }
        assert_eq!(on(&day), 1 + upsets as usize);
        // Second place wins the first final.
        let g = day.t().games.iter().find(|g| g.round == 6).unwrap().clone();
        day.go(Command::EnterResult { game: g.id, points: [100, 200], outcome: Outcome::Played, sheet: None, settles: false, force: false });
        assert_eq!(view::reports(day.t()).finished, upsets == 0);
        if upsets == 1 {
            day.go(Command::StartRound { round: 7 });
            let g = day.t().games.iter().find(|g| g.round == 7).unwrap().clone();
            assert_eq!(day.t().sides(&g).unwrap()[0], groups[0].seats[1].team);
            day.go(Command::EnterResult { game: g.id, points: [200, 100], outcome: Outcome::Played, sheet: None, settles: false, force: false });
        }
        let v = view::reports(day.t());
        assert!(v.finished);
        assert_eq!(v.teams[0].line.team, groups[0].seats[1].team);
    }
}

#[test]
fn swiss_rounds_pair_equal_records_and_never_repeat_a_game() {
    let mut dice = Dice(11);
    for teams in [8, 9, 14, 23, 32] {
        let mut day = Day::new(teams, teams as u32 / 2, 9);
        day.go(Command::ChoosePlan { division: None, shape: formats::read(&format!("{teams}s5")).unwrap(), force: false });
        assert!(day.try_go(Command::StartRound { round: 2 }).unwrap_err().message.contains("Finish the round"));
        day.play(&mut dice);
        day.check(&format!("{teams} teams, Swiss"));
        // Nobody sits out twice.
        let games = |id: TeamId| day.t().games.iter().filter(|g| day.t().sides(g).unwrap().contains(&id)).count();
        assert!(day.t().teams.iter().all(|x| games(x.id) >= 5 - teams % 2));
    }
}

#[test]
fn teams_that_do_not_play_on_are_ranked_by_all_their_games() {
    let mut day = Day::new(12, 6, 9);
    let shape = formats::read("6+6 > 4e / 8o").unwrap();
    let offer = plan::check(&shape, 12, 6, 9).unwrap();
    assert_eq!((offer.title.as_str(), offer.rounds, offer.games), ("2 pools of 6, top 4 play on, single elimination", 7, (5, 7)));
    day.go(Command::ChoosePlan { division: None, shape, force: false });
    day.play(&mut Dice(3));
    let t = day.t();
    let round = view::run(t, &Live::default(), Some(6)).round.unwrap();
    assert_eq!((round.games.len(), round.byes.len()), (2, 0), "a finished team has no bye");
    let v = view::reports(t);
    assert!(v.finished);
    let last = &v.stages[0].groups[1];
    assert_eq!((last.name.as_str(), last.rows.len()), ("Places 5–12", 8));
    assert!(last.rows.iter().all(|r| r.line.wins + r.line.losses + r.line.ties == 5), "all five pool games");
    let rates: Vec<f64> = last.rows.iter().map(|r| r.line.win_rate.unwrap()).collect();
    assert!(rates.windows(2).all(|w| w[0] >= w[1]), "{rates:?}");
    assert!(v.teams[4..].iter().all(|x| last.rows.iter().any(|r| r.line.team == x.line.team)));

    // Thirteen teams: the odd one out is finished as well.
    let mut day = Day::new(13, 6, 9);
    day.go(Command::ChoosePlan { division: None, shape: formats::read("6+7 > 6c / 6c / 1o").unwrap(), force: false });
    day.play(&mut Dice(4));
    assert_eq!(view::reports(day.t()).teams.len(), 13);
}

/// The shapes of tournaments that are too big for the ready-made list.
#[test]
fn the_largest_national_tournaments_can_be_played_to_the_end() {
    for (teams, text) in [
        // Pools, two regroupings and an advantaged final, as PACE has used for 72 teams.
        (72, "6+6+6+6+6+6+6+6+6+6+6+6 > 6+6+6+6 / 6+6+6+6 / 6+6+6+6 > 6+6 / 6+6 / 6+6 / 6+6 / 6+6 / 6+6 > F2"),
        // Cards for the first rounds, then the best records play double elimination and the rest are finished.
        (128, "128k7 > 48d / 80o"),
        (64, "64s8 > 16d / 48o"),
        (16, "16d"),
        (21, "7+7+7 > 6c+6c+6c / 3"),
    ] {
        let mut day = Day::new(teams, teams as u32 / 2, 40);
        let shape = formats::read(text).unwrap_or_else(|| panic!("{text}"));
        if let Err(why) = plan::check(&shape, teams, teams as u32 / 2, 40) {
            panic!("{text}: {why}");
        }
        day.go(Command::ChoosePlan { division: None, shape, force: false });
        day.play(&mut Dice(teams as u64));
        day.check(text);
        let v = view::reports(day.t());
        assert!(v.finished && v.teams.len() == teams, "{text}");
    }
}

#[test]
fn a_format_that_cannot_work_says_why() {
    let why = |text: &str, teams: usize| plan::check(&formats::read(text).unwrap(), teams, 20, 20).unwrap_err();
    assert_eq!(why("6+6 > 6 / 6", 13), "The pools hold 12 teams, and you have 13.");
    assert_eq!(why("6+6 > 6 / 4", 12), "The brackets hold 10 teams, and you have 12.");
    assert!(why("12k3", 12).contains("divides by 8"));
    assert!(why("6+6 > 4+4+4 > F", 12).contains("A final needs one or two brackets"));
    assert!(why("6+6 > 5c / 7c", 12).starts_with("Championship cannot keep earlier results"));
    assert!(why("6+6 > 6 / 1 / 5", 12).contains("at least 2 teams"));
    let o = plan::check(&formats::read("6+6 > 8e / 4").unwrap(), 12, 3, 7).unwrap();
    assert_eq!((o.fits, o.rounds, o.problem.as_deref()), (false, 8, Some("Needs 8 rounds and 6 rooms")));
}

#[test]
fn every_offer_can_be_taken_apart_and_put_back_together() {
    for teams in [5, 8, 12, 21, 24] {
        for o in offers(teams, 20, 20) {
            let again = plan::check(&o.parts, teams, 20, 20).unwrap_or_else(|e| panic!("{}: {e}", o.title));
            assert!(matches!(o.shape, Shape::SomeRounds { .. }) || again.stages == o.stages, "{}", o.title);
        }
    }
}

#[test]
fn a_yellowfruit_file_has_what_that_program_needs() {
    let mut day = Day::new(6, 3, 12);
    day.go(Command::ChoosePlan { division: None, shape: formats::read("3+3 > 4c / 2 > F").unwrap(), force: false });
    day.play(&mut Dice(5));
    let t = day.t();
    let file = view::yft(t);
    let all = &file["objects"][0];
    let kinds: Vec<&str> = all["phases"].as_array().unwrap().iter().map(|p| p["YfData"]["phaseType"].as_str().unwrap()).collect();
    assert_eq!(kinds, ["Prelim", "Playoff", "Finals"]);
    // It finds seeds by the team's name, and will not open a team without players.
    assert_eq!(all["YfData"]["seeds"][0]["$ref"], format!("Team_{}", t.teams[0].name));
    let teams: Vec<&serde_json::Value> = all["registrations"].as_array().unwrap().iter().flat_map(|r| r["teams"].as_array().unwrap()).collect();
    assert!(teams.iter().all(|x| x["players"].as_array().unwrap().len() == 1 && x["ranks"][0]["position"].is_u64()));
    let prelims = &all["phases"][0];
    assert_eq!(prelims["pools"][0]["YfData"]["autoAdvanceRules"][0]["ranksThatAdvance"], serde_json::json!([1, 2]));
    // A game that counts again says where.
    let again = |p: &serde_json::Value| {
        let games = p["rounds"].as_array().unwrap().iter().flat_map(|r| r["matches"].as_array().unwrap());
        games.filter(|m| !m["carryover_phases"].as_array().unwrap().is_empty()).count()
    };
    assert_eq!((again(prelims), again(&all["phases"][1])), (2, 0));
    assert_eq!(all["phases"][1]["pools"][0]["YfData"]["hasCarryover"], true);
    // The plain QBJ export says the same, or a program opening it forgets those results.
    let plain = view::qbj(t);
    let objects = plain["objects"].as_array().unwrap();
    let carried: Vec<&str> = objects.iter().filter_map(|o| o["carryover_phases"][0]["$ref"].as_str()).collect();
    assert_eq!(carried, [objects[0]["phases"][1]["id"].as_str().unwrap(); 2]);
}

#[test]
fn numbers_no_game_could_have_are_left_out() {
    let mut day = Day::new(4, 2, 3);
    day.go(ROUND_ROBIN);
    day.go(Command::StartRound { round: 1 });
    let game = day.t().games[0].clone();
    let huge = serde_json::json!({ "number": 2_000_000_000, "answer": { "value": 2_000_000_000 } });
    let side = serde_json::json!({ "match_players": [{ "player": { "name": "Ada" }, "tossups_heard": 20, "answer_counts": [huge] }] });
    let qbj = Some(serde_json::json!({ "match_teams": [side, side] }));
    let command = Command::RecordFinal { game: game.id, log: "x".into(), teams: None, points: [100, 50], tossups: Some(20), protest: false, protests: vec![], qbj };
    let record = day.h.prepare(&command, Actor::Room, 0).unwrap().unwrap();
    day.h.commit(record);
    let result = &day.t().results[&game.id];
    assert_eq!((result.points, result.qbj.is_none()), ([100, 50], true));
    view::reports(day.t());
    view::yft(day.t());
}

#[test]
fn formats_that_play_differently_are_both_offered() {
    let offered = offers(8, 4, 4);
    assert!(offered.iter().any(|o| matches!(o.shape, Shape::SomeRounds { .. })));
    let swiss = |t: &Tier| t.style == Style::Swiss;
    assert!(offered.iter().any(|o| matches!(&o.shape, Shape::Stages { first, .. } if swiss(first))));
}

/// The first game of a day, with a protest from the first team over question 12.
fn protested() -> (Day, GameId, Protest) {
    let (day, g, _) = Day::playing();
    let p = Protest { question: 12, team: Some(0), about: "Tossup answer".into(), text: "Should accept Turkey.".into() };
    (day, g, p)
}
fn sent(day: &mut Day, g: GameId, points: [i32; 2], protests: Vec<Protest>) {
    let c = Command::RecordFinal {
        game: g, log: "room".into(), teams: None, points, tossups: Some(20), protest: !protests.is_empty(), protests, qbj: None,
    };
    if let Some(r) = day.h.prepare(&c, Actor::Room, 0).unwrap() {
        day.h.commit(r);
    }
}
fn press(day: &mut Day, g: GameId, label: &str) {
    let run = view::run(day.t(), &Live::default(), None);
    let ask = run.round.unwrap().games.into_iter().find(|x| x.id == g).unwrap().ask.expect("a question");
    let labels: Vec<&String> = ask.choices.iter().map(|c| &c.label).collect();
    let choice = ask.choices.iter().find(|c| c.label.starts_with(label)).unwrap_or_else(|| panic!("no {label} in {labels:?}"));
    day.go(choice.command.clone());
}
fn open(day: &Day) -> Vec<OpenProtest> {
    view::run(day.t(), &Live::default(), None).protests
}

#[test]
fn a_protest_can_wait_while_its_game_counts() {
    let (mut day, g, p) = protested();
    let names = view::side_names(day.t(), day.t().game(g).unwrap());
    sent(&mut day, g, [210, 200], vec![p.clone()]);
    let run = view::run(day.t(), &Live::default(), None);
    let ask = run.round.unwrap().games[0].ask.clone().unwrap();
    assert_eq!(ask.details, [format!("{}, question 12, tossup answer: Should accept Turkey.", names[0])]);

    press(&mut day, g, "Count it for now");
    assert_eq!(day.t().results[&g].points, [210, 200]);
    let waiting = open(&day);
    assert_eq!((waiting.len(), waiting[0].round, &waiting[0].details), (1, 1, &ask.details));
    assert!(view::run(day.t(), &Live::default(), None).round.unwrap().games[0].protested);

    // The room fixes something else. The director has already said to count this one.
    sent(&mut day, g, [215, 200], vec![p]);
    assert_eq!((day.t().results[&g].points, day.t().held.len(), open(&day).len()), ([215, 200], 0, 1));

    day.go(Command::SettleProtest { game: g });
    assert!(open(&day).is_empty());
    assert!(day.try_go(Command::SettleProtest { game: g }).is_err());
    day.undo().unwrap();
    assert_eq!(open(&day).len(), 1);
    assert_eq!(day.t().results[&g].points, [215, 200], "undo touches only the protest");
}

#[test]
fn no_file_has_final_places_while_a_protest_is_open() {
    let mut day = Day::new(4, 2, 3);
    day.go(ROUND_ROBIN);
    for round in 1..=day.t().last_round() {
        day.go(Command::StartRound { round });
    }
    let games: Vec<GameId> = day.t().games.iter().map(|g| g.id).collect();
    let (last, rest) = games.split_last().unwrap();
    for g in rest {
        day.go(Command::EnterResult { game: *g, points: [200, 100], outcome: Outcome::Played, sheet: None, settles: false, force: false });
    }
    let protest = Protest { question: 12, team: Some(0), about: "Tossup answer".into(), text: "Should accept Turkey.".into() };
    sent(&mut day, *last, [210, 200], vec![protest]);
    press(&mut day, *last, "Count it for now");

    let places = |day: &Day| {
        let ranked = view::qbj(day.t())["objects"].as_array().unwrap().iter().any(|o| o["type"] == "Ranking");
        (view::reports(day.t()).finished, ranked, view::yft(day.t())["objects"][0]["YfData"]["finalRankingsReady"].clone())
    };
    let (finished, ranked, ready) = places(&day);
    assert_eq!((finished, ranked, ready), (false, false, serde_json::json!(false)));
    day.go(Command::SettleProtest { game: *last });
    let (finished, ranked, ready) = places(&day);
    assert_eq!((finished, ranked, ready), (true, true, serde_json::json!(true)));
}

#[test]
fn a_protest_ends_when_the_room_or_the_director_settles_it() {
    // The room settles it and sends the game again.
    let (mut day, g, p) = protested();
    sent(&mut day, g, [210, 200], vec![p.clone()]);
    press(&mut day, g, "Count it for now");
    sent(&mut day, g, [200, 200 + 5], vec![]);
    assert_eq!((day.t().results[&g].points, open(&day).len()), ([200, 205], 0));

    // The same, with nothing else changed.
    let (mut day, g, p) = protested();
    sent(&mut day, g, [210, 200], vec![p.clone()]);
    press(&mut day, g, "Count it for now");
    sent(&mut day, g, [210, 200], vec![]);
    assert!(open(&day).is_empty());

    // The director says so when the score arrives.
    let (mut day, g, p) = protested();
    sent(&mut day, g, [210, 200], vec![p.clone()]);
    press(&mut day, g, "Settled, use");
    assert!(open(&day).is_empty() && day.t().results.contains_key(&g));

    // The director types how it came out. A typed correction about something else leaves it open.
    let (mut day, g, p) = protested();
    sent(&mut day, g, [210, 200], vec![p.clone()]);
    press(&mut day, g, "Count it for now");
    let typed = |points, settles| Command::EnterResult { game: g, points, outcome: Outcome::Played, sheet: None, settles, force: true };
    day.go(typed([205, 200], false));
    assert_eq!(open(&day).len(), 1);
    day.go(typed([205, 200], true));
    assert!(open(&day).is_empty(), "even when the score itself stands");

    // An erased score takes its protest with it.
    let (mut day, g, p) = protested();
    sent(&mut day, g, [210, 200], vec![p]);
    press(&mut day, g, "Count it for now");
    day.go(Command::ClearResult { game: g, force: true });
    assert!(open(&day).is_empty());
}

#[test]
fn a_protest_with_no_details_is_still_one() {
    let (mut day, g, _) = protested();
    let c = Command::RecordFinal {
        game: g, log: "room".into(), teams: None, points: [210, 200], tossups: None, protest: true, protests: vec![], qbj: None,
    };
    let r = day.h.prepare(&c, Actor::Room, 0).unwrap().unwrap();
    day.h.commit(r);
    press(&mut day, g, "Count it for now");
    assert_eq!(open(&day)[0].details, ["The room did not say what the protest is about."]);
}

#[test]
fn another_devices_score_does_not_settle_a_protest() {
    let (mut day, g, p) = protested();
    sent(&mut day, g, [210, 200], vec![p]);
    press(&mut day, g, "Count it for now");
    day.room_final(g, "other", [190, 200]);
    press(&mut day, g, "Use 190");
    assert_eq!((day.t().results[&g].points, open(&day).len()), ([190, 200], 1));
    // Nor does that device correcting its own score later.
    day.room_final(g, "other", [185, 200]);
    assert_eq!((day.t().results[&g].points, open(&day).len()), ([185, 200], 1));
}

#[test]
fn a_settled_protest_does_not_come_back_with_its_scoresheet() {
    // Settled after counting for now, and settled as the score arrived.
    for label in ["Count it for now", "Settled, use"] {
        let (mut day, g, p) = protested();
        sent(&mut day, g, [210, 200], vec![p.clone()]);
        press(&mut day, g, label);
        if !open(&day).is_empty() {
            day.go(Command::SettleProtest { game: g });
        }
        // The room presses "Fix a mistake": once changing nothing, once changing something else.
        for points in [[210, 200], [215, 200]] {
            sent(&mut day, g, points, vec![p.clone()]);
            assert!(open(&day).is_empty() && day.t().held.is_empty(), "{label}");
            assert_eq!(day.t().results[&g].points, points);
        }
        // A protest nobody has ruled on still reaches the director.
        let other = Protest { question: 3, ..p.clone() };
        sent(&mut day, g, [220, 200], vec![p, other]);
        assert_eq!(day.t().held.len(), 1);
        assert_eq!(day.t().held[0].protests.len(), 1);
    }
}

#[test]
fn places_are_not_final_while_a_protest_is_open() {
    let (mut day, g, p) = protested();
    sent(&mut day, g, [210, 200], vec![p]);
    press(&mut day, g, "Count it for now");
    for _ in 0..100 {
        match view::run(day.t(), &Live::default(), None).next {
            Some(NextStep::StartRound { round, .. }) => {
                day.go(Command::StartRound { round });
                let games: Vec<GameId> = day.t().games.iter().filter(|x| x.round == round).map(|x| x.id).collect();
                for x in games {
                    day.room_final(x, &format!("log{x}"), [300 - x as i32, x as i32]);
                }
            }
            _ => break,
        }
    }
    for x in day.t().games.iter().map(|x| x.id).collect::<Vec<_>>() {
        if !day.t().results.contains_key(&x) {
            day.room_final(x, &format!("log{x}"), [300 - x as i32, x as i32]);
        }
    }
    assert!(!view::reports(day.t()).finished);
    day.go(Command::SettleProtest { game: g });
    assert!(view::reports(day.t()).finished);
}

#[test]
fn brackets_say_when_a_protest_could_change_them() {
    let mut day = Day::new(12, 6, 10);
    let shape = view::setup(day.t()).offers.into_iter().find(|o| o.stages.len() > 1).expect("a format with playoffs").shape;
    day.go(Command::ChoosePlan { division: None, shape, force: false });
    let p = Protest { question: 1, team: None, about: String::new(), text: "Clock.".into() };
    let mut first = None;
    for _ in 0..100 {
        match view::run(day.t(), &Live::default(), None).next.expect("something to do") {
            NextStep::StartRound { round, .. } => {
                day.go(Command::StartRound { round });
                let games: Vec<GameId> = day.t().games.iter().filter(|g| g.round == round).map(|g| g.id).collect();
                for g in games {
                    day.room_final(g, &format!("log{g}"), [300 - g as i32, g as i32]);
                    first.get_or_insert(g);
                }
            }
            NextStep::SettleTie { stage, group, teams, .. } => {
                day.go(Command::BreakTie { stage, group, order: teams.iter().map(|t| t.team).collect() })
            }
            NextStep::ConfirmBrackets { protested, .. } => {
                assert!(protested.is_empty());
                let g = first.unwrap();
                day.go(Command::ClearResult { game: g, force: true });
                sent(&mut day, g, [300 - g as i32, g as i32], vec![p.clone()]);
                press_any(&mut day, g, "Count it for now");
                let next = view::run(day.t(), &Live::default(), None).next;
                assert!(matches!(next, Some(NextStep::ConfirmBrackets { ref protested, .. }) if protested == &[1]), "{next:?}");
                return;
            }
        }
    }
    panic!("never reached the brackets");
}
/// As [`press`], for a round that is not on screen.
fn press_any(day: &mut Day, g: GameId, label: &str) {
    let round = day.t().game(g).unwrap().round;
    let run = view::run(day.t(), &Live::default(), Some(round));
    let ask = run.round.unwrap().games.into_iter().find(|x| x.id == g).unwrap().ask.expect("a question");
    day.go(ask.choices.into_iter().find(|c| c.label == label).unwrap().command);
}

#[test]
fn awards_go_to_the_right_teams_and_players() {
    let mut day = Day::new(4, 2, 3);
    day.go(ROUND_ROBIN);
    let teams: Vec<Team> = day.t().teams.clone();
    let tagged = |name: &str, tags: Vec<Tag>| Player { tags, ..Player::named(name) };
    // The last two teams are small schools, and one player on each team is on JV.
    for (i, x) in teams.iter().enumerate() {
        let tags = if i > 1 { vec![Tag::SmallSchool] } else { vec![] };
        let players = vec![tagged(&format!("Star {i}"), vec![]), tagged(&format!("Young {i}"), vec![Tag::JuniorVarsity])];
        day.go(Command::SetTeam { team: x.id, name: x.name.clone(), players, tags, fixed: vec![] });
    }
    let index = |id: TeamId| teams.iter().position(|x| x.id == id).unwrap();
    let mut games = day.t().games.clone();
    games.sort_by_key(|g| g.round);
    for g in &games {
        if !day.t().started.contains(&g.round) {
            day.go(Command::StartRound { round: g.round });
        }
        // The team that comes first on the list wins. Stars 1 and 2 score the same. The youngest play a quarter of
        // each game, and the first of them scores the most for that.
        let sides = day.t().sides(g).unwrap().map(index);
        let names: Vec<[String; 2]> = sides.iter().map(|i| [format!("Star {i}"), format!("Young {i}")]).collect();
        let tens = |i: usize| [6, 4, 4, 2][i];
        let lines: Vec<Vec<(&str, u32, u32, u32)>> = sides
            .iter()
            .zip(&names)
            .map(|(i, [star, young])| vec![(star.as_str(), 20, tens(*i), 0), (young.as_str(), 5, if *i == 0 { 2 } else { 1 }, 0)])
            .collect();
        let points = sides.map(|i| (tens(i) as i32 + if i == 0 { 2 } else { 1 }) * 10 + 40 - i as i32 * 10);
        let paper = typed(20, [(&lines[0], 40 - sides[0] as i32 * 10), (&lines[1], 40 - sides[1] as i32 * 10)]);
        day.go(Command::EnterResult { game: g.id, points, outcome: Outcome::Played, sheet: Some(paper), settles: false, force: true });
    }
    let awards = |day: &Day| view::reports(day.t()).awards;
    let set = |players, least_heard| Command::SetAwards { awards: Awards { teams: 2, players, least_heard, first_part: false } };
    day.go(set(2, 50));
    let made = awards(&day);
    assert_eq!(made.part, None, "a round robin has one part");
    let list = |rows: &[view::TeamWinner]| rows.iter().map(|x| (x.rank, index(x.team))).collect::<Vec<_>>();
    let of: Vec<(&str, Vec<(usize, usize)>)> = made.teams.iter().map(|a| (a.title.as_str(), list(&a.rows))).collect();
    assert_eq!(of, [("Top teams", vec![(1, 0), (2, 1)]), ("Top small school team", vec![(3, 2)])]);

    let names = |rows: &[view::PlayerWinner]| rows.iter().map(|x| (x.rank, x.name.clone())).collect::<Vec<_>>();
    let is = |rank: usize, name: &str| (rank, name.to_string());
    let top = &made.players[0];
    assert_eq!(names(&top.rows), [is(1, "Star 0"), is(2, "Star 1"), is(2, "Star 2")], "a tie for the last place counts for both");
    assert!(top.rows[1].shared && !top.rows[0].shared);
    assert_eq!(names(&top.left_out), [is(0, "Young 0"), is(0, "Young 1"), is(0, "Young 2"), is(0, "Young 3")]);
    assert_eq!(top.left_out[0].heard, Some(0.25));
    // A small school is marked on the team, and JV here on the player.
    assert_eq!((made.players[1].title.as_str(), names(&made.players[1].rows)), ("Top small school scorer", vec![is(1, "Star 2")]));
    assert_eq!((made.players[2].title.as_str(), made.players[2].rows.len()), ("Top JV scorer", 0));
    assert_eq!(made.players.len(), 3, "nobody is in the other groups");

    day.go(set(1, 25));
    let made = awards(&day);
    assert_eq!(names(&made.players[0].rows), [is(1, "Young 0")]);
    assert!(made.players[0].left_out.is_empty());
    assert_eq!(names(&made.players[2].rows), [is(1, "Young 0")]);
    day.go(set(0, 25));
    assert_eq!(awards(&day).players.len(), 2, "only the marks are left");
    assert!(day.try_go(set(5, 101)).is_err());
}

#[test]
fn player_awards_can_be_for_the_prelims_alone() {
    let mut day = Day::new(8, 4, 7);
    day.go(Command::ChoosePlan { division: None, shape: Shape::Pools { pools: 2, per_tier: 2 }, force: false });
    let first = view::reports(day.t()).awards;
    assert_eq!(first.part.as_deref(), Some("Prelims"));
    let score = |day: &mut Day, name: &str, tens: u32| {
        let round = day.t().games.iter().filter(|g| !day.t().results.contains_key(&g.id)).map(|g| g.round).min().unwrap();
        day.go(Command::StartRound { round });
        for g in day.t().games.clone().into_iter().filter(|g| g.round == round) {
            let [a, b] = day.t().sides(&g).unwrap();
            let (hero, other) = (day.t().teams[0].id, format!("Nobody {}", a.max(b)));
            let side = |id: TeamId| if id == hero { vec![(name, 20, tens, 0)] } else { vec![(other.as_str(), 20, 1, 0)] };
            let (one, two) = (side(a), side(b));
            let points = [&one, &two].map(|s| s[0].2 as i32 * 10);
            let points = if points[0] == points[1] { [points[0] + 5, points[1]] } else { points };
            day.go(Command::EnterResult { game: g.id, points, outcome: Outcome::Played, sheet: Some(typed(20, [(&one, 0), (&two, 0)])), settles: false, force: true });
        }
    };
    let ends = day.t().stages[0].rounds.1;
    (0..ends).for_each(|_| score(&mut day, "Early", 5));
    while let Some(NextStep::SettleTie { stage, group, teams, .. }) = view::run(day.t(), &Live::default(), None).next {
        day.go(Command::BreakTie { stage, group, order: teams.iter().map(|t| t.team).collect() });
    }
    let Some(NextStep::ConfirmBrackets { stage, groups, .. }) = view::run(day.t(), &Live::default(), None).next else { panic!("no brackets") };
    day.go(Command::ConfirmBrackets { stage, groups: groups.iter().map(|g| g.seats.iter().map(|s| s.team).collect()).collect() });
    score(&mut day, "Late", 9);
    let best = |day: &Day| view::reports(day.t()).awards.players[0].rows[0].name.clone();
    let set = |first_part| Command::SetAwards { awards: Awards { teams: 1, players: 1, least_heard: 0, first_part } };
    day.go(set(false));
    assert_eq!(best(&day), "Late");
    day.go(set(true));
    assert_eq!(best(&day), "Early");
}
