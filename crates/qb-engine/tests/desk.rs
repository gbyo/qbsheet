//! Staff, equipment, check-in, fees and the checklist.

use qb_engine::desk::*;
use qb_engine::history::Actor;
use qb_engine::plan::Shape;
use qb_engine::view::{self, Live, LiveCall, MissingKind};
use qb_engine::*;

struct Day(History);
impl Day {
    /// Six teams from four schools, in three rooms for five rounds.
    fn new() -> Self {
        let mut d = Day(History::default());
        d.go(Command::AddTeams { text: "Greenwood A\nRiverton\nGreenwood B\nDixie\nLakeside A\nLakeside B".into(), division: None, force: false });
        d.go(Command::SetRoomCount { count: 3 });
        d.go(Command::SetRounds { division: None, count: 5 });
        d.go(Command::ChoosePlan { division: None, shape: Shape::RoundRobin { legs: 1, last_game: false }, force: false });
        d
    }
    fn t(&self) -> &Tournament {
        self.0.state()
    }
    fn send(&mut self, c: Command) -> Result<(), Refusal> {
        if let Some(r) = self.0.prepare(&c, Actor::Director, 0)? {
            self.0.commit(r);
        }
        Ok(())
    }
    fn go(&mut self, c: Command) {
        self.send(c.clone()).unwrap_or_else(|r| panic!("{c:?} refused: {}", r.message));
    }
    fn desk(&mut self, change: DeskChange) {
        self.go(Command::Desk { change });
    }
    fn refused(&mut self, change: DeskChange) -> String {
        self.send(Command::Desk { change }).expect_err("should be refused").message
    }
    fn undo(&mut self) {
        let r = self.0.prepare_undo(0).unwrap();
        self.0.commit(r);
    }
    fn person(&self, name: &str) -> PersonId {
        self.t().desk.staff.iter().find(|p| p.name == name).unwrap_or_else(|| panic!("no {name}")).id
    }
    fn room(&self, n: usize) -> RoomId {
        self.t().rooms[n - 1].id
    }
    fn on(&self, room: usize, job: Job, round: u32) -> Option<&str> {
        self.t().on_duty(self.room(room), job, round).map(|p| p.name.as_str())
    }
    fn mods(&self, round: u32) -> [Option<&str>; 3] {
        [1, 2, 3].map(|r| self.on(r, Job::Moderator, round))
    }
    fn post(&mut self, name: &str, room: usize, round: u32, only: bool) {
        let (person, room) = (Some(self.person(name)), self.room(room));
        self.desk(DeskChange::Post { person, room, job: Job::Moderator, round, only });
    }
    fn finish(&mut self, round: u32) {
        self.go(Command::StartRound { round });
        let games: Vec<GameId> = self.t().games.iter().filter(|g| g.round == round && !self.t().is_settled(g)).map(|g| g.id).collect();
        for game in games {
            self.go(Command::EnterResult { game, points: [200, 100], outcome: Outcome::Played, sheet: None, settles: false, force: false });
        }
    }
    /// Nobody is in two places, in any round.
    fn sound(&self) {
        for round in 1..=self.t().last_round() {
            let mut all: Vec<&str> =
                (1..=3).flat_map(|r| [Job::Moderator, Job::Scorekeeper].map(|j| self.on(r, j, round))).flatten().collect();
            let n = all.len();
            all.sort_unstable();
            all.dedup();
            assert_eq!(all.len(), n, "round {round}");
        }
    }
    fn missing(&self, round: u32) -> Vec<(MissingKind, Vec<String>)> {
        view::missing(self.t(), &Live::default(), round).into_iter().map(|m| (m.what, m.who)).collect()
    }
}

fn staffed() -> Day {
    let mut d = Day::new();
    d.desk(DeskChange::AddStaff {
        text: "Ana, 555-0101, greenwood, moderator\nBo, moderator\nCy\tDixie\t(555) 010-2222\nDee, scorekeeper\nEve, scorekeeper".into(),
    });
    d
}

#[test]
fn a_pasted_list_is_read_in_any_order() {
    let mut d = staffed();
    let p = |d: &Day, name: &str| d.t().person(d.person(name)).unwrap().clone();
    let ana = p(&d, "Ana");
    // The school is spelled as its teams have it.
    assert_eq!((ana.phone.as_str(), ana.school.as_str(), ana.can), ("555-0101", "Greenwood", Can::Moderate));
    let cy = p(&d, "Cy");
    assert_eq!((cy.phone.as_str(), cy.school.as_str(), cy.can), ("(555) 010-2222", "Dixie", Can::Both));
    assert!(d.refused(DeskChange::AddStaff { text: "ana\n BO ".into() }).contains("already"));
    d.desk(DeskChange::AddStaff { text: "Bo\nFay".into() });
    assert_eq!(d.t().desk.staff.len(), 6);
}

