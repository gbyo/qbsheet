//! What goes wrong on the day: late teams, ties, wrong names and wrong packets.

use qb_engine::history::Actor;
use qb_engine::late::{spots, LatePlace};
use qb_engine::plan::Shape;
use qb_engine::sheet::{Scoresheet, SheetPlayer, SheetTeam};
use qb_engine::view::{self, Live, NextStep};
use qb_engine::*;
use serde_json::json;

struct Day(History);
impl Day {
    fn new(teams: usize, rooms: u32, rounds: u32) -> Self {
        let mut d = Day(History::default());
        let list: Vec<String> = (0..teams).map(|i| format!("Team {}", (b'A' + i as u8) as char)).collect();
        d.go(Command::AddTeams { text: list.join("\n"), division: None, force: false });
        d.go(Command::SetRoomCount { count: rooms });
        d.go(Command::SetRounds { division: None, count: rounds });
        d
    }
    fn t(&self) -> &Tournament {
        self.0.state()
    }
    fn send(&mut self, c: Command, by: Actor) -> Result<(), Refusal> {
        if let Some(r) = self.0.prepare(&c, by, 0)? {
            self.0.commit(r);
        }
        Ok(())
    }
    fn go(&mut self, c: Command) {
        self.send(c.clone(), Actor::Director).unwrap_or_else(|r| panic!("{c:?} refused: {}", r.message));
    }
    fn refused(&mut self, c: Command) -> Refusal {
        self.send(c, Actor::Director).expect_err("should be refused")
    }
    fn view(&self) -> view::RunView {
        view::run(self.t(), &Live::default(), None)
    }
    fn id(&self, name: &str) -> TeamId {
        self.t().teams.iter().find(|x| x.name == name).unwrap().id
    }
    /// Play a round: whoever is earlier in `strong` wins 300 to 100.
    fn round(&mut self, round: u32, strong: &str) {
        self.go(Command::StartRound { round });
        let games: Vec<Game> = self.t().games.iter().filter(|g| g.round == round && !self.t().is_off(g)).cloned().collect();
        for g in games {
            let sides = self.t().sides(&g).unwrap();
            let at = |id: TeamId| strong.find(self.t().team(id).unwrap().name.chars().last().unwrap()).unwrap_or(99);
            let points = if at(sides[0]) < at(sides[1]) { [300, 100] } else { [100, 300] };
            self.last(g.id, points, None);
        }
    }
    fn last(&mut self, game: GameId, points: [i32; 2], qbj: Option<serde_json::Value>) {
        let c = Command::RecordFinal { game, log: format!("log-{game}"), teams: None, points, tossups: Some(20), protest: false, protests: vec![], qbj };
        self.send(c, Actor::Room).unwrap();
    }
    /// Nobody plays twice in a round, and no room is used twice.
    fn sound(&self) {
        for round in 1..=self.t().last_round() {
            let games: Vec<&Game> = self.t().games.iter().filter(|g| g.round == round && !self.t().is_off(g)).collect();
            let mut teams: Vec<TeamId> = games.iter().filter_map(|g| self.t().sides(g)).flatten().collect();
            let mut rooms: Vec<RoomId> = games.iter().filter_map(|g| g.room).collect();
            let (n, m) = (teams.len(), rooms.len());
            teams.sort_unstable();
            teams.dedup();
            rooms.sort_unstable();
            rooms.dedup();
            assert_eq!((teams.len(), rooms.len()), (n, m), "round {round}");
        }
    }
    /// Do what the Run screen says until it is over. Returns the names that played in the last stage.
    fn finish(&mut self, strong: &str) {
        for _ in 0..60 {
            let v = self.view();
            if v.finished {
                return;
            }
            match v.next.expect("something is next") {
                NextStep::StartRound { round, .. } => self.round(round, strong),
                NextStep::SettleTie { stage, group, teams, .. } => {
                    self.go(Command::BreakTie { stage, group, order: teams.iter().map(|x| x.team).collect() })
                }
                NextStep::ConfirmBrackets { stage, groups, .. } => {
                    let groups = groups.iter().map(|g| g.seats.iter().map(|s| s.team).collect()).collect();
                    self.go(Command::ConfirmBrackets { stage, groups })
                }
            }
            self.sound();
        }
        panic!("the day never ended");
    }
}

const ROUND_ROBIN: Command = Command::ChoosePlan { division: None, shape: Shape::RoundRobin { legs: 1, last_game: false }, force: false };

fn late(name: &str, place: LatePlace) -> Command {
    Command::JoinLate { name: name.into(), players: vec![Player::named("Ana")], place }
}

#[test]
fn a_late_team_plays_whoever_has_a_bye() {
    let mut day = Day::new(5, 3, 5);
    day.go(ROUND_ROBIN);
    day.round(1, "ABCDE");
    let spot = spots(day.t()).remove(0);
    assert_eq!((spot.title.as_str(), &spot.plays[..]), ("Join the schedule", &[2, 3, 4, 5][..]));
    day.go(late("Team Z", spot.place));
    day.sound();
    let z = day.id("Team Z");
    let mine: Vec<u32> = day.t().games.iter().filter(|g| day.t().sides(g).unwrap().contains(&z)).map(|g| g.round).collect();
    assert_eq!(mine, [2, 3, 4, 5]);
    assert!((2..=5).all(|r| view::byes(day.t(), r).is_empty()));
    assert_eq!(view::byes(day.t(), 1).len(), 1, "it was not here in round 1, which is not a bye");
    day.finish("ABCDEZ");
    let report = view::reports(day.t());
    assert_eq!(report.stages[0].groups[0].rows.len(), 6);
    assert_eq!(report.teams.last().unwrap().line.name, "Team Z");
    // It is one change, and undo takes all of it back.
    let mut day = Day::new(5, 3, 5);
    day.go(ROUND_ROBIN);
    day.round(1, "ABCDE");
    let before = day.t().clone();
    day.go(late("Team Z", spots(day.t()).remove(0).place));
    let r = day.0.prepare_undo(0).unwrap();
    day.0.commit(r);
    assert_eq!((&before.games, &before.teams), (&day.t().games, &day.t().teams));
}

