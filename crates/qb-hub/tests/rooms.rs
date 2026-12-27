//! Devices talking to the tournament thread, without a network.

use std::path::Path;

use qb_engine::Command;
use qb_hub::core::{Core, Msg, Own, Reach};
use qb_hub::import::*;
use qb_hub::rooms::Way;
use qb_link::join::Card;
use qb_link::proto::*;
use qb_link::result::{as_text, canonical, sha, Packed};
use qb_link::routes::mailbox::Slots;
use qb_link::routes::{Conn, Incoming};
use qb_link::seal::Seal;
use qb_store::Store;
use tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver, UnboundedSender};
use tokio::sync::{oneshot, watch};

struct Hub {
    core: UnboundedSender<Msg>,
    thread: Option<std::thread::JoinHandle<()>>,
}
impl Hub {
    fn open(path: &Path) -> Hub {
        Hub::open_with(path, |c| c)
    }
    fn open_with(path: &Path, with: impl FnOnce(Core) -> Core) -> Hub {
        let card = Card {
            identity: [1; 32],
            certificate: [2; 32],
            rtc_port: 1,
            wt_port: 2,
            name: [3; 16],
            room: 0,
            secret: [0; 16],
            mailbox: [4; 16],
            host: String::new(),
            addresses: vec![],
        };
        let reach = Reach { card, lan_port: 0, scorer_url: "http://x/".into() };
        let (core, inbox) = unbounded_channel();
        let owner = with(Core::new(Store::open(path).unwrap(), reach, None).unwrap());
        Hub { core, thread: Some(std::thread::spawn(move || owner.run(inbox))) }
    }
    fn go(&self, command: Command) {
        let (reply, answer) = oneshot::channel();
        let id = qb_link::join::hex(&qb_hub::random::<8>());
        self.core.send(Msg::Do { id, command, reply }).ok().unwrap();
        answer.blocking_recv().unwrap().unwrap();
    }
    fn let_in(&self, device: &str) {
        self.device(device, true);
    }
    fn device(&self, device: &str, allow: bool) {
        let (reply, answer) = oneshot::channel();
        self.core.send(Msg::Device { id: device.into(), allow, reply }).ok().unwrap();
        answer.blocking_recv().unwrap().unwrap();
    }
    fn view(&self, screen: &str) -> serde_json::Value {
        let (out, mut got) = unbounded_channel();
        let watch = serde_json::from_value(serde_json::json!({ "screen": screen, "round": null })).unwrap();
        self.core.send(Msg::Watch { watcher: 9, watch, out }).ok().unwrap();
        serde_json::from_str::<serde_json::Value>(&got.blocking_recv().unwrap()).unwrap()["view"].clone()
    }
    fn secret(&self, room: usize) -> (u32, String) {
        let link = self.view("rooms")["rooms"][room]["link"].as_str().unwrap().to_string();
        let card = Card::decode(link.split("#j=").nth(1).unwrap()).unwrap();
        (card.room, qb_link::join::hex(&card.secret))
    }
    fn close(mut self) {
        self.core.send(Msg::Stop).ok().unwrap();
        self.thread.take().unwrap().join().unwrap();
    }
}

struct Phone {
    id: u64,
    device: String,
    core: UnboundedSender<Msg>,
    got: UnboundedReceiver<(u64, Option<String>)>,
}
impl Phone {
    fn new(hub: &Hub, id: u64) -> Phone {
        let (conn, got) = Conn::pair(id);
        hub.core.send(Msg::Link(Incoming::Open(conn))).ok().unwrap();
        Phone { id, device: format!("device-{id}"), core: hub.core.clone(), got }
    }
    fn say(&self, m: &FromScorer) {
        self.core.send(Msg::Link(Incoming::Text(self.id, serde_json::to_string(m).unwrap()))).ok().unwrap();
    }
    fn hello(&self, (room, secret): (u32, String), key: Option<String>, logs: Vec<Head>) {
        self.say(&FromScorer::Hello { v: VERSION, device: self.device.clone(), name: "Test".into(), room, secret: Some(secret), key, logs });
    }
    /// The next message, or `None` if Director hung up.
    fn hear(&mut self) -> Option<FromDirector> {
        self.got.blocking_recv()?.1.map(|t| serde_json::from_str(&t).unwrap())
    }
    fn hear_until(&mut self, f: impl Fn(&FromDirector) -> bool) -> FromDirector {
        loop {
            let m = self.hear().expect("still connected");
            if f(&m) {
                return m;
            }
        }
    }
}