#[test]
fn someone_stays_in_a_room_until_they_are_given_another() {
    let mut d = staffed();
    d.post("Ana", 1, 1, false);
    d.post("Bo", 2, 1, false);
    // Planned for the afternoon.
    d.post("Ana", 3, 4, false);
    assert_eq!([1, 3, 4, 5].map(|r| d.mods(r)[0]), [Some("Ana"), Some("Ana"), None, None]);
    assert_eq!(d.mods(5), [None, Some("Bo"), Some("Ana")]);
    // Covering one round puts everything back afterwards.
    d.post("Bo", 1, 2, true);
    assert_eq!(d.mods(2), [Some("Bo"), None, None]);
    assert_eq!(d.mods(3), [Some("Ana"), Some("Bo"), None]);
    d.sound();
    d.undo();
    assert_eq!(d.mods(2), [Some("Ana"), Some("Bo"), None]);
    // A new place is for the rest of the day, whatever was planned before.
    d.post("Ana", 2, 2, false);
    assert_eq!([d.mods(1), d.mods(2), d.mods(4)], [[Some("Ana"), Some("Bo"), None], [None, Some("Ana"), None], [None, Some("Ana"), None]]);
    d.sound();
}

#[test]
fn empty_places_are_filled_away_from_home() {
    let mut d = staffed();
    d.desk(DeskChange::FillPosts { round: 1 });
    d.sound();
    for round in 1..=5 {
        assert!(d.mods(round).iter().all(Option::is_some), "round {round}: {:?}", d.mods(round));
        assert!(!d.mods(round).contains(&Some("Dee")), "a scorekeeper was asked to read");
    }
    assert_eq!((1..=3).filter(|r| d.on(*r, Job::Scorekeeper, 1).is_some()).count(), 2);
    assert!(d.refused(DeskChange::FillPosts { round: 1 }).contains("Nobody is free"));

    // All at once gives the same as one at a time.
    d.desk(DeskChange::KeepApart);
    let all = view::desk(d.t()).clashes;
    assert!(all.iter().all(|c| c.fix.is_none()));
    d.sound();
    d.undo();

    // Whoever still meets their own school can trade for that round, and nobody else moves.
    for _ in 0..10 {
        let Some(clash) = view::desk(d.t()).clashes.into_iter().find(|c| c.fix.is_some()) else { break };
        let before: Vec<_> = (1..=5).filter(|r| *r != clash.round).map(|r| d.mods(r).map(|x| x.map(str::to_string))).collect();
        d.go(clash.fix.unwrap().command);
        let after: Vec<_> = (1..=5).filter(|r| *r != clash.round).map(|r| d.mods(r).map(|x| x.map(str::to_string))).collect();
        assert_eq!(before, after);
        d.sound();
    }
    assert_eq!(view::desk(d.t()).clashes.len(), all.len());
}