#[test]
fn a_late_team_takes_over_for_one_that_left() {
    let mut day = Day::new(6, 3, 5);
    day.go(ROUND_ROBIN);
    day.round(1, "ABCDEF");
    let c = day.id("Team C");
    day.go(Command::RemoveTeam { team: c, force: false });
    let spot = spots(day.t()).remove(0);
    assert_eq!((spot.title.as_str(), &spot.rounds[..]), ("Take over from Team C", &[2, 3, 4, 5][..]));
    assert_eq!(spot.place, LatePlace::Team { team: c, round: 2 });
    day.go(late("Team Z", LatePlace::Team { team: c, round: 3 }));
    let z = day.id("Team Z");
    let rounds = |id| -> Vec<u32> {
        day.t().games.iter().filter(|g| !day.t().is_off(g) && day.t().sides(g).unwrap().contains(&id)).map(|g| g.round).collect()
    };
    assert_eq!((rounds(c), rounds(z)), (vec![1], vec![3, 4, 5]));
    assert!(spots(day.t()).iter().all(|s| !matches!(s.place, LatePlace::Team { .. })), "nobody is left to take over from");
    day.finish("ABCDEFZ");
    let rows = &view::reports(day.t()).stages[0].groups[0].rows;
    let record = |name: &str| rows.iter().find(|r| r.line.name == name).map(|r| (r.line.wins, r.line.losses)).unwrap();
    assert_eq!((record("Team C"), record("Team Z")), ((1, 0), (0, 3)));
}

#[test]
fn a_late_team_does_not_take_over_a_game_already_played_ahead() {
    let mut day = Day::new(6, 3, 5);
    day.go(ROUND_ROBIN);
    day.round(1, "ABCDEF");
    let c = day.id("Team C");
    let ahead = day.t().games.iter().find(|g| g.round == 4 && day.t().sides(g).unwrap().contains(&c)).unwrap().clone();
    let sides = day.t().sides(&ahead).unwrap();
    day.last(ahead.id, [200, 100], None);
    day.go(Command::RemoveTeam { team: c, force: false });
    day.go(late("Team Z", LatePlace::Team { team: c, round: 2 }));
    assert_eq!(day.t().sides(&ahead), Some(sides));
    let z = day.id("Team Z");
    let rounds: Vec<u32> = day.t().games.iter().filter(|g| day.t().sides(g).unwrap().contains(&z)).map(|g| g.round).collect();
    assert_eq!(rounds, [2, 3, 5]);
    // Taken off the books, it is played after all, by the team that is here.
    day.go(Command::ClearResult { game: ahead.id, force: true });
    assert!(day.t().sides(&ahead).unwrap().contains(&z));
}

#[test]
fn a_late_team_goes_on_to_the_playoffs() {
    for teams in 7..=14 {
        let shapes: Vec<Shape> = {
            let mut day = Day::new(teams, 10, 9);
            day.go(Command::SetRoomCount { count: 10 });
            view::setup(day.t()).offers.into_iter().filter(|o| o.fits).map(|o| o.shape).collect()
        };
        for shape in shapes {
            for leaves in [false, true] {
                let mut day = Day::new(teams, 10, 9);
                day.go(Command::ChoosePlan { division: None, shape: shape.clone(), force: false });
                day.round(1, "ABCDEFGHIJKLMN");
                if leaves {
                    let b = day.id("Team B");
                    day.go(Command::RemoveTeam { team: b, force: false });
                }
                for spot in spots(day.t()) {
                    let mut day = Day(day.0.clone());
                    day.go(late("Team Z", spot.place.clone()));
                    day.sound();
                    day.finish("AZBCDEFGHIJKLMN");
                    let z = day.id("Team Z");
                    let played = day.t().games.iter().filter(|g| day.t().sides(g).is_some_and(|s| s.contains(&z)) && !day.t().is_off(g)).count();
                    assert!(played > 0 || spot.plays.is_empty(), "{shape:?} {}", spot.title);
                    let report = view::reports(day.t());
                    assert_eq!(report.teams.len(), teams + 1, "{shape:?}");
                    view::yft(day.t());
                    view::qbj(day.t());
                    // The same day comes back from its log.
                    assert_eq!(History::load(day.0.records().to_vec()).state(), day.t());
                }
            }
        }
    }
}