fn log(id: &str, bodies: &[String]) -> Vec<WireEntry> {
    let mut hash = String::new();
    (1..)
        .zip(bodies)
        .map(|(seq, body)| {
            hash = entry_hash(&hash, id, seq, body);
            WireEntry { seq, hash: hash.clone(), body: body.clone() }
        })
        .collect()
}
fn body(op: Op) -> String {
    serde_json::to_string(&[op]).unwrap()
}
fn finished(points: [i32; 2]) -> Vec<String> {
    vec![
        body(Op::Summary { points: [10, 0], question: 4 }),
        body(Op::Final { points, tossups: Some(20), protest: false, qbj: serde_json::json!({}) }),
    ]
}
fn day(path: &Path) -> Hub {
    let hub = Hub::open(path);
    hub.go(Command::AddTeams { text: "Greenwood\nRiverton\nEast\nWest".into() });
    hub.go(Command::SetRoomCount { count: 2 });
    hub.go(Command::ChoosePlan { shape: qb_engine::plan::Shape::RoundRobin { legs: 1, last_game: false } });
    hub.go(Command::StartRound { round: 1 });
    hub
}
fn first_game(welcome: &FromDirector) -> u32 {
    let FromDirector::Welcome { room, .. } = welcome else { panic!("{welcome:?}") };
    room.games[0].id
}

#[test]
fn a_result_is_counted_once_even_if_director_closes_and_the_room_repeats_it() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("Day.qbst");
    let hub = day(&path);
    let secret = hub.secret(0);
    let mut phone = Phone::new(&hub, 1);
    phone.hello(secret.clone(), None, vec![]);
    let welcome = phone.hear().unwrap();
    let game = first_game(&welcome);
    let FromDirector::Welcome { key, .. } = welcome else { unreachable!() };
    let entries = log("log-one-1", &finished([210, 100]));
    let push = |e: &[WireEntry]| FromScorer::Push { log: "log-one-1".into(), game, entries: e.to_vec() };
    phone.say(&push(&entries));
    let ack = phone.hear_until(|m| matches!(m, FromDirector::Ack { .. }));
    assert_eq!(ack, FromDirector::Ack { log: "log-one-1".into(), seq: 2, hash: entries[1].hash.clone() });
    phone.hear_until(|m| matches!(m, FromDirector::Room { room, .. } if room.games[0].state == RoomGameState::Accepted));
    hub.close();

    let hub = Hub::open(&path);
    let mut phone = Phone::new(&hub, 1);
    phone.hello(secret, Some(key), vec![Head { log: "log-one-1".into(), seq: 0, hash: String::new() }]);
    let FromDirector::Welcome { logs, .. } = phone.hear().unwrap() else { panic!() };
    assert_eq!((logs[0].seq, logs[0].hash.as_str()), (2, entries[1].hash.as_str()), "Director remembers what it has");
    phone.say(&push(&entries));
    phone.hear_until(|m| matches!(m, FromDirector::Ack { seq: 2, .. }));
    let run = hub.view("run");
    assert_eq!(run["day"][0]["finals"], 1);
    assert_eq!(run["round"]["games"][0]["points"], serde_json::json!([210, 100]));
    hub.close();
}

#[test]
fn a_second_device_waits_and_a_stranger_is_refused() {
    let dir = tempfile::tempdir().unwrap();
    let hub = day(&dir.path().join("Day.qbst"));
    let mut one = Phone::new(&hub, 1);
    one.hello(hub.secret(0), None, vec![]);
    assert!(matches!(one.hear(), Some(FromDirector::Welcome { .. })));

    let mut two = Phone::new(&hub, 2);
    two.hello(hub.secret(0), None, vec![]);
    assert_eq!(two.hear(), Some(FromDirector::Wait));
    two.say(&FromScorer::Push { log: "log-two-2".into(), game: 1, entries: log("log-two-2", &finished([5, 0])) });
    assert_eq!(hub.view("run")["joining"][0]["device"], "device-2");
    hub.let_in("device-2");
    assert!(matches!(two.hear(), Some(FromDirector::Welcome { .. })), "nothing it sent while waiting was answered");

    let mut three = Phone::new(&hub, 3);
    three.hello((hub.secret(0).0, "0".repeat(32)), None, vec![]);
    assert_eq!(three.hear(), Some(FromDirector::No { why: Refused::NotAllowed }));
    // A card for one room does not open another.
    let mut four = Phone::new(&hub, 4);
    four.hello((hub.secret(1).0, hub.secret(0).1), None, vec![]);
    assert_eq!(four.hear(), Some(FromDirector::No { why: Refused::NotAllowed }));
    hub.close();
}

