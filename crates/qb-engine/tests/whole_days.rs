//! Every plan the engine offers, played from the first round to the last with made-up scores.

use std::collections::{HashMap, HashSet};

use qb_engine::history::Actor;
use qb_engine::plan::{offers, Shape};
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

struct Day {
    h: History,
}
impl Day {
    fn new(teams: usize, rooms: u32, rounds: u32) -> Self {
        let mut day = Day { h: History::default() };
        let list: Vec<String> = (0..teams).map(|i| format!("School {} {}", i / 2, if i % 2 == 0 { "A" } else { "B" })).collect();
        day.go(Command::AddTeams { text: list.join("\n") });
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
        let c = Command::RecordFinal { game, log: log.into(), points, tossups: Some(20), protest: false, qbj: None };
        if let Some(r) = self.h.prepare(&c, Actor::Room, 0).unwrap() {
            self.h.commit(r);
        }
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
            for o in offers(teams, rooms, rounds).into_iter().filter(|o| o.fits) {
                let about = format!("{teams} teams, {rounds} rounds, {}", o.title);
                let mut day = Day::new(teams, rooms, rounds);
                day.go(Command::ChoosePlan { shape: o.shape.clone() });
                assert_eq!(day.t().last_round(), o.rounds, "{about}");
                day.play(&mut dice);
                day.check(&about);
                let last_game = matches!(o.shape, Shape::RoundRobin { last_game: true, .. });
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
    day.go(Command::ChoosePlan { shape: Shape::Pools { pools: 2, per_tier: 2 } });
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
    day.go(Command::ChoosePlan { shape: Shape::RoundRobin { legs: 1, last_game: false } });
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
    assert_eq!((ask.accept.as_str(), ask.keep.as_str()), ("Use 90–100", "Keep 210–100"));
    day.go(Command::SettleHeld { game: g, accept: true, points: [90, 100] });
    assert_eq!(day.t().results[&g].points, [90, 100]);
    assert!(day.t().held.is_empty());
}

#[test]
fn a_file_is_never_counted_or_lost_without_asking() {
    let mut day = Day::new(4, 2, 3);
    day.go(Command::ChoosePlan { shape: Shape::RoundRobin { legs: 1, last_game: false } });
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

    assert_eq!(ask(&day).unwrap().keep, "Keep 300–100");
    let late = Command::SettleHeld { game: g, accept: true, points: [1, 2] };
    assert!(day.try_go(late).is_err(), "an answer to a question that is gone does nothing");
    day.go(Command::SettleHeld { game: g, accept: false, points: [200, 100] });
    assert_eq!(ask(&day).unwrap().accept, "Use 150–100");
    day.go(Command::SettleHeld { game: g, accept: true, points: [150, 100] });
    assert_eq!((day.t().results[&g].points, ask(&day)), ([150, 100], None));

    day.go(Command::EnterResult { game: g, points: [120, 100], outcome: Outcome::Played, force: false });
    day.go(file("d", [120, 100], None));
    assert_eq!(ask(&day), None, "it says nothing new");
    day.go(file("d", [120, 100], Some("box score")));
    assert_eq!(ask(&day).unwrap().accept, "Add statistics");
    assert!(day.try_go(file("e", [99_999, 0], None)).is_err());
}

#[test]
fn undo_takes_back_the_latest_change_but_never_a_played_game() {
    let mut day = Day::new(4, 2, 3);
    day.go(Command::ChoosePlan { shape: Shape::RoundRobin { legs: 1, last_game: false } });
    let g = day.t().games[0].id;
    day.go(Command::StartRound { round: 1 });
    day.go(Command::EnterResult { game: g, points: [10, 20], outcome: Outcome::Played, force: false });
    let undo = |d: &mut Day| d.h.prepare_undo(0).map(|r| d.h.commit(r));
    undo(&mut day).unwrap();
    assert!(day.t().results.is_empty());
    day.room_final(g, "one", [200, 100]);
    undo(&mut day).unwrap();
    assert!(day.t().started.is_empty() && day.t().results.len() == 1, "undo skips the room's result");
    let refused = undo(&mut day).unwrap_err();
    assert!(refused.message.contains("games have been played"), "{}", refused.message);
}

#[test]
fn a_team_that_leaves_keeps_its_games_and_frees_the_rest() {
    let mut day = Day::new(6, 3, 5);
    day.go(Command::ChoosePlan { shape: Shape::RoundRobin { legs: 1, last_game: false } });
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
    day.go(Command::ChoosePlan { shape: Shape::RoundRobin { legs: 1, last_game: false } });
    let first = day.t().teams[0].id;
    day.go(Command::RemoveTeam { team: first });
    assert_eq!(day.t().games.len(), 21);
    day.go(Command::AddTeams { text: "Late Arrival".into() });
    assert_eq!(day.t().games.len(), 28);
    let refused = day.try_go(Command::AddTeams { text: "late arrival".into() }).unwrap_err();
    assert!(refused.message.contains("twice"));
}

#[test]
fn a_room_far_behind_the_others_is_pointed_out() {
    let mut day = Day::new(8, 4, 7);
    day.go(Command::ChoosePlan { shape: Shape::RoundRobin { legs: 1, last_game: false } });
    day.go(Command::StartRound { round: 1 });
    let games: Vec<GameId> = day.t().games.iter().filter(|g| g.round == 1).map(|g| g.id).collect();
    let mut live = Live::default();
    let behind = |live: &Live| -> Vec<bool> {
        view::run(day.t(), live, None).round.unwrap().games.iter().map(|g| g.behind).collect()
    };
    assert_eq!(behind(&live), [false; 4], "nobody is behind before anyone has begun");
    for (i, room) in day.t().rooms.iter().enumerate() {
        let id = format!("device{i}");
        live.devices.push(LiveDevice { id, name: "iPad".into(), room: room.id, connected: true, last_heard: None, waiting: false });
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
    let more: Vec<u32> = offers(4, 2, 5).iter().filter(|o| !o.fits).map(|o| o.rounds).collect();
    assert_eq!(more, [6, 9]);
}

#[test]
fn a_score_below_zero_can_be_read() {
    let mut day = Day::new(4, 2, 3);
    day.go(Command::ChoosePlan { shape: Shape::RoundRobin { legs: 1, last_game: false } });
    let g = day.t().games[0].id;
    day.room_final(g, "one", [200, -5]);
    day.room_final(g, "two", [190, -5]);
    let ask = view::run(day.t(), &Live::default(), None).round.unwrap().games[0].ask.clone().unwrap();
    assert_eq!((ask.accept.as_str(), ask.keep.as_str()), ("Use 190 to −5", "Keep 200 to −5"));
}