/// Four teams where A, B and C finish 2–1, and beat each other in a circle.
fn circle(order: Vec<TieStep>) -> Day {
    let mut day = Day::new(4, 2, 3);
    day.go(ROUND_ROBIN);
    day.go(Command::SetTieOrder { order });
    for round in 1..=3 {
        day.go(Command::StartRound { round });
        let games: Vec<Game> = day.t().games.iter().filter(|g| g.round == round).cloned().collect();
        for g in games {
            let names = day.t().sides(&g).unwrap().map(|id| day.t().team(id).unwrap().name.chars().last().unwrap());
            let score = |x: char, y: char| match (x, y) {
                ('A', 'B') => Some([200, 100]),
                ('B', 'C') => Some([250, 100]),
                ('C', 'A') => Some([300, 290]),
                ('A', 'D') => Some([200, 0]),
                ('B', 'D') => Some([400, 0]),
                ('C', 'D') => Some([500, 0]),
                _ => None,
            };
            let points = score(names[0], names[1]).unwrap_or_else(|| {
                let [x, y] = score(names[1], names[0]).unwrap();
                [y, x]
            });
            day.last(g.id, points, None);
        }
    }
    day
}

fn table(day: &Day) -> Vec<(String, String)> {
    let report = view::reports(day.t());
    report.stages[0].groups[0].rows.iter().map(|r| (r.line.name.replace("Team ", ""), r.because.clone().unwrap_or_default())).collect()
}

#[test]
fn the_director_chooses_how_ties_are_settled() {
    use TieStep::*;
    let names = |day: &Day| table(day).into_iter().map(|x| x.0).collect::<String>();
    // All games: A 690, B 750, C 900. Among the three: A 490, B 350, C 400. Allowed: A 400, B 300, C 540.
    assert_eq!(names(&circle(vec![HeadToHead, PointsPerGame])), "CBAD");
    let among = circle(vec![HeadToHead, PointsAmongTied]);
    assert_eq!(names(&among), "ACBD");
    assert_eq!(table(&among)[0].1, "Points among the tied teams");
    assert_eq!(names(&circle(vec![PointsAllowed])), "BACD");
    // Without box scores these cannot be used, so the next one is.
    assert_eq!(names(&circle(vec![PointsPerBonus, CorrectTossups, PointsPerGame])), "CBAD");
    let twice = Command::SetTieOrder { order: vec![PointsPerGame, PointsPerGame] };
    assert!(circle(vec![]).refused(twice).message.contains("once"));
}

#[test]
fn a_tie_for_first_is_played_off_when_the_director_wants_that() {
    use TieStep::*;
    let mut day = circle(vec![PlayOff, PointsPerGame]);
    let v = day.view();
    assert!(!v.finished);
    let Some(NextStep::SettleTie { teams, play: true, last_round: 3, .. }) = v.next else { panic!("{:?}", v.next) };
    assert_eq!(teams.iter().map(|x| x.name.as_str()).collect::<Vec<_>>(), ["Team C", "Team B", "Team A"]);
    // The team with the most points waits for the winner of the other two.
    let mut play = |a: &str, b: &str, points: [i32; 2]| {
        let sides = [day.id(a), day.id(b)];
        day.go(Command::AddGame { round: 3, teams: sides, room: None, tiebreaker: true, force: false });
        let g = day.t().games.last().unwrap().id;
        day.last(g, points, None);
    };
    play("Team A", "Team B", [150, 100]);
    play("Team A", "Team C", [150, 100]);
    assert!(day.view().finished, "{:?}", day.view().next);
    let rows = table(&day);
    assert_eq!(rows[0], ("A".into(), "Tiebreaker".into()));
    // B and C both lost to A, so the numbers put them in order.
    assert_eq!((rows[1].0.as_str(), rows[2].0.as_str()), ("C", "B"));
    // Without playing it off, the numbers are the end of it.
    assert!(circle(vec![HeadToHead, PointsPerGame]).view().finished);
}

fn sheet(day: &Day, game: GameId, first: &[(&str, u32, u32)], second: &str) -> serde_json::Value {
    let g = day.t().game(game).unwrap();
    let names = day.t().sides(g).unwrap().map(|id| day.t().team(id).unwrap().name.clone());
    let player = |name: &str, heard: u32, tens: u32| {
        json!({ "player": { "name": name }, "tossups_heard": heard, "answer_counts": [{ "number": tens, "answer_type": { "value": 10 } }] })
    };
    json!({
        "tossups_read": 20,
        "match_teams": [
            { "team": { "name": names[0] }, "match_players": first.iter().map(|(n, h, t)| player(n, *h, *t)).collect::<Vec<_>>() },
            { "team": { "name": names[1] }, "match_players": [player(second, 20, 2)] },
        ],
        "match_questions": [
            { "question_number": 1, "buzzes": [{ "team": { "name": names[0] }, "player": { "name": first[0].0 }, "result": { "value": 10 } }] },
        ],
    })
}