#[test]
fn two_histories_of_one_log_are_noticed() {
    let dir = tempfile::tempdir().unwrap();
    let hub = day(&dir.path().join("Day.qbst"));
    let mut phone = Phone::new(&hub, 1);
    phone.hello(hub.secret(0), None, vec![]);
    let game = first_game(&phone.hear().unwrap());
    for (points, fork) in [([200, 100], false), ([50, 60], true)] {
        phone.say(&FromScorer::Push { log: "log-one-1".into(), game, entries: log("log-one-1", &finished(points)) });
        let m = phone.hear_until(|m| !matches!(m, FromDirector::Room { .. }));
        assert_eq!(matches!(m, FromDirector::Fork { seq: 2, .. }), fork, "{m:?}");
    }
    assert_eq!(hub.view("run")["round"]["games"][0]["points"], serde_json::json!([200, 100]));
    hub.close();
}

#[test]
fn players_typed_in_one_room_reach_the_next() {
    let dir = tempfile::tempdir().unwrap();
    let hub = day(&dir.path().join("Day.qbst"));
    let mut phone = Phone::new(&hub, 1);
    phone.hello(hub.secret(0), None, vec![]);
    let FromDirector::Welcome { room, .. } = phone.hear().unwrap() else { panic!() };
    let (game, team) = (room.games[0].id, room.games[0].teams[0].id);
    let bodies = [
        body(Op::Roster { team, players: vec!["Ada".into(), "Grace".into()] }),
        serde_json::to_string(&[
            Op::Roster { team, players: vec!["ada".into(), "Alan".into()] },
            Op::Final { points: [200, 100], tossups: Some(20), protest: false, qbj: serde_json::json!({}) },
        ])
        .unwrap(),
    ];
    phone.say(&FromScorer::Push { log: "log-one-1".into(), game, entries: log("log-one-1", &bodies) });
    phone.hear_until(|m| matches!(m, FromDirector::Ack { seq: 2, .. }));
    let setup = hub.view("setup");
    let found = setup["teams"].as_array().unwrap().iter().find(|t| t["id"] == team).unwrap();
    let names: Vec<&str> = found["players"].as_array().unwrap().iter().filter_map(|p| p["name"].as_str()).collect();
    assert_eq!(names, ["Ada", "Grace", "Alan"]);
    assert_eq!(hub.view("run")["day"][0]["finals"], 1, "two changes in one message both count");
    hub.close();
}

#[test]
fn a_second_device_carries_on_from_what_the_first_recorded() {
    let dir = tempfile::tempdir().unwrap();
    let hub = day(&dir.path().join("Day.qbst"));
    let secret = hub.secret(0);
    let mut first = Phone::new(&hub, 1);
    first.hello(secret.clone(), None, vec![]);
    let game = first_game(&first.hear().unwrap());
    let add = |id: &str| body(Op::Add { event: serde_json::json!({ "id": id }), after: None });
    let summary = |question| body(Op::Summary { points: [10, 0], question });
    let short = [add("a"), summary(1)];
    let long = [add("a"), summary(1), add("b"), summary(7)];
    first.say(&FromScorer::Push { log: "log-long".into(), game, entries: log("log-long", &long) });
    first.hear_until(|m| matches!(m, FromDirector::Ack { .. }));
    first.say(&FromScorer::Push { log: "log-short".into(), game, entries: log("log-short", &short) });
    first.hear_until(|m| matches!(m, FromDirector::Ack { log, .. } if log == "log-short"));

    let mut second = Phone::new(&hub, 2);
    second.hello(secret, None, vec![]);
    assert_eq!(second.hear().unwrap(), FromDirector::Wait);
    // Not let in yet, so it is told nothing.
    second.say(&FromScorer::Copy { game });
    hub.let_in("device-2");
    let welcome = second.hear().unwrap();
    assert_eq!(first_game(&welcome), game);
    let FromDirector::Welcome { room, .. } = &welcome else { unreachable!() };
    assert!(room.games[0].begun);
    second.say(&FromScorer::Copy { game });
    let copy = second.hear_until(|m| matches!(m, FromDirector::Copy { .. }));
    assert_eq!(copy, FromDirector::Copy { game, entries: long.to_vec() });
    hub.close();
}

#[test]
fn a_device_that_moved_rooms_gets_in_once_the_one_before_it_has_gone() {
    let dir = tempfile::tempdir().unwrap();
    let hub = day(&dir.path().join("Day.qbst"));
    let mut one = Phone::new(&hub, 1);
    one.hello(hub.secret(0), None, vec![]);
    let Some(FromDirector::Welcome { key, .. }) = one.hear() else { panic!() };
    let mut two = Phone::new(&hub, 2);
    two.hello(hub.secret(1), None, vec![]);
    assert!(matches!(two.hear(), Some(FromDirector::Welcome { .. })));

    // It scans the other room's code, where a device is already scoring.
    one.hello(hub.secret(1), Some(key.clone()), vec![]);
    one.hear_until(|m| *m == FromDirector::Wait);
    hub.device("device-2", false);
    one.hello(hub.secret(1), Some(key), vec![]);
    one.hear_until(|m| matches!(m, FromDirector::Welcome { .. }));
    hub.close();
}