#[test]
fn a_no_show_leaves_a_gap_that_a_spare_fills() {
    let mut d = staffed();
    d.desk(DeskChange::FillPosts { round: 1 });
    let [ana, bo] = ["Ana", "Bo"].map(|n| d.person(n));
    let anas = d.mods(1).iter().position(|m| *m == Some("Ana")).unwrap() + 1;
    d.desk(DeskChange::Presence { person: bo, state: Presence::Here });
    // Cy has a room and has not been seen.
    assert!(d.missing(1).iter().any(|(k, who)| *k == MissingKind::Staff && who.iter().any(|w| w.starts_with("Cy ((555) 010-2222, Room"))));
    d.finish(1);
    d.desk(DeskChange::Presence { person: ana, state: Presence::Gone });
    // She did work in round 1.
    assert_eq!((d.on(anas, Job::Moderator, 1), d.on(anas, Job::Moderator, 2)), (Some("Ana"), None));
    assert!(d.missing(2).contains(&(MissingKind::Moderators, vec![format!("Room {anas}")])));
    // Everyone else worked in round 1, so nobody is asked about them.
    assert!(!d.missing(2).iter().any(|(k, _)| *k == MissingKind::Staff));
    assert!(d.refused(DeskChange::RemovePerson { person: ana }).contains("finished game"));
    d.desk(DeskChange::AddStaff { text: "Gus".into() });
    d.desk(DeskChange::FillPosts { round: 2 });
    assert_eq!(d.on(anas, Job::Moderator, 2), Some("Gus"));
    d.sound();
    // The reports and the files say who read.
    let names = |d: &Day| view::reports(d.t()).games.iter().map(|g| (g.round, g.room.clone(), g.moderator.clone())).collect::<Vec<_>>();
    assert!(names(&d).contains(&(1, format!("Room {anas}"), "Ana".into())));
    assert!(view::qbj(d.t()).to_string().contains(r#""moderator":"Ana""#));
    assert!(view::yft(d.t()).to_string().contains(r#""moderator":"Ana""#));
}

#[test]
fn buzzers_go_to_rooms_and_a_broken_set_is_replaced() {
    let mut d = Day::new();
    assert!(d.missing(1).is_empty(), "nothing is asked before a list is used");
    d.desk(DeskChange::AddThings { kind: Kind::Buzzers, count: 1, name: String::new(), from: String::new() });
    d.desk(DeskChange::AddThings { kind: Kind::Buzzers, count: 2, name: String::new(), from: "greenwood".into() });
    let names: Vec<_> = d.t().desk.things.iter().map(|x| (x.name.clone(), x.from.clone(), x.state)).collect();
    assert_eq!(names[0], ("Buzzers 1".into(), String::new(), Condition::Works));
    assert_eq!(names[2], ("Buzzers 3".into(), "Greenwood".into(), Condition::Coming));
    d.desk(DeskChange::PlaceBuzzers);
    assert!(view::desk(d.t()).no_buzzers.is_empty());
    assert!(d.refused(DeskChange::PlaceBuzzers).contains("no spare"));
    d.desk(DeskChange::AddThings { kind: Kind::Buzzers, count: 1, name: String::new(), from: String::new() });

    // Room 2 calls, and the call offers the spare.
    let room = d.room(2);
    let call = |reason: &str| LiveCall { room, reason: reason.into(), packet: false, game: None, at: 5, coming: false, who: None, ruling: false };
    let live = |c| Live { calls: vec![c], ..Live::default() };
    let v = view::run(d.t(), &live(call("Buzzers or device not working")), None);
    let send = v.calls[0].send[0].clone();
    assert_eq!(send.label, "Send Buzzers 4");
    d.go(send.command);
    assert_eq!(d.t().buzzers_in(room).unwrap().name, "Buzzers 4");
    let old = d.t().desk.things.iter().find(|x| x.state == Condition::Broken).unwrap();
    assert_eq!((old.room, d.t().spare_buzzers().len()), (None, 0));

    // One more breaks, and nothing is left to send.
    let id = d.t().buzzers_in(d.room(1)).unwrap().id;
    d.desk(DeskChange::Condition { things: vec![id], state: Condition::Broken });
    assert_eq!(d.missing(1), [(MissingKind::Buzzers, vec!["Room 1".to_string()])]);
    d.desk(DeskChange::Place { thing: id, room: Some(d.room(1)) });
    assert!(d.missing(1).is_empty());
}

#[test]
fn check_in_says_who_to_phone() {
    let mut d = Day::new();
    let id = |d: &Day, n: &str| d.t().teams.iter().find(|x| x.name == n).unwrap().id;
    let about = School { contact: "Pat Lee".into(), phone: "555-0199".into(), ..School::default() };
    d.desk(DeskChange::School { school: "Dixie".into(), about });
    assert!(d.missing(1).is_empty());
    let all: Vec<TeamId> = d.t().teams.iter().map(|x| x.id).filter(|x| *x != id(&d, "Dixie")).collect();
    d.desk(DeskChange::Arrived { teams: all, here: true });
    assert_eq!(d.missing(1), [(MissingKind::Teams, vec!["Dixie (Pat Lee, 555-0199)".to_string()])]);
    let dixie = id(&d, "Dixie");
    let room = d.t().games.iter().find(|g| g.round == 1 && d.t().sides(g).unwrap().contains(&dixie)).unwrap().room.unwrap();
    let live = Live { calls: vec![LiveCall { room, reason: "A team is not here".into(), packet: false, game: None, at: 5, coming: false, who: None, ruling: false }], ..Live::default() };
    assert_eq!(view::run(d.t(), &live, None).calls[0].phone, ["Dixie: Pat Lee, 555-0199"]);
    // Checked in this morning, and lost now. The call says which game it is about.
    d.desk(DeskChange::Arrived { teams: vec![dixie], here: true });
    let later = d.t().games.iter().find(|g| g.round > 1 && d.t().sides(g).unwrap().contains(&dixie)).unwrap().clone();
    let call = LiveCall { room: later.room.unwrap(), reason: "A team is not here".into(), packet: false, game: Some(later.id), at: 5, coming: false, who: None, ruling: false };
    let live = Live { calls: vec![call], ..Live::default() };
    assert_eq!(view::run(d.t(), &live, None).calls[0].phone, ["Dixie: Pat Lee, 555-0199"]);

    d.finish(1);
    assert!(d.missing(2).is_empty(), "a team that has played is here");

    // A school with a new name keeps what is known about it.
    let x = d.t().team(dixie).unwrap().clone();
    d.go(Command::SetTeam { team: dixie, name: "Dixie High".into(), players: x.players, tags: vec![], fixed: vec![] });
    assert_eq!(d.t().desk.schools["Dixie High"].contact, "Pat Lee");
}

#[test]
fn a_school_owes_for_its_teams_less_what_it_brings() {
    let mut d = staffed();
    d.desk(DeskChange::AddThings { kind: Kind::Buzzers, count: 2, name: String::new(), from: "Greenwood".into() });
    d.desk(DeskChange::Fees { fees: Fees { team: 80_00, more: Some(60_00), buzzers: 10_00, staff: 20_00 } });
    let line = |d: &Day, name: &str| view::desk(d.t()).schools.into_iter().find(|s| s.name == name).unwrap();
    assert_eq!(line(&d, "Greenwood").total, 80_00 + 60_00 - 20_00 - 20_00);
    assert_eq!((line(&d, "Dixie").total, line(&d, "Riverton").total), (60_00, 80_00));
    // A broken set earns nothing.
    let id = d.t().desk.things[0].id;
    d.desk(DeskChange::Condition { things: vec![id], state: Condition::Broken });
    let about = School { paid: 50_00, change: -5_00, why: "Long drive".into(), ..School::default() };
    d.desk(DeskChange::School { school: "Greenwood".into(), about });
    let g = line(&d, "Greenwood");
    assert_eq!(g.total, 105_00);
    assert_eq!(g.bill.iter().map(|b| b.what.as_str()).collect::<Vec<_>>(), ["First team", "1 more team", "1 buzzer set brought", "1 person on the staff", "Long drive"]);
    // Never less than nothing.
    d.desk(DeskChange::Fees { fees: Fees { team: 5_00, staff: 20_00, ..Fees::default() } });
    assert_eq!(line(&d, "Dixie").total, 0);
}

#[test]
fn the_checklist_starts_with_the_usual_jobs() {
    let mut d = Day::new();
    let first = view::desk(d.t()).tasks[0].text.clone();
    assert!(d.t().desk.tasks.is_none());
    d.desk(DeskChange::TickTask { text: first.clone(), done: true });
    d.desk(DeskChange::AddTask { when: When::Before, text: "  Bring   snacks ".into() });
    assert!(d.refused(DeskChange::AddTask { when: When::End, text: "bring snacks".into() }).contains("already"));
    let gone = view::desk(d.t()).tasks.last().unwrap().text.clone();
    d.desk(DeskChange::RemoveTask { text: gone.clone() });
    let now = view::desk(d.t()).tasks;
    assert!(now[0].done && now.iter().any(|x| x.text == "Bring snacks") && !now.iter().any(|x| x.text == gone));
    assert!(now.windows(2).all(|w| w[0].when <= w[1].when));
}

#[test]
fn everything_survives_being_saved_and_opened() {
    let mut d = staffed();
    d.desk(DeskChange::FillPosts { round: 1 });
    d.desk(DeskChange::AddThings { kind: Kind::Other, count: 1, name: "Projector".into(), from: "Bo".into() });
    let text = serde_json::to_string(d.0.records()).unwrap();
    let again = History::load(serde_json::from_str(&text).unwrap());
    assert_eq!(again.state(), d.t());
    // Its numbers are not used again for something else.
    let most = d.t().desk.things.iter().map(|x| x.id).max().unwrap();
    assert!(d.t().next_id > most);
}

#[test]
fn finished_games_keep_who_was_there() {
    let mut d = staffed();
    d.desk(DeskChange::FillPosts { round: 1 });
    d.finish(1);
    // Room 1 has finished round 2, and the others are still playing.
    d.go(Command::StartRound { round: 2 });
    let (room, bo) = (d.room(1), d.person("Bo"));
    d.desk(DeskChange::Post { person: Some(bo), room, job: Job::Moderator, round: 2, only: false });
    let game = d.t().games.iter().find(|g| g.round == 2 && g.room == Some(room)).unwrap().id;
    d.go(Command::EnterResult { game, points: [200, 100], outcome: Outcome::Played, sheet: None, settles: false, force: false });
    d.desk(DeskChange::Presence { person: bo, state: Presence::Gone });
    assert_eq!([d.on(1, Job::Moderator, 2), d.on(1, Job::Moderator, 3)], [Some("Bo"), None]);
    // Somebody new from round 2 on starts with round 3 there.
    let ana = d.person("Ana");
    d.desk(DeskChange::Post { person: Some(ana), room, job: Job::Moderator, round: 2, only: false });
    assert_eq!([d.on(1, Job::Moderator, 2), d.on(1, Job::Moderator, 3)], [Some("Bo"), Some("Ana")]);
    d.sound();

    for round in 2..=5 {
        d.finish(round);
    }
    let last = d.mods(5);
    let last = last.map(|x| x.map(str::to_string));
    d.desk(DeskChange::Presence { person: ana, state: Presence::Gone });
    assert_eq!(d.mods(5).map(|x| x.map(str::to_string)), last, "leaving after the last game changes nothing");
}

#[test]
fn money_is_not_lost() {
    let mut d = staffed();
    d.desk(DeskChange::Fees { fees: Fees { team: 8000, more: Some(0), buzzers: 0, staff: 2000 } });
    let owes = |d: &Day, school: &str| bill(d.t(), school).iter().map(|(_, c)| c).sum::<i32>();
    // The discount for somebody who worked stays when they go home. A no-show earns none.
    d.desk(DeskChange::FillPosts { round: 1 });
    d.finish(1);
    let helper = d.t().desk.staff.iter().find(|p| !p.school.is_empty() && d.t().has_worked(p.id)).unwrap().clone();
    let before = owes(&d, &helper.school);
    d.desk(DeskChange::Presence { person: helper.id, state: Presence::Gone });
    assert_eq!(owes(&d, &helper.school), before);

    // One school was spelled two ways, and both paid something.
    let pay = |d: &mut Day, school: &str, paid| d.desk(DeskChange::School { school: school.into(), about: School { paid, contact: school.into(), ..School::default() } });
    pay(&mut d, "Riverton", 3000);
    pay(&mut d, "Dixie", 5000);
    let x = d.t().teams.iter().find(|x| x.name == "Riverton").unwrap().clone();
    d.go(Command::SetTeam { team: x.id, name: "Dixie B".into(), players: x.players, tags: vec![], fixed: vec![] });
    let about = &d.t().desk.schools["Dixie"];
    assert_eq!((about.paid, about.contact.as_str()), (8000, "Dixie"));
    assert!(!d.t().desk.schools.contains_key("Riverton"));

    let worst = School { paid: i32::MIN, ..School::default() };
    assert!(d.refused(DeskChange::School { school: "Dixie".into(), about: worst }).contains("too large"));
}

#[test]
fn one_spare_set_goes_to_one_room() {
    let mut d = Day::new();
    d.desk(DeskChange::AddThings { kind: Kind::Buzzers, count: 4, name: String::new(), from: String::new() });
    d.desk(DeskChange::PlaceBuzzers);
    let spare = d.t().spare_buzzers()[0].id;
    let send = |d: &Day, n| DeskChange::Replace { thing: d.t().buzzers_in(d.room(n)).map(|x| x.id), room: d.room(n), with: spare };
    let (first, second) = (send(&d, 1), send(&d, 2));
    d.desk(first.clone());
    assert!(d.refused(second).contains("moved"));
    assert!(d.refused(first).contains("moved"));
    assert_eq!(d.t().buzzers_in(d.room(1)).unwrap().id, spare);
    assert!(d.t().buzzers_in(d.room(2)).is_some());
}

#[test]
fn a_removed_room_frees_its_buzzers_and_its_staff() {
    let mut d = Day::new();
    d.desk(DeskChange::AddStaff { text: "Ana".into() });
    d.desk(DeskChange::AddThings { kind: Kind::Buzzers, count: 1, name: String::new(), from: String::new() });
    d.go(Command::SetRoomCount { count: 4 });
    let (extra, thing, ana) = (d.room(4), d.t().desk.things[0].id, d.person("Ana"));
    d.desk(DeskChange::Place { thing, room: Some(extra) });
    d.desk(DeskChange::Post { person: Some(ana), room: extra, job: Job::Moderator, round: 1, only: false });
    d.go(Command::SetRoomCount { count: 3 });
    assert_eq!(d.t().spare_buzzers().len(), 1);
    d.desk(DeskChange::FillPosts { round: 1 });
    assert!(d.mods(1).contains(&Some("Ana")));
    // The only moderator leaves, and Run still says that a room has nobody.
    d.desk(DeskChange::Presence { person: ana, state: Presence::Gone });
    assert!(d.missing(1).iter().any(|(k, who)| *k == MissingKind::Moderators && who.len() == 3));
}