#[test]
fn a_wrong_name_is_put_right_everywhere() {
    let mut day = Day::new(4, 2, 3);
    day.go(ROUND_ROBIN);
    let games: Vec<Game> = day.t().games.clone();
    let a = day.t().sides(&games[0]).unwrap()[0];
    let mine: Vec<GameId> = games.iter().filter(|g| day.t().sides(g).unwrap()[0] == a).map(|g| g.id).collect();
    assert!(mine.len() >= 2, "the first team is listed first more than once");
    // The other team has a player with the same name, who must be left alone.
    day.last(mine[0], [60, 20], Some(sheet(&day, mine[0], &[("Jon Smith", 10, 4), ("John Smith", 10, 2)], "Jon Smith")));
    day.last(mine[1], [50, 20], Some(sheet(&day, mine[1], &[("John Smith", 20, 5)], "Someone")));
    let set = |players: &[&str], fixed: Vec<[String; 2]>| Command::SetTeam {
        team: a,
        name: "Team A".into(),
        players: players.iter().map(|p| Player::named(*p)).collect(),
        tags: vec![],
        fixed,
    };
    let list = |day: &Day| -> Vec<(TeamId, String, u32, i32)> {
        view::reports(day.t()).players.iter().filter(|p| p.name.contains("Smith")).map(|p| (p.team, p.name.clone(), p.heard, p.points)).collect()
    };
    assert_eq!(list(&day).len(), 3);
    let name = day.t().team(a).unwrap().name.clone();
    let fix = set(&["John Smith"], vec![["Jon Smith".into(), "John Smith".into()]]);
    let Command::SetTeam { players, fixed, .. } = fix else { unreachable!() };
    let fix = Command::SetTeam { team: a, name, players, tags: vec![], fixed };
    day.go(fix);
    let after = list(&day);
    assert_eq!(after.len(), 2);
    assert!(after.contains(&(a, "John Smith".into(), 40, 110)), "{after:?}");
    assert!(after.iter().any(|p| p.0 != a && p.1 == "Jon Smith"));
    let result = &day.t().results[&mine[0]];
    assert_eq!(result.qbj.as_ref().unwrap().pointer("/match_questions/0/buzzes/0/player/name").unwrap(), "John Smith");
    // The room still has the old name. Sending the same game again is nothing new, and a later game is put right.
    let events = day.0.records().len();
    day.last(mine[0], [60, 20], Some(sheet(&day, mine[0], &[("Jon Smith", 10, 4), ("John Smith", 10, 2)], "Jon Smith")));
    assert_eq!(day.0.records().len(), events);
    day.send(Command::RecordPlayers { team: a, players: vec!["Jon Smith".into()] }, Actor::Room).unwrap();
    assert_eq!(day.t().team(a).unwrap().players.len(), 1);
    // One undo brings both names back.
    let r = day.0.prepare_undo(0).unwrap();
    day.0.commit(r);
    assert_eq!(list(&day).len(), 3);
}

#[test]
fn two_names_swapped_at_once_stay_two_players() {
    let mut day = Day::new(4, 2, 3);
    day.go(ROUND_ROBIN);
    let game = day.t().games[0].clone();
    let a = day.t().sides(&game).unwrap()[0];
    day.last(game.id, [60, 20], Some(sheet(&day, game.id, &[("Ann", 10, 4), ("Bea", 10, 2)], "Cal")));
    let name = day.t().team(a).unwrap().name.clone();
    let players = |names: &[&str]| names.iter().map(|p| Player::named(*p)).collect::<Vec<_>>();
    day.go(Command::SetTeam { team: a, name: name.clone(), players: players(&["Ann", "Bea"]), tags: vec![], fixed: vec![] });
    let points = |day: &Day| -> Vec<(String, i32)> {
        let mut mine: Vec<_> = view::reports(day.t()).players.iter().filter(|p| p.team == a).map(|p| (p.name.clone(), p.points)).collect();
        mine.sort();
        mine
    };
    let before = points(&day);
    let fixed = vec![["Ann".into(), "Bea".into()], ["Bea".into(), "Ann".into()]];
    day.go(Command::SetTeam { team: a, name, players: players(&["Bea", "Ann"]), tags: vec![], fixed });
    assert_eq!(points(&day), [("Ann".to_string(), before[1].1), ("Bea".to_string(), before[0].1)]);
    assert_eq!(day.t().team(a).unwrap().players.len(), 2);
}

#[test]
fn a_packet_read_too_soon_is_not_heard_twice() {
    let mut day = Day::new(4, 2, 3);
    day.go(ROUND_ROBIN);
    let names = |n: u32| (1..=n).map(|i| format!("Packet {i}")).collect::<Vec<_>>();
    day.go(Command::SetPackets { division: None, names: names(3), spare: Some(vec!["Spare 1".into(), "Spare 2".into()]) });
    let clash = Command::SetPackets { division: None, names: names(3), spare: Some(vec!["packet 2".into()]) };
    assert!(day.refused(clash).message.contains("spare"));
    day.go(Command::StartRound { round: 1 });
    let g = day.t().games.iter().find(|g| g.round == 1).unwrap().clone();
    // This room read round 2's packet in round 1.
    day.go(Command::SetReading { game: g.id, reading: Some(Reading { packet: Some("Packet 2".into()), ..Reading::default() }), force: false });
    assert!(day.view().packets.is_empty(), "nothing has been read yet");
    day.round(1, "ABCD");
    let asks = day.view().packets;
    assert_eq!(asks.len(), 2, "both of its teams meet the other two in round 2");
    assert_eq!(asks[0].round, 2);
    let labels: Vec<&str> = asks[0].ask.choices.iter().map(|c| c.label.as_str()).collect();
    assert_eq!(labels, ["Use Spare 1", "Use Spare 2", "Read Packet 2 anyway"]);
    day.go(asks[0].ask.choices[0].command.clone());
    // The other game has other teams, so it can use the same spare.
    let asks = day.view().packets;
    assert_eq!(asks[0].ask.choices[0].label, "Use Spare 1");
    day.go(asks[0].ask.choices.last().unwrap().command.clone());
    assert!(day.view().packets.is_empty());
    let shown = view::run(day.t(), &Live::default(), Some(2)).round.unwrap();
    assert_eq!(shown.games.iter().filter_map(|g| g.packet.as_deref()).collect::<Vec<_>>(), ["Spare 1"]);
    // Giving somebody a packet they have heard is asked about.
    let last = day.t().games.iter().find(|g| g.round == 3).unwrap().id;
    let again = Command::SetReading { game: last, reading: Some(Reading { packet: Some("Packet 1".into()), ..Reading::default() }), force: false };
    assert!(day.refused(again).can_force);
}