/// The state left in the mailbox for a card, once `f` accepts it.
fn left(slots: &mut watch::Receiver<Slots>, secret: &str, f: impl Fn(&Left) -> bool) -> Left {
    let bytes: Vec<u8> = (0..16).map(|i| u8::from_str_radix(&secret[2 * i..2 * i + 2], 16).unwrap()).collect();
    let slot = Seal::new(&bytes.try_into().unwrap()).slot;
    for _ in 0..200 {
        if let Some(all) = &slots.borrow_and_update().rooms {
            let state = all.iter().find(|s| s.seal.slot == slot).and_then(|s| s.state.clone());
            if let Some(left) = state.map(|s| serde_json::from_str::<Left>(&s).unwrap()).filter(|l| f(l)) {
                return left;
            }
        }
        std::thread::sleep(std::time::Duration::from_millis(10));
    }
    panic!("nothing like that was left")
}

#[test]
fn each_room_finds_its_newest_games_in_the_mailbox() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("Day.qbst");
    day(&path).close();
    let (leave, mut slots) = watch::channel(Slots::default());
    let (leave_own, mut own_slots) = watch::channel(Slots::default());
    let hub = Hub::open_with(&path, |c| c.with_mailbox([leave, leave_own]).unwrap());
    let (one, two) = (hub.secret(0), hub.secret(1));
    assert_ne!(one.1, two.1);
    let first = left(&mut slots, &one.1, |_| true);
    assert_eq!((first.room.room.as_str(), first.room.games.len()), ("Room 1", 3));
    assert_eq!(left(&mut slots, &two.1, |_| true).room.room, "Room 2");
    // Only the scanned cards have anything left for them. The typed ones are places to connect to.
    let all = slots.borrow().rooms.clone().unwrap();
    assert_eq!((all.len(), all.iter().filter(|s| s.state.is_some()).count()), (4, 2));

    // The director swaps the rooms' first games.
    let (game, room) = (first.room.games[0].id, two.0);
    hub.go(Command::MoveGame { game, room });
    let moved = left(&mut slots, &two.1, |l| l.room.games[0].id == game);
    assert!(moved.at >= first.at);
    assert_ne!(left(&mut slots, &one.1, |_| true).room.games[0].id, game);

    // The director's own copy holds the same, and the hosted one stays as the spare.
    assert!(own_slots.borrow().rooms.is_none());
    let use_own = |own: Option<Own>| {
        let (reply, answer) = oneshot::channel();
        hub.core.send(Msg::OwnMailbox { own, reply }).ok().unwrap();
        answer.blocking_recv().unwrap().unwrap();
        hub.view("rooms");
    };
    use_own(Some(Own { origin: "https://m.green.workers.dev".into(), secret: "s".into() }));
    assert_eq!(left(&mut own_slots, &two.1, |_| true), left(&mut slots, &two.1, |_| true));
    let place = own_slots.borrow().place.clone();
    assert_eq!((place.url.as_str(), place.secret.as_deref()), ("wss://m.green.workers.dev", Some("s")));
    let card = |hub: &Hub| {
        let link = hub.view("rooms")["rooms"][0]["link"].as_str().unwrap().to_string();
        Card::decode(link.split("#j=").nth(1).unwrap()).unwrap()
    };
    assert_eq!(card(&hub).host, "m.green.workers.dev");

    // Off is remembered, and nothing is left.
    let turn = |hub: &Hub, on| {
        let (reply, answer) = oneshot::channel();
        hub.core.send(Msg::UseMailbox { on, reply }).ok().unwrap();
        answer.blocking_recv().unwrap().unwrap();
        hub.view("rooms");
    };
    turn(&hub, false);
    assert!(slots.borrow().rooms.is_none());
    hub.close();
    let (leave, slots) = watch::channel(Slots::default());
    let (leave_own, own_slots) = watch::channel(Slots::default());
    let hub = Hub::open_with(&path, |c| c.with_mailbox([leave, leave_own]).unwrap());
    assert_eq!(hub.view("rooms")["mailbox"], "off");
    assert!(slots.borrow().rooms.is_none());
    turn(&hub, true);
    assert!(slots.borrow().rooms.is_some() && own_slots.borrow().rooms.is_some(), "it remembers both");
    let (reply, answer) = oneshot::channel();
    hub.core.send(Msg::OwnMailbox { own: None, reply }).ok().unwrap();
    answer.blocking_recv().unwrap().unwrap();
    assert_eq!(card(&hub).host, "");
    assert!(slots.borrow().rooms.is_some() && own_slots.borrow().rooms.is_none());
    hub.close();
}

