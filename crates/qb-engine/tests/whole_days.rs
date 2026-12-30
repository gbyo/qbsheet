//! Every plan the engine offers, played from the first round to the last with made-up scores.

use std::collections::{HashMap, HashSet};

use qb_engine::history::Actor;
use qb_engine::formats::Tier;
use qb_engine::plan::{offers, Shape};
use qb_engine::sheet::{Scoresheet, SheetPlayer, SheetTeam};
use qb_engine::view::{self, Live, LiveDevice, LiveGame, NextStep};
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

const ROUND_ROBIN: Command = Command::ChoosePlan { shape: Shape::RoundRobin { legs: 1, last_game: false }, force: false };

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
        day.go(Command::AddTeams { text: list.join("\n"), force: false });
        day.go(Command::SetRoomCount { count: rooms });
        day.go(Command::SetRounds { count: rounds });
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
        let c = Command::RecordFinal { game, log: log.into(), teams, points, tossups: Some(20), protest: false, qbj: None };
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
                    let games: Vec<GameId> = self.t().games.iter().filter(|g| g.round == round).map(|g| g.id).collect();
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
            for g in t.games.iter().filter(|g| g.round == round) {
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
                let most = |tiers: &Vec<Tier>| tiers.iter().filter(|t| !t.carry).map(|t| t.legs).max().unwrap_or(0);
                first.legs + then.iter().map(most).sum::<u32>() + *last_game as u32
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
                day.go(Command::ChoosePlan { shape: o.shape.clone(), force: false });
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
        for shape in qb_engine::formats::known(teams) {
            let about = format!("{teams} teams, {shape:?}");
            let mut day = Day::new(teams, teams as u32 / 2, 20);
            day.go(Command::ChoosePlan { shape, force: false });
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
    day.go(Command::ChoosePlan { shape, force: false });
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
    day.go(Command::EnterResult { game: first.id, points: [0, 10], outcome: Outcome::Played, sheet: None, force: false });
    assert_ne!(sides(&day, 2), before, "a correction before round 2 changes who plays");
    day.go(Command::StartRound { round: 2 });
    let before = sides(&day, 2);
    let late = Command::EnterResult { game: first.id, points: [20, 10], outcome: Outcome::Played, sheet: None, force: false };
    assert!(day.try_go(late).unwrap_err().can_force);
    day.go(Command::EnterResult { game: first.id, points: [20, 10], outcome: Outcome::Played, sheet: None, force: true });
    assert_eq!(sides(&day, 2), before, "a round that began keeps its teams");
}

/// Two tossups' worth of a real box score, worked out by hand.
#[test]
fn reports_come_from_the_box_scores() {
    let mut day = Day::new(2, 1, 1);
    day.go(Command::ChoosePlan { shape: Shape::RoundRobin { legs: 1, last_game: false }, force: false });
    day.go(Command::SetPackets { names: vec!["Packet 1".into()] });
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
    let sent = Command::RecordFinal { game: g.id, log: "x".into(), teams: None, points: [200, 60], tossups: Some(20), protest: false, qbj: Some(qbj) };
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
}

#[test]
fn a_file_adds_teams_and_fills_in_rosters() {
    let mut day = Day::new(4, 2, 3);
    let named = |n: &str, g: &str| Player { grade: g.into(), ..Player::named(n) };
    let team = |name: &str, players: Vec<Player>| NewTeam { name: name.into(), school: String::new(), players, tags: vec![] };
    let (a, name) = (day.t().teams[0].id, day.t().teams[0].name.clone());
    day.go(Command::SetTeam { team: a, name: name.clone(), players: vec![named("Ana Ruiz", "")], tags: vec![] });
    let file = vec![team(&name, vec![named("ana ruiz", "11"), named("Bo Chen", "9")]), team("New School", vec![])];
    let import = Command::ImportTeams { teams: file, rules: None, details: None, force: false };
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
    day.go(Command::ChoosePlan { shape: Shape::Pools { pools: 2, per_tier: 2 }, force: false });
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
    day.go(Command::ChoosePlan { shape: Shape::RoundRobin { legs: 1, last_game: false }, force: false });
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
        protest: false,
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
    let late = Command::SettleHeld { game: g, take: Some("gone".into()) };
    assert!(day.try_go(late).is_err(), "an answer to a question that is gone does nothing");
    // Turning down one file leaves the other waiting.
    day.go(Command::RefuseHeld { game: g, log: "a".into() });
    assert_eq!(labels(&ask(&day).unwrap()), ["Use 150–100", "Keep 300–100"]);
    day.go(ask(&day).unwrap().choices[0].command.clone());
    assert_eq!((day.t().results[&g].points, ask(&day)), ([150, 100], None));

    day.go(Command::EnterResult { game: g, points: [120, 100], outcome: Outcome::Played, sheet: None, force: false });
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
        protest: false,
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
    let file = Command::RecordImport { game: g, log: "file".into(), points: [150, 100], tossups: None, protest: false, qbj: None, why };
    day.go(file);
    let room = Command::RecordFinal { game: g, log: "room".into(), teams: None, points: [200, 100], tossups: None, protest: true, qbj: None };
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
        protest: false,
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
    day.go(Command::ChoosePlan { shape: Shape::RoundRobin { legs: 1, last_game: false }, force: false });
    let g = day.t().games[0].id;
    day.go(Command::StartRound { round: 1 });
    day.go(Command::EnterResult { game: g, points: [10, 20], outcome: Outcome::Played, sheet: None, force: false });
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
    day.go(Command::ChoosePlan { shape: Shape::RoundRobin { legs: 1, last_game: false }, force: false });
    day.go(Command::StartRound { round: 1 });
    let games: Vec<GameId> = day.t().games.iter().filter(|g| g.round == 1).map(|g| g.id).collect();
    for g in games {
        day.room_final(g, "x", [100, 50]);
    }
    let gone = day.t().teams[2].id;
    day.go(Command::RemoveTeam { team: gone });
    let off = day.t().games.iter().filter(|g| day.t().is_off(g)).count();
    assert_eq!(off, 4);
    assert_eq!(day.t().results.len(), 3);
    day.play(&mut Dice(11));
}

#[test]
fn changing_the_field_before_play_keeps_a_working_schedule() {
    let mut day = Day::new(8, 4, 7);
    day.go(Command::ChoosePlan { shape: Shape::RoundRobin { legs: 1, last_game: false }, force: false });
    let first = day.t().teams[0].id;
    day.go(Command::RemoveTeam { team: first });
    assert_eq!(day.t().games.len(), 21);
    day.go(Command::AddTeams { text: "Late Arrival".into(), force: false });
    assert_eq!(day.t().games.len(), 28);
    let refused = day.try_go(Command::AddTeams { text: "late arrival".into(), force: false }).unwrap_err();
    assert!(refused.message.contains("twice"));
}

#[test]
fn a_room_far_behind_the_others_is_pointed_out() {
    let mut day = Day::new(8, 4, 7);
    day.go(Command::ChoosePlan { shape: Shape::RoundRobin { legs: 1, last_game: false }, force: false });
    day.go(Command::StartRound { round: 1 });
    let games: Vec<GameId> = day.t().games.iter().filter(|g| g.round == 1).map(|g| g.id).collect();
    let mut live = Live::default();
    let behind = |live: &Live| -> Vec<bool> {
        view::run(day.t(), live, None).round.unwrap().games.iter().map(|g| g.behind).collect()
    };
    assert_eq!(behind(&live), [false; 4], "nobody is behind before anyone has begun");
    for (i, room) in day.t().rooms.iter().enumerate() {
        let id = format!("device{i}");
        live.devices.push(LiveDevice { id, name: "iPad".into(), room: room.id, connected: true, last_heard: None, waiting: false, number: None });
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
    day.go(Command::ChoosePlan { shape: Shape::RoundRobin { legs: 1, last_game: false }, force: false });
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
            Command::AddTeams { text: "Late".into(), force },
            Command::OrderTeams { order: order.clone(), force },
            Command::ChoosePlan { shape: shape.clone(), force },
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
    for c in [Command::SetRoomCount { count: 5 }, Command::SetRounds { count: 9 }] {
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
    for c in [Command::AddTeams { text: "A\nB\nC\nD\nE\nF".into(), force: false }, ROUND_ROBIN, Command::SetRoomCount { count: 4 }] {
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
    day.go(Command::AddTeams { text: "Late".into(), force: false });
    assert!(day.t().teams.last().unwrap().id > 700);
    let next = day.t().next_id;
    day.go(Command::SkipNumbers);
    day.go(Command::AddTeams { text: "Later".into(), force: false });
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
        let c = Command::RecordFinal { game: g, log: log.into(), teams: None, points, tossups: None, protest: false, qbj };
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
    day.go(Command::ChoosePlan { shape: Shape::RoundRobin { legs: 2, last_game: false }, force: false });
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
    day.go(Command::EnterResult { game: placed, points: [300, 0], outcome: Outcome::Played, sheet: None, force: true });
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
        Command::EnterResult { game: g.id, points, outcome: Outcome::Played, sheet: Some(sheet.clone()), force }
    };
    let mut paper = typed(20, [(&[("Ana", 20, 3, 1), ("Bo", 10, 2, 0)], 90), (&[("Cy", 20, 4, 0)], 60)]);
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
    let c = Command::RecordFinal { game: g, log: "a".into(), teams: None, points: [50, 10], tossups: Some(20), protest: false, qbj: Some(qbj) };
    day.go(c);
    let mut now = qb_engine::sheet::sheet(day.t(), g).unwrap();
    assert!(now.questions);
    now.sheet.scorekeeper = "Sam".into();
    let save = |s: &Scoresheet, a| Command::EnterResult { game: g, points: [a, 10], outcome: Outcome::Played, sheet: Some(s.clone()), force: false };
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
    day.go(Command::EnterResult { game: g, points: [60, 0], outcome: Outcome::Played, sheet: Some(paper), force: false });
    assert_eq!(view::reports(day.t()).values, rules.values());
    let file = view::qbj(day.t());
    let out = file["objects"].as_array().unwrap().iter().find(|o| o["type"] == "ScoringRules").unwrap();
    assert_eq!((out["maximum_bonus_score"].as_i64(), out.get("points_per_bonus_part")), (Some(50), None));
    assert_eq!(out["answer_types"].as_array().unwrap().len(), 6);
}