#[test]
fn a_tiebreaker_needs_a_packet_nobody_has_heard() {
    let mut day = Day::new(4, 2, 3);
    day.go(ROUND_ROBIN);
    let spare = Some(vec!["Tiebreakers".into()]);
    day.go(Command::SetPackets { division: None, names: vec!["One".into(), "Two".into(), "Three".into()], spare });
    day.finish("ABCD");
    let teams = [day.id("Team A"), day.id("Team B")];
    day.go(Command::AddGame { round: 3, teams, room: None, tiebreaker: true, force: false });
    let asks = day.view().packets;
    assert_eq!(asks[0].ask.choices[0].label, "Use Tiebreakers");
}

#[test]
fn round_times_follow_the_breaks() {
    let mut day = Day::new(6, 3, 5);
    day.go(ROUND_ROBIN);
    assert_eq!(day.t().planned(1), None);
    let times = Times { start: Some(9 * 60), each: 40, fixed: [(4, 13 * 60)].into() };
    day.go(Command::SetTimes { times });
    day.go(Command::SetBreak { after_round: 2, name: Some("Lunch".into()), minutes: 45 });
    let at: Vec<u32> = (1..=5).map(|r| day.t().planned(r).unwrap()).collect();
    assert_eq!(at, [540, 580, 665, 780, 820]);
    assert!(day.refused(Command::SetTimes { times: Times { start: Some(5000), each: 40, ..Times::default() } }).message.contains("start time"));
}

fn turns(name: &str, each: u32, answers: u32, rebound: bool) -> Part {
    Part::Turns { name: name.into(), each, answers, points: 10, rebound, sweep: 0, seconds: None, then: String::new() }
}

/// Eight tossups, a directed round, two more with bonuses, and another directed round.
fn in_parts() -> Rules {
    let tossups = |count, bonuses| Part::Tossups { count, bonuses, then: "Break".into() };
    let parts = vec![tossups(8, false), turns("Directed", 2, 1, true), tossups(2, true), turns("directed", 1, 3, false), turns("Worksheet", 1, 5, false)];
    Rules { parts, ..Rules::default() }
}

#[test]
fn a_typed_game_in_parts_adds_up_and_reaches_every_report() {
    let mut day = Day::new(2, 1, 1);
    day.go(Command::SetRules { rules: in_parts(), force: false });
    // The totals come from the parts.
    let r = &day.t().rules;
    assert_eq!((r.tossups, r.bonuses, r.lightning, r.bonuses_vary()), (10, true, true, true));
    // Two rounds with one name are one figure: 2 turns and 2 rebounds, then 3 answers.
    assert_eq!(r.figures(), [("Directed".to_string(), 70), ("Worksheet".to_string(), 50)]);
    day.go(ROUND_ROBIN);
    day.go(Command::StartRound { round: 1 });
    let game = day.t().games[0].id;
    let side = |name: &str, tens: u32, bonuses: u32, bonus_points: i32, parts: [i32; 2]| SheetTeam {
        players: vec![SheetPlayer { name: name.into(), heard: 10, counts: vec![(10, tens)] }],
        bonus_points,
        bonuses: Some(bonuses),
        parts: parts.to_vec(),
        ..SheetTeam::default()
    };
    let enter = |a: SheetTeam, points| Command::EnterResult {
        game,
        points,
        outcome: Outcome::Played,
        sheet: Some(Scoresheet { tossups: 10, teams: [a, side("Bo", 3, 1, 30, [20, 50])], ..Scoresheet::default() }),
        settles: false, force: false,
    };
    let why = day.refused(enter(side("Ana", 5, 1, 20, [80, 10]), [160, 130]));
    assert!(why.can_force && why.message.contains("cannot score 80 in Directed. The most is 70."), "{}", why.message);
    let why = day.refused(enter(side("Ana", 5, 1, 40, [30, 10]), [130, 130]));
    assert!(why.message.contains("heard 1 bonuses, which cannot be worth 40"), "{}", why.message);
    day.go(enter(side("Ana", 5, 1, 20, [30, 10]), [110, 130]));

    let again = sheet::sheet(day.t(), game).unwrap().sheet.teams;
    assert_eq!((&again[0].parts[..], again[0].bonuses, again[1].points()), (&[30, 10][..], Some(1), 130));
    let report = view::reports(day.t());
    assert_eq!(report.parts, ["Directed", "Worksheet"]);
    let winner = &report.teams[0].line;
    assert_eq!((winner.parts.clone(), winner.per_bonus), (vec![Some(20.0), Some(50.0)], Some(30.0)));
    assert!(report.typed == 0 && report.sections.is_empty());
    for file in [view::yft(day.t()).to_string(), view::qbj(day.t()).to_string()] {
        assert!(file.contains("\"lightning_points\":70") && file.contains("\"lightning_divisor\":10"), "{file}");
    }
}