#[test]
fn a_room_can_keep_score_its_own_way_and_change_at_any_time() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("Day.qbst");
    let hub = day(&path);
    let set = |hub: &Hub, room: Option<u32>, way: Way| {
        let (reply, answer) = oneshot::channel();
        hub.core.send(Msg::KeepScore { room, way, reply }).ok().unwrap();
        answer.blocking_recv().unwrap().unwrap();
    };
    let ways = |hub: &Hub| {
        let v = hub.view("rooms");
        [&v["way"], &v["rooms"][0]["way"], &v["rooms"][1]["way"]].map(|w| w.as_str().unwrap().to_string())
    };
    assert_eq!(ways(&hub), ["qbsheet", "qbsheet", "qbsheet"]);
    let secret = hub.secret(1);
    set(&hub, Some(secret.0), Way::Paper);
    assert_eq!(ways(&hub), ["qbsheet", "qbsheet", "paper"]);
    let rooms = hub.view("rooms");
    assert!(rooms["rooms"][0]["paper"].is_null());
    assert_eq!(rooms["rooms"][1]["paper"]["games"].as_array().unwrap().len(), 3);
    hub.close();

    // It is remembered, and a room on paper can still pick up a device in the middle of the day.
    let hub = Hub::open(&path);
    assert_eq!(ways(&hub), ["qbsheet", "qbsheet", "paper"]);
    let mut phone = Phone::new(&hub, 1);
    phone.hello(secret, None, vec![]);
    assert!(matches!(phone.hear(), Some(FromDirector::Welcome { .. })));
    set(&hub, None, Way::App);
    assert_eq!(ways(&hub), ["app", "app", "app"]);
    hub.close();
}

impl Hub {
    fn import(&self, name: &str, text: String, pick: Option<ImportChoice>) -> Vec<Imported> {
        let (reply, answer) = oneshot::channel();
        self.core.send(Msg::Import { file: ImportFile { name: name.into(), text, pick }, reply }).ok().unwrap();
        answer.blocking_recv().unwrap()
    }
    fn import_one(&self, name: &str, file: &serde_json::Value) -> Imported {
        let mut found = self.import(name, file.to_string(), None);
        assert_eq!(found.len(), 1, "{found:?}");
        found.remove(0)
    }
    fn first_points(&self) -> serde_json::Value {
        self.view("run")["round"]["games"][0]["points"].clone()
    }
}

/// The file Scorer would make for a game.
fn game_file(device: &str, key: Option<&str>, log: &str, game: &RoomGame, bodies: &[String]) -> serde_json::Value {
    let packed = Packed {
        v: 1,
        tournament: qb_link::join::hex(&[1; 32]),
        game: game.id,
        log: log.into(),
        device: device.into(),
        tournament_name: "Day".into(),
        room: "Room 1".into(),
        round: 1,
        teams: [game.teams[0].name.clone(), game.teams[1].name.clone()],
        entries: bodies.to_vec(),
        file: Some(sha(&canonical(&serde_json::json!({ "version": "2.1.1", "objects": [] })))),
        check: String::new(),
        sign: None,
    };
    serde_json::json!({ "version": "2.1.1", "objects": [], "_qbsheet": packed.sealed(key) })
}

#[test]
fn a_file_and_the_network_are_two_ways_to_hear_the_same_thing() {
    let dir = tempfile::tempdir().unwrap();
    let hub = day(&dir.path().join("Day.qbst"));
    let secret = hub.secret(0);
    let mut phone = Phone::new(&hub, 1);
    phone.hello(secret, None, vec![]);
    let FromDirector::Welcome { key, room, .. } = phone.hear().unwrap() else { panic!() };
    let game = &room.games[0];
    let file = |log: &str, bodies: &[String]| game_file("device-1", Some(&key), log, game, bodies);

    // Half a game, then all of it, then all of it again, then from the device itself.
    let all = finished([210, 100]);
    let half = hub.import_one("a.qbj", &file("log-one-1", &all[..1]));
    assert_eq!((half.became, half.title.as_str()), (ImportedAs::Unfinished, "Round 1, Room 1"));
    let whole = hub.import_one("b.qbj", &file("log-one-1", &all));
    assert_eq!((whole.became, whole.score.as_deref()), (ImportedAs::Counted, Some(format!("{} 210, {} 100", game.teams[0].name, game.teams[1].name).as_str())));
    assert_eq!(hub.import_one("b (1).qbj", &file("log-one-1", &all)).became, ImportedAs::Had);
    let push = |entries: Vec<WireEntry>| FromScorer::Push { log: "log-one-1".into(), game: game.id, entries };
    phone.say(&push(log("log-one-1", &all)));
    phone.hear_until(|m| matches!(m, FromDirector::Ack { seq: 2, .. }));
    assert_eq!(hub.first_points(), serde_json::json!([210, 100]));

    // The room corrects itself. The older file, found later, changes nothing.
    let fixed = [all.clone(), finished([220, 100])].concat();
    let corrected = hub.import_one("c.qbj", &file("log-one-1", &fixed));
    assert_eq!(corrected.became, ImportedAs::Counted);
    assert!(corrected.text.contains("210"), "{}", corrected.text);
    assert_eq!(hub.import_one("b.qbj", &file("log-one-1", &all)).became, ImportedAs::Had);
    assert_eq!(hub.first_points(), serde_json::json!([220, 100]));

    // A second history under the same name, and a second device's score, are both questions.
    let other = hub.import_one("d.qbj", &file("log-one-1", &finished([90, 100])));
    assert_eq!((other.became, other.ask.unwrap().reason), (ImportedAs::Review, qb_engine::HoldReason::Conflict));
    assert_eq!(hub.first_points(), serde_json::json!([220, 100]));
    hub.close();
}