#[test]
fn prelims_and_playoffs_have_reports_of_their_own() {
    let mut day = Day::new(8, 4, 7);
    let two = view::setup(day.t()).offers.into_iter().filter(|o| o.fits).map(|o| o.shape).find(|shape| {
        let mut try_it = Day(day.0.clone());
        try_it.go(Command::ChoosePlan { division: None, shape: shape.clone(), force: false });
        try_it.t().stages.len() == 2 && try_it.t().stages[1].groups.iter().all(|g| g.slots.len() > 2)
    });
    day.go(Command::ChoosePlan { division: None, shape: two.expect("eight teams can have playoffs"), force: false });
    day.go(Command::SetPackets { division: None, names: (1..=day.t().last_round()).map(|r| format!("Packet {r}")).collect(), spare: None });
    day.finish("ABCDEFGH");
    // A playoff game that read a prelim packet by mistake.
    let playoff = day.t().stages[1].id;
    let game = day.t().games.iter().find(|g| g.stage == playoff).unwrap().id;
    let reading = Reading { packet: Some("Packet 1".into()), also: vec![], agreed: true };
    day.go(Command::SetReading { game, reading: Some(reading), force: true });
    let points = day.t().results[&game].points;
    let record = sheet(&day, game, &[("Ann", 20, 4)], "Bo");
    day.last(game, points, Some(record));
    let all = view::reports(day.t());
    let names: Vec<&str> = all.sections.iter().map(|s| s.name.as_str()).collect();
    assert_eq!(names, day.t().stages.iter().map(|s| s.name.as_str()).collect::<Vec<_>>());
    // The part that ends the day lists its teams as they finished.
    let order = |teams: &[view::TeamReport]| teams.iter().map(|x| x.line.team).collect::<Vec<_>>();
    assert_eq!(order(&all.sections[1].teams), order(&all.teams));
    let rooms = |s: &view::ReportSection| s.packets.iter().flat_map(|p| &p.questions).map(|q| q.rooms).sum::<u32>();
    assert_eq!((rooms(&all.sections[0]), rooms(&all.sections[1])), (0, 1));
    for team in &all.teams {
        let of = |s: &view::ReportSection| s.teams.iter().find(|x| x.line.team == team.line.team).map_or(0, |x| x.line.wins + x.line.losses);
        assert_eq!(all.sections.iter().map(of).sum::<u32>(), team.line.wins + team.line.losses, "{}", team.line.name);
    }
}

#[test]
fn wild_cards_are_settled_the_way_the_director_chose() {
    // The first day with a wild card that two teams are dead level for.
    let wild = |day: &Day| day.t().stages.iter().flat_map(|s| &s.groups).flat_map(|g| &g.slots).any(|s| matches!(s, Slot::Wild { .. }));
    let shapes = (7..=20).flat_map(|teams| {
        let mut day = Day::new(teams, 12, 9);
        day.go(Command::SetRoomCount { count: 12 });
        view::setup(day.t()).offers.into_iter().filter(|o| o.fits).map(move |o| (teams, o.shape))
    });
    let mut seen = 0;
    for (teams, shape) in shapes {
        let mut day = Day::new(teams, 12, 9);
        day.go(Command::ChoosePlan { division: None, shape, force: false });
        if !wild(&day) {
            continue;
        }
        day.go(Command::SetTieOrder { order: vec![TieStep::PlayOff, TieStep::PointsPerGame] });
        // Every game has the same score, so whoever is level on record is level on everything.
        for _ in 0..60 {
            match day.view().next {
                Some(NextStep::StartRound { round, .. }) => day.round(round, "ABCDEFGHIJKLMNOPQRST"),
                Some(NextStep::SettleTie { stage, group, teams, play, .. }) => {
                    let count = day.t().stage(stage).unwrap().groups.len();
                    if group >= count {
                        assert!(play, "the director asked for a game to settle it");
                        seen += 1;
                    }
                    day.go(Command::BreakTie { stage, group, order: teams.iter().map(|x| x.team).collect() });
                }
                Some(NextStep::ConfirmBrackets { stage, groups, .. }) => {
                    let groups = groups.iter().map(|g| g.seats.iter().map(|s| s.team).collect()).collect();
                    day.go(Command::ConfirmBrackets { stage, groups })
                }
                None => break,
            }
        }
        if seen > 0 {
            return;
        }
    }
    panic!("no day had level wild cards");
}

#[test]
fn rules_a_room_could_not_start_with_are_not_saved() {
    let mut day = Day::new(4, 2, 3);
    let mut long = in_parts();
    if let Some(Part::Turns { seconds, .. }) = long.parts.iter_mut().find(|p| matches!(p, Part::Turns { .. })) {
        *seconds = Some(86_401);
    }
    let mut many = in_parts();
    many.bonus_limit = Some(10_001);
    for rules in [long, many] {
        day.refused(Command::SetRules { rules, force: false });
    }
}

#[test]
fn a_score_between_teams_outside_a_final_still_stops_an_old_screen() {
    let mut day = Day::new(4, 2, 4);
    day.go(Command::ChoosePlan { division: None, shape: Shape::RoundRobin { legs: 1, last_game: true }, force: false });
    for round in 1..=3 {
        day.round(round, "ABCD");
    }
    let Some(NextStep::ConfirmBrackets { stage, groups, .. }) = day.view().next else { panic!("expected a final") };
    let confirm = Command::ConfirmBrackets { stage, groups: groups.iter().map(|g| g.seats.iter().map(|s| s.team).collect()).collect() };
    let seen = day.0.last_seq();
    let outside = [day.id("Team C"), day.id("Team D")];
    let between = |g: &&Game| day.t().sides(g).is_some_and(|s| s.iter().all(|t| outside.contains(t)));
    let game = day.t().games.iter().find(between).unwrap().id;
    let points = if day.t().results[&game].points[0] == 300 { [310, 100] } else { [100, 310] };
    day.last(game, points, None);
    assert!(day.0.changed_since(seen, None, &confirm).is_some());
}

/// What Scorer sends for a game that both teams forfeited.
fn nobody_came(points: [i32; 2]) -> serde_json::Value {
    json!({ "match_teams": [{ "forfeit_loss": true, "points": points[0] }, { "forfeit_loss": true, "points": points[1] }] })
}

#[test]
fn both_teams_lose_a_game_they_both_forfeit() {
    let mut day = Day::new(4, 2, 3);
    day.go(Command::ChoosePlan { division: None, shape: Shape::RoundRobin { legs: 1, last_game: false }, force: false });
    day.go(Command::StartRound { round: 1 });
    let games: Vec<GameId> = day.t().games.iter().filter(|g| g.round == 1).map(|g| g.id).collect();
    // The score when they stopped does not matter, level or not.
    day.last(games[0], [120, 80], Some(nobody_came([120, 80])));
    day.last(games[1], [0, 0], Some(nobody_came([0, 0])));
    assert!(day.t().held.is_empty(), "nothing to ask");
    for id in &games {
        assert_eq!((day.t().results[id].outcome, day.t().results[id].winner()), (Outcome::BothForfeit, None));
    }
    let report = view::reports(day.t());
    for team in &report.teams {
        assert_eq!((team.line.wins, team.line.losses, team.line.ties, team.line.points_for), (0, 1, 0, 0));
    }
    for made in [view::qbj(day.t()), view::yft(day.t())] {
        assert_eq!(made.to_string().matches("\"forfeit_loss\":true").count(), 4);
    }
    // Typed on Director, it is the same.
    let typed = Command::EnterResult { game: games[0], points: [5, 0], outcome: Outcome::BothForfeit, sheet: None, settles: false, force: false };
    day.go(Command::ClearResult { game: games[0], force: false });
    day.go(typed);
    assert_eq!(day.t().results[&games[0]].points, [0, 0]);
}

#[test]
fn an_elimination_game_nobody_played_is_asked_about() {
    let mut day = Day::new(4, 2, 2);
    day.go(Command::ChoosePlan { division: None, shape: qb_engine::formats::read("4e").unwrap(), force: false });
    day.go(Command::StartRound { round: 1 });
    let game = day.t().games.iter().find(|g| g.round == 1).unwrap().clone();
    let typed = Command::EnterResult { game: game.id, points: [0, 0], outcome: Outcome::BothForfeit, sheet: None, settles: false, force: false };
    assert!(day.refused(typed).can_force);
    day.last(game.id, [0, 0], Some(nobody_came([0, 0])));
    let round = day.view().round.unwrap();
    let ask = round.games.iter().find_map(|g| g.ask.clone()).expect("a question");
    assert!(ask.question.contains("a forfeit by both teams"), "{}", ask.question);
    day.go(ask.choices[0].command.clone());
    assert_eq!(day.t().results[&game.id].outcome, Outcome::BothForfeit);
}

fn close(room: RoomId, force: bool) -> Command {
    Command::CloseRoom { room, closed: true, force }
}

#[test]
fn a_closed_room_sends_its_games_to_one_other_room() {
    let mut day = Day::new(6, 3, 5);
    day.go(Command::ChoosePlan { division: None, shape: Shape::RoundRobin { legs: 1, last_game: false }, force: false });
    day.round(1, "ABCDEF");
    day.go(Command::StartRound { round: 2 });
    let room = day.t().rooms[0].id;
    let playing = day.t().games.iter().find(|g| g.round == 2 && g.room == Some(room)).unwrap().clone();
    let begun = Command::RecordBegun { game: playing.id, teams: day.t().sides(&playing).unwrap(), rules: day.t().rules.clone() };
    day.send(begun, Actor::Room).unwrap();
    assert!(day.refused(close(room, false)).message.contains("Add a room"), "every room is used in every round");

    day.go(Command::SetRoomCount { count: 4 });
    let new = day.t().rooms[3].clone();
    let no = day.refused(close(room, false));
    assert_eq!(no.message, format!("Room 1’s games in rounds 3, 4 and 5 go to {}. The game being played there now can finish first.", new.name));
    day.go(close(room, true));
    day.sound();
    for g in day.t().games.iter().filter(|g| g.room == Some(room)) {
        assert!(g.round < 3, "round {} is still there", g.round);
    }
    assert_eq!(day.t().games.iter().filter(|g| g.room == Some(new.id)).map(|g| g.round).collect::<Vec<_>>(), [3, 4, 5]);
    // What was played there still says where, and nothing new goes there.
    assert!(view::reports(day.t()).games.iter().any(|g| g.room == day.t().rooms[0].name));
    let later = day.t().games.iter().find(|g| g.round == 4).unwrap().id;
    assert!(day.refused(Command::MoveGame { game: later, room }).message.contains("is closed"));
    assert!(!day.view().round.unwrap().free_rooms.iter().any(|r| r.id == room));
    // The number of rooms leaves out the closed one.
    day.go(Command::SetRoomCount { count: 4 });
    assert_eq!((day.t().rooms.len(), day.t().open_rooms().count()), (5, 4));

    day.go(Command::CloseRoom { room, closed: false, force: false });
    assert!(day.t().is_free(room, 4));
}

/// Two pools of four, then the top two of each and the rest, with the brackets confirmed.
fn bracketed() -> Day {
    let mut day = Day::new(8, 4, 5);
    day.go(Command::ChoosePlan { division: None, shape: qb_engine::formats::read("4+4 > 4c / 4c").unwrap(), force: false });
    for round in 1..=3 {
        day.round(round, "ABCDEFGH");
    }
    let Some(NextStep::ConfirmBrackets { stage, groups, now: None, .. }) = day.view().next else { panic!("expected brackets") };
    day.go(Command::ConfirmBrackets { stage, groups: seats(&groups) });
    assert!(day.view().decisions.is_empty());
    day
}