#[test]
fn a_file_nobody_vouches_for_waits_and_stays_decided() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("Day.qbst");
    let hub = day(&path);
    let secret = hub.secret(0);
    let mut phone = Phone::new(&hub, 1);
    phone.hello(secret, None, vec![]);
    let FromDirector::Welcome { key, room, .. } = phone.hear().unwrap() else { panic!() };
    let game = &room.games[0];
    let bodies = finished([210, 100]);

    let stranger = game_file("somebody", None, "log-two-2", game, &bodies);
    let wrong_key = game_file("device-1", Some("guess"), "log-two-2", game, &bodies);
    for file in [&stranger, &wrong_key] {
        let got = hub.import_one("x.qbj", file);
        assert_eq!((got.became, got.ask.unwrap().reason), (ImportedAs::Review, qb_engine::HoldReason::Unknown));
    }
    assert!(hub.first_points().is_null() || hub.view("run")["day"][0]["finals"] == 0, "nothing is counted yet");
    assert_eq!(hub.import_one("half.qbj", &game_file("somebody", None, "log-3-33", game, &bodies[..1])).became, ImportedAs::Unread);
    phone.say(&FromScorer::Copy { game: game.id });
    let copied = phone.hear_until(|m| matches!(m, FromDirector::Copy { .. }));
    assert_eq!(copied, FromDirector::Copy { game: game.id, entries: vec![] }, "nobody carries on from a stranger's file");

    hub.go(Command::SettleHeld { game: game.id, accept: false, points: [210, 100] });
    let again = hub.import_one("x.qbj", &stranger);
    assert_eq!((again.became, again.text.as_str()), (ImportedAs::Had, "You already decided on this result."));

    let mut edited = game_file("device-1", Some(&key), "log-four", game, &finished([300, 100]));
    edited["objects"] = serde_json::json!([{ "type": "Match" }]);
    let got = hub.import_one("edited.qbj", &edited);
    assert_eq!((got.became, got.ask.unwrap().reason), (ImportedAs::Review, qb_engine::HoldReason::Altered));
    hub.go(Command::SettleHeld { game: game.id, accept: true, points: [300, 100] });
    assert_eq!(hub.first_points(), serde_json::json!([300, 100]));
    hub.close();
    let hub = Hub::open(&path);
    assert_eq!(hub.import_one("edited.qbj", &edited).became, ImportedAs::Had);
    hub.close();
}