fn seats(groups: &[view::BracketGroup]) -> Vec<Vec<TeamId>> {
    groups.iter().map(|g| g.seats.iter().map(|s| s.team).collect()).collect()
}

/// The game that decided who was second in the first pool, won by the other team instead.
fn put_right(day: &mut Day) {
    let stage = day.t().stages[0].id;
    let rows = qb_engine::standings::table(day.t(), stage, 0).unwrap();
    let (second, third) = (rows[1].team, rows[2].team);
    let game = day.t().games.iter().find(|g| g.stage == stage && day.t().sides(g).is_some_and(|s| s.contains(&second) && s.contains(&third))).unwrap().clone();
    let points = if day.t().sides(&game).unwrap()[0] == third { [400, 0] } else { [0, 400] };
    let fix = Command::EnterResult { game: game.id, points, outcome: Outcome::Played, sheet: None, settles: false, force: false };
    assert!(day.refused(fix.clone()).message.contains("asks about the brackets again"));
    let Command::EnterResult { game, points, outcome, .. } = fix else { unreachable!() };
    day.go(Command::EnterResult { game, points, outcome, sheet: None, settles: false, force: true });
}

#[test]
fn a_corrected_score_asks_about_the_brackets_again() {
    let mut day = bracketed();
    let before: Vec<Vec<TeamId>> = day.t().stages[1].groups.iter().map(|g| g.teams.clone().unwrap()).collect();
    put_right(&mut day);
    let step = day.view().decisions[0].step.clone();
    let NextStep::ConfirmBrackets { stage, groups, now, .. } = step else { panic!("expected brackets, got {step:?}") };
    assert_eq!(now.as_ref(), Some(&before));
    assert_ne!(seats(&groups)[0], before[0]);
    // The round waits for an answer, and keeping the old ones is one.
    assert!(matches!(day.view().next, Some(NextStep::ConfirmBrackets { .. })));
    let mut kept = Day(day.0.clone());
    kept.go(Command::ConfirmBrackets { stage, groups: before.clone() });
    assert!(kept.view().decisions.is_empty());
    assert!(matches!(kept.view().next, Some(NextStep::StartRound { round: 4, .. })));

    day.go(Command::ConfirmBrackets { stage, groups: seats(&groups) });
    assert_eq!(day.t().stages[1].groups[0].teams.as_ref(), Some(&seats(&groups)[0]));
    assert!(day.view().decisions.is_empty());
    day.sound();
}

#[test]
fn brackets_stay_once_a_round_in_them_starts() {
    let mut day = bracketed();
    put_right(&mut day);
    let NextStep::ConfirmBrackets { stage, groups, .. } = day.view().decisions[0].step.clone() else { panic!("expected brackets") };
    day.go(Command::StartRound { round: 4 });
    assert!(day.view().decisions.is_empty());
    day.refused(Command::ConfirmBrackets { stage, groups: seats(&groups) });
}

#[test]
fn a_bigger_win_does_not_ask_about_the_brackets() {
    let mut day = bracketed();
    let game = day.t().games[0].id;
    let points = day.t().results[&game].points.map(|p| p + if p == 300 { 5 } else { 0 });
    day.go(Command::EnterResult { game, points, outcome: Outcome::Played, sheet: None, settles: false, force: true });
    assert!(day.view().decisions.is_empty());
}

#[test]
fn a_late_team_does_not_play_in_a_closed_room() {
    let mut day = Day::new(6, 3, 5);
    day.go(ROUND_ROBIN);
    day.round(1, "ABCDEF");
    let c = day.id("Team C");
    let theirs = day.t().games.iter().find(|g| g.round == 3 && day.t().sides(g).unwrap().contains(&c)).unwrap().clone();
    let room = theirs.room.unwrap();
    day.go(Command::RemoveTeam { team: c, force: false });
    day.go(close(room, true));
    assert_eq!(day.t().game(theirs.id).unwrap().room, Some(room), "every other room had a game");
    let join = late("Team Z", LatePlace::Team { team: c, round: 2 });
    assert!(day.refused(join.clone()).message.contains("Every room has a game"));
    day.go(Command::SetRoomCount { count: 3 });
    day.go(join);
    day.sound();
    let z = day.id("Team Z");
    let mine: Vec<&Game> = day.t().games.iter().filter(|g| day.t().sides(g).unwrap().contains(&z)).collect();
    assert_eq!(mine.len(), 4);
    assert!(mine.iter().all(|g| g.room != Some(room)));
}

#[test]
fn brackets_wait_for_a_score_being_corrected() {
    let mut day = bracketed();
    let game = day.t().games[0].clone();
    let points = day.t().results[&game.id].points;
    day.go(Command::ClearResult { game: game.id, force: true });
    assert!(!matches!(day.view().next, Some(NextStep::StartRound { .. })), "{:?}", day.view().next);
    let why = day.refused(Command::StartRound { round: 4 });
    assert!(why.message.contains("brackets"), "{}", why.message);
    day.go(Command::EnterResult { game: game.id, points, outcome: Outcome::Played, sheet: None, settles: false, force: true });
    assert!(matches!(day.view().next, Some(NextStep::StartRound { round: 4, .. })), "{:?}", day.view().next);
}