#[test]
fn a_bad_file_says_what_to_do_and_changes_nothing() {
    let dir = tempfile::tempdir().unwrap();
    let hub = day(&dir.path().join("Day.qbst"));
    let mut phone = Phone::new(&hub, 1);
    phone.hello(hub.secret(0), None, vec![]);
    let FromDirector::Welcome { key, room, .. } = phone.hear().unwrap() else { panic!() };
    let game = &room.games[0];
    let good = game_file("device-1", Some(&key), "log-one-1", game, &finished([210, 100]));
    let text = |t: &str| {
        let got = hub.import("Pool A.qbj", t.into(), None).remove(0);
        assert_eq!(got.became, ImportedAs::Unread);
        (got.title, got.text)
    };
    assert!(text("").1.contains("empty"));
    assert!(text("hello").1.contains("no QBSheet or QBJ result"));
    assert!(text(&good.to_string()[..400]).1.contains("missing"));
    assert!(text(r#"{"version":"2.1.1","objects":[]}"#).1.contains("no finished game"));
    let mut hurt = good.clone();
    hurt["_qbsheet"]["entries"][1] = "[]".into();
    let (title, why) = text(&hurt.to_string());
    assert_eq!(title, "Round 1, Room 1");
    assert!(why.contains("Ask Room 1 to send it again"), "{why}");

    let read = |v: &serde_json::Value| serde_json::from_value::<Packed>(v["_qbsheet"].clone()).unwrap();
    let elsewhere = Packed { tournament: "ff".into(), tournament_name: "Winter Open".into(), ..read(&good) }.sealed(Some(&key));
    assert!(text(&serde_json::json!({ "_qbsheet": elsewhere }).to_string()).1.contains("Winter Open"));
    let gone = Packed { teams: ["X".into(), "Y".into()], ..read(&good) }.sealed(Some(&key));
    assert!(text(&serde_json::json!({ "_qbsheet": gone }).to_string()).1.contains("not on the schedule"));
    assert_eq!(hub.view("run")["day"][0]["finals"], 0);
    hub.close();
}

#[test]
fn another_apps_file_finds_its_game_by_teams_and_round() {
    let dir = tempfile::tempdir().unwrap();
    let hub = day(&dir.path().join("Day.qbst"));
    let mut phone = Phone::new(&hub, 1);
    phone.hello(hub.secret(0), None, vec![]);
    let FromDirector::Welcome { room, .. } = phone.hear().unwrap() else { panic!() };
    let game = &room.games[0];
    let [a, b] = [&game.teams[0].name, &game.teams[1].name];
    // The shape MODAQ writes: one bare match, its totals left for the reader to add up.
    let side = |name: &str, tens: u32, bonus: u32| {
        serde_json::json!({
            "team": { "name": name, "players": [{ "name": "Amy" }] }, "bonus_points": bonus,
            "match_players": [{ "player": { "name": "Amy" }, "tossups_heard": 20,
                "answer_counts": [{ "number": tens, "answer": { "value": 10 } }, { "number": 1, "answer": { "value": -5 } }] }],
        })
    };
    let bare = |x: &str, y: &str| serde_json::json!({ "tossups_read": 20, "match_teams": [side(x, 8, 130), side(y, 5, 60)], "match_questions": [] });

    // The other way round, and typed differently.
    let got = hub.import_one("Round_1_x.qbj", &bare(&b.to_uppercase(), &format!(" {a}")));
    assert_eq!((got.became, got.title.as_str()), (ImportedAs::Review, "Round 1, Room 1"), "{}", got.text);
    assert_eq!(got.score, Some(format!("{a} 105, {b} 205")));
    hub.go(Command::SettleHeld { game: game.id, accept: true, points: [105, 205] });
    let players = hub.view("reports")["players"].clone();
    let of = |team: &str| players.as_array().unwrap().iter().find(|p| p["team_name"] == team).unwrap()["points"].clone();
    assert_eq!((of(a), of(b)), (45.into(), 75.into()), "statistics follow the teams");
    assert_eq!(hub.import_one("copy.qbj", &bare(b, a)).became, ImportedAs::Had);

    // A name nobody here has. The director says which game it was.
    let [c, d] = {
        let run = hub.view("run");
        [0, 1].map(|i| run["round"]["games"][1]["names"][i].as_str().unwrap().to_string())
    };
    let odd = bare(&d, "The Visitors");
    let asked = hub.import_one("Round_1_y.qbj", &odd);
    assert_eq!(asked.became, ImportedAs::Choose);
    assert_eq!(asked.choices[0].label, format!("Round 1, Room 2: {c} 105, {d} 205"), "{:?}", asked.choices);
    let picked = hub.import("Round_1_y.qbj", odd.to_string(), Some(asked.choices[0].clone())).remove(0);
    assert_eq!((picked.became, picked.score), (ImportedAs::Review, Some(format!("{c} 105, {d} 205"))));

    // A whole tournament, with references, as YellowFruit writes it.
    let r#ref = |id: &str| serde_json::json!({ "$ref": id });
    let whole = serde_json::json!({ "version": "2.1.1", "objects": [
        { "type": "Tournament", "phases": [{ "rounds": [{ "name": "Round 2", "matches": [r#ref("m1"), r#ref("m2")] }] }] },
        { "type": "Team", "id": "t1", "name": room.games[1].teams[0].name },
        { "type": "Team", "id": "t2", "name": room.games[1].teams[1].name },
        { "type": "Match", "id": "m1", "match_teams": [{ "team": r#ref("t1"), "points": 200 }, { "team": r#ref("t2"), "points": 150 }] },
        { "type": "Match", "id": "m2", "match_teams": [{ "team": r#ref("t1"), "forfeit_loss": true }, { "team": r#ref("t2") }] },
    ] });
    let all = hub.import("Whole.qbj", whole.to_string(), None);
    assert_eq!((all[0].became, all[0].title.as_str()), (ImportedAs::Review, "Round 2, Room 1"));
    assert!(all[1].text.contains("forfeit"), "{}", all[1].text);
    hub.close();
}

/// What a form's responses look like once they are downloaded: the same results, with anything around them.
#[test]
fn pasted_results_and_a_forms_responses_count_like_files() {
    let dir = tempfile::tempdir().unwrap();
    let hub = day(&dir.path().join("Day.qbst"));
    let mut phone = Phone::new(&hub, 1);
    phone.hello(hub.secret(0), None, vec![]);
    let FromDirector::Welcome { key, room, .. } = phone.hear().unwrap() else { panic!() };
    let long: serde_json::Value = serde_json::from_str(include_str!("files/long.qbj")).unwrap();
    let made = Packed::read(&long["_qbsheet"]).unwrap();
    let text = |n: usize, key: Option<&str>| {
        let g = &room.games[n];
        let teams = [g.teams[0].name.clone(), g.teams[1].name.clone()];
        let (tournament, log) = (qb_link::join::hex(&[1; 32]), format!("log-number-{n}"));
        let p = Packed { tournament, game: g.id, round: g.round, teams, log, file: None, ..made.clone() }.sealed(key);
        as_text(&p)
    };
    let (one, two) = (text(0, Some(&key)), text(1, None));
    let cut = &one[..one.len() / 2];
    let csv = format!("\u{feff}Timestamp,Result\n1,\"{one}\"\n2,\"{one}\"\n3,\"{two}\"\n4,\"{cut}\"\n5,I forgot\n");
    let became: Vec<_> = hub.import("Responses.csv", csv, None).iter().map(|i| i.became).collect();
    assert_eq!(became, [ImportedAs::Counted, ImportedAs::Had, ImportedAs::Review, ImportedAs::Unread]);
    let links = hub.import("Responses.csv", "Time,File\n1,https://drive.google.com/open?id=1".into(), None);
    assert!(links[0].text.contains("Download the folder"), "{}", links[0].text);
}

/// Files made by Scorer's own code. See tests/DirectorFiles.test.tsx.
#[test]
fn a_long_game_and_half_a_game_arrive_whole() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("Day.qbst");
    let hub = day(&path);
    let mut phone = Phone::new(&hub, 1);
    phone.hello(hub.secret(0), None, vec![]);
    let FromDirector::Welcome { key, room, .. } = phone.hear().unwrap() else { panic!() };
    // The same game, played by a device in this tournament.
    let ours = |text: &str, game: &RoomGame, log: &str| {
        let mut file: serde_json::Value = serde_json::from_str(text).unwrap();
        let made: Packed = Packed::read(&file["_qbsheet"]).unwrap();
        let teams = [game.teams[0].name.clone(), made.teams[1].clone()];
        let tournament = qb_link::join::hex(&[1; 32]);
        let packed = Packed { tournament, game: game.id, teams, log: log.into(), ..made }.sealed(Some(&key));
        file["_qbsheet"] = serde_json::to_value(&packed).unwrap();
        (file, packed)
    };
    let (long, sent) = ours(include_str!("files/long.qbj"), &room.games[0], "log-long");
    let (half, begun) = ours(include_str!("files/unfinished.qbj"), &room.games[1], "log-half");
    let counted = hub.import_one("long.qbj", &long);
    assert_eq!(counted.became, ImportedAs::Counted, "{}", counted.text);
    assert_eq!(hub.import_one("half.qbj", &half).became, ImportedAs::Unfinished);

    // Another device can carry on from the half that arrived.
    phone.say(&FromScorer::Copy { game: room.games[1].id });
    let FromDirector::Copy { entries, .. } = phone.hear_until(|m| matches!(m, FromDirector::Copy { .. })) else { unreachable!() };
    assert_eq!(entries, begun.entries);
    let players = hub.view("reports")["players"].clone();
    assert_eq!(players.as_array().unwrap().len(), 9, "four a side, and one who came late");
    hub.close();

    let store = Store::open(&path).unwrap();
    let kept: Vec<String> = store.entries("log-long").unwrap().into_iter().map(|e| e.body).collect();
    assert_eq!(kept, sent.entries);
    let last: serde_json::Value = serde_json::from_str(sent.entries.last().unwrap()).unwrap();
    let history = qb_engine::History::load(store.history().unwrap());
    let result = &history.state().results[&room.games[0].id];
    assert_eq!(result.qbj.as_ref(), Some(&last[0]["qbj"]));
    assert_eq!(serde_json::json!(result.points), last[0]["points"]);
}
