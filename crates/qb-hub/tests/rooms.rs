//! Devices talking to the tournament thread, without a network.

use std::path::{Path, PathBuf};

use qb_engine::{Command, Refusal};
use qb_engine::history::MadeBy;
use qb_hub::core::{Core, Msg, Own, Reach, Sent};
use qb_hub::host::{Ask, Computer, Said};
use qb_hub::import::*;
use qb_hub::rooms::{Connect, Way};
use qb_hub::staff::StaffChange;
use qb_engine::desk::{DeskChange, Kind};
use qb_link::asking::{Device as Typed, FromAsker, Me, ToAsker};
use qb_link::join::Card;
use qb_link::proto::*;
use qb_link::result::{as_text, canonical, sha, Packed};
use qb_link::routes::mailbox::Slots;
use qb_link::routes::{Conn, Incoming};
use qb_link::seal::{Purpose, Seal};
use qb_link::staff::*;
use qb_store::Store;
use tokio::sync::mpsc::error::TryRecvError;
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
        Hub::start(path, None, with)
    }
    fn with_backups(path: &Path, backups: Option<PathBuf>) -> Hub {
        Hub::start(path, backups, |c| c)
    }
    fn start(path: &Path, backups: Option<PathBuf>, with: impl FnOnce(Core) -> Core) -> Hub {
        Hub::start_with_core(path, backups, |core, _| with(core))
    }
    fn start_with_core(path: &Path, backups: Option<PathBuf>, with: impl FnOnce(Core, UnboundedSender<Msg>) -> Core) -> Hub {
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
        let owner = with(Core::new(Store::open(path).unwrap(), reach, backups).unwrap(), core.clone());
        Hub { core, thread: Some(std::thread::spawn(move || owner.run(inbox).unwrap())) }
    }
    fn go(&self, command: Command) {
        self.send(command, Sent::default()).unwrap();
    }
    fn send(&self, command: Command, sent: Sent) -> Result<(), Refusal> {
        let (reply, answer) = oneshot::channel();
        let id = qb_link::join::hex(&qb_hub::random::<8>());
        self.core.send(Msg::Do { id, command, sent, reply }).ok().unwrap();
        answer.blocking_recv().unwrap()
    }
    /// Press one of the buttons under a game's question on the Run screen.
    fn answer(&self, game: u32, label: &str) {
        let games = self.view("run")["round"]["games"].clone();
        let ask = &games.as_array().unwrap().iter().find(|g| g["id"] == game).unwrap()["ask"];
        let choice = ask["choices"].as_array().unwrap().iter().find(|c| c["label"] == label);
        let command = choice.unwrap_or_else(|| panic!("no {label:?} in {ask}"))["command"].clone();
        self.go(serde_json::from_value(command).unwrap());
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
        self.frame(screen)["view"].clone()
    }
    fn frame(&self, screen: &str) -> serde_json::Value {
        self.frame_on(screen, None)
    }
    /// What that device shows, or this computer.
    fn frame_on(&self, screen: &str, device: Option<&str>) -> serde_json::Value {
        let (out, mut got) = unbounded_channel();
        let watch = serde_json::from_value(serde_json::json!({ "screen": screen, "round": null })).unwrap();
        self.core.send(Msg::Watch { watcher: 9, watch, device: device.map(Into::into), out }).ok().unwrap();
        serde_json::from_str(&got.blocking_recv().unwrap()).unwrap()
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

/// What Director says next, or `None` if it hung up. Fails instead of waiting for ever.
fn next(got: &mut UnboundedReceiver<(u64, Option<String>)>) -> Option<String> {
    let until = std::time::Instant::now() + std::time::Duration::from_secs(10);
    loop {
        match got.try_recv() {
            Ok((_, text)) => return text,
            Err(TryRecvError::Disconnected) => return None,
            Err(TryRecvError::Empty) => assert!(std::time::Instant::now() < until, "nothing more from Director"),
        }
        std::thread::sleep(std::time::Duration::from_millis(1));
    }
}

struct Phone {
    id: u64,
    device: String,
    core: UnboundedSender<Msg>,
    got: UnboundedReceiver<(u64, Option<String>)>,
    /// What the staff page shows.
    shows: Option<StaffState>,
}
impl Phone {
    fn new(hub: &Hub, id: u64) -> Phone {
        let (conn, got) = Conn::pair(id);
        hub.core.send(Msg::Link(Incoming::Open(conn))).ok().unwrap();
        Phone { id, device: format!("device-{id}"), core: hub.core.clone(), got, shows: None }
    }
    fn say(&self, m: &FromScorer) {
        self.core.send(Msg::Link(Incoming::Text(self.id, serde_json::to_string(m).unwrap()))).ok().unwrap();
    }
    fn hello(&self, (room, secret): (u32, String), key: Option<String>, logs: Vec<Head>) {
        self.say(&FromScorer::Hello { v: VERSION, oldest: Some(OLDEST), device: self.device.clone(), name: "Test".into(), room, secret: Some(secret), key, logs, who: None, term: None });
    }
    /// The next message, or `None` if Director hung up.
    fn hear(&mut self) -> Option<FromDirector> {
        let said = next(&mut self.got).map(|t| serde_json::from_str(&t).unwrap());
        if let Some(FromDirector::Staff { staff, .. }) = &said {
            self.shows = Some(staff.clone());
        }
        said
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
        body(Op::Final { points, tossups: Some(20), protest: false, protests: vec![], qbj: serde_json::json!({}) }),
    ]
}
fn day(path: &Path) -> Hub {
    set_up(Hub::open(path))
}
fn set_up(hub: Hub) -> Hub {
    hub.go(Command::AddTeams { text: "Greenwood\nRiverton\nEast\nWest".into(), division: None, force: false });
    hub.go(Command::SetRoomCount { count: 2 });
    hub.go(Command::ChoosePlan { division: None, shape: qb_engine::plan::Shape::RoundRobin { legs: 1, last_game: false }, force: false });
    hub.go(Command::StartRound { round: 1 });
    hub
}
fn push(phone: &mut Phone, id: &str, game: u32, bodies: &[String]) {
    phone.say(&FromScorer::Push { log: id.into(), game, entries: log(id, bodies) });
    let all = bodies.len() as u64;
    phone.hear_until(|m| matches!(m, FromDirector::Ack { log, seq, .. } if log == id && *seq == all));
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
    assert_eq!(three.hear(), Some(FromDirector::No { why: Refused::NotAllowed, v: None }));
    // A card for one room does not open another.
    let mut four = Phone::new(&hub, 4);
    four.hello((hub.secret(1).0, hub.secret(0).1), None, vec![]);
    assert_eq!(four.hear(), Some(FromDirector::No { why: Refused::NotAllowed, v: None }));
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
            Op::Final { points: [200, 100], tossups: Some(20), protest: false, protests: vec![], qbj: serde_json::json!({}) },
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
fn a_second_device_carries_on_from_what_was_scored_last() {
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
    // The first attempt went further, but the room began again and that one is the game.
    push(&mut first, "log-long", game, &long);
    push(&mut first, "log-short", game, &short);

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
    assert_eq!(copy, FromDirector::Copy { game, entries: short.to_vec() });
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
    assert_eq!((all.len(), all.iter().filter(|s| s.state.is_some()).count()), (6, 3), "the staff code and two rooms");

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

    // Links leave the mailbox on, for a room that can connect after all. This Wi-Fi only turns it off.
    let connect = |hub: &Hub, how| {
        let (reply, answer) = oneshot::channel();
        hub.core.send(Msg::Connect { how, reply }).ok().unwrap();
        answer.blocking_recv().unwrap().unwrap();
        hub.view("rooms")["connect"].as_str().unwrap().to_string()
    };
    assert_eq!(hub.view("rooms")["connect"], "automatic");
    assert_eq!(connect(&hub, Connect::Wifi), "wifi");
    assert!(slots.borrow().rooms.is_none());
    assert_eq!(connect(&hub, Connect::Links), "links");
    assert!(slots.borrow().rooms.is_some());
    assert_eq!(connect(&hub, Connect::Automatic), "automatic");
    assert!(slots.borrow().rooms.is_some());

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
    assert_eq!(other.became, ImportedAs::Review);
    assert!(other.ask.unwrap().question.starts_with("Two different scores arrived"));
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
    // The room's own key backwards: the right shape, and not the key.
    let guess: String = key.chars().rev().collect();
    let wrong_key = game_file("device-1", Some(&guess), "log-two-2", game, &bodies);
    for file in [&stranger, &wrong_key] {
        let got = hub.import_one("x.qbj", file);
        assert_eq!(got.became, ImportedAs::Review);
        assert!(got.ask.unwrap().question.contains("cannot tell which device"));
    }
    assert!(hub.first_points().is_null() || hub.view("run")["day"][0]["finals"] == 0, "nothing is counted yet");
    assert_eq!(hub.import_one("half.qbj", &game_file("somebody", None, "log-3-33", game, &bodies[..1])).became, ImportedAs::Unread);
    phone.say(&FromScorer::Copy { game: game.id });
    let copied = phone.hear_until(|m| matches!(m, FromDirector::Copy { .. }));
    assert_eq!(copied, FromDirector::Copy { game: game.id, entries: vec![] }, "nobody carries on from a stranger's file");

    hub.answer(game.id, "Don’t use it");
    let again = hub.import_one("x.qbj", &stranger);
    assert_eq!((again.became, again.text.as_str()), (ImportedAs::Had, "You already decided on this result."));

    let mut edited = game_file("device-1", Some(&key), "log-four", game, &finished([300, 100]));
    edited["objects"] = serde_json::json!([{ "type": "Match" }]);
    let got = hub.import_one("edited.qbj", &edited);
    assert_eq!(got.became, ImportedAs::Review);
    assert!(got.ask.unwrap().question.contains("edited after Scorer saved it"));
    hub.answer(game.id, "Use 300–100");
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
    hub.answer(game.id, "Use 105–205");
    let players = hub.view("reports")[0]["view"]["players"].clone();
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

/// One room's device reads another's result from its screen, and hands it over.
#[test]
fn a_result_handed_over_by_another_room_counts_once() {
    let dir = tempfile::tempdir().unwrap();
    let hub = day(&dir.path().join("Day.qbst"));
    let mut cut_off = Phone::new(&hub, 1);
    cut_off.hello(hub.secret(0), None, vec![]);
    let FromDirector::Welcome { key, room, .. } = cut_off.hear().unwrap() else { panic!() };
    let mut helper = Phone::new(&hub, 2);
    let game = &room.games[0];
    let all = finished([210, 100]);
    let text = |key: Option<&str>, log: &str, bodies: &[String]| {
        let file = game_file("device-1", key, log, game, bodies);
        as_text(&Packed { file: None, ..Packed::read(&file["_qbsheet"]).unwrap() }.sealed(key))
    };
    // Before it has joined, nothing it says counts.
    helper.say(&FromScorer::Hand { text: text(Some(&key), "log-one-1", &all) });
    helper.hello(hub.secret(1), None, vec![]);
    assert!(matches!(helper.hear(), Some(FromDirector::Welcome { .. })));
    assert!(hub.first_points().is_null());

    let mut hand = |text: String| {
        helper.say(&FromScorer::Hand { text });
        match helper.hear_until(|m| matches!(m, FromDirector::Handed { .. })) {
            FromDirector::Handed { title, text, kept, .. } => (title, text, kept),
            _ => unreachable!(),
        }
    };
    let said = |title: &str, text: &str, kept: bool| (title.to_string(), text.to_string(), kept);
    let one = text(Some(&key), "log-one-1", &all);
    assert_eq!(hand(one.clone()), said("Round 1, Room 1", "The director has this result.", true));
    assert_eq!(hub.first_points(), serde_json::json!([210, 100]));
    assert_eq!(hand(one.clone()), said("Round 1, Room 1", "The director already has this result.", true));
    // From a device that never joined, so the director is asked, and the score stays.
    let stranger = text(None, "log-two-2", &finished([5, 0]));
    assert_eq!(hand(stranger), said("Round 1, Room 1", "The director has this result and will check it.", true));
    assert_eq!(hub.first_points(), serde_json::json!([210, 100]));
    // Cut short, or not a result at all. A file from another app is not accepted this way.
    assert!(!hand(one[..one.len() - 40].to_string()).2);
    assert!(!hand(r#"{"match_teams":[]}"#.into()).2);

    // The device itself comes back, and learns that Director has it.
    cut_off.say(&FromScorer::Push { log: "log-one-1".into(), game: game.id, entries: log("log-one-1", &all) });
    cut_off.hear_until(|m| matches!(m, FromDirector::Ack { seq: 2, .. }));
    assert_eq!(hub.first_points(), serde_json::json!([210, 100]));
    hub.close();
}

impl Hub {
    fn link(&self, room: usize) -> (qb_link::room_link::RoomCopy, serde_json::Value) {
        let shown = self.view("rooms")["rooms"][room]["copy"].clone();
        let link = shown["link"].as_str().unwrap();
        (qb_link::room_link::decode(link.split("#r=").nth(1).unwrap()).unwrap(), shown)
    }
    fn copied(&self, room: u32, at: i64) {
        let (reply, answer) = oneshot::channel();
        self.core.send(Msg::GaveLinks { rooms: vec![(room, at)], reply }).ok().unwrap();
        answer.blocking_recv().unwrap().unwrap();
    }
    fn notices(&self) -> String {
        self.view("run")["notices"].to_string()
    }
}

#[test]
fn a_room_link_is_a_copy_and_director_says_when_it_is_old() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("Day.qbst");
    let hub = day(&path);
    let (first, shown) = hub.link(0);
    assert_eq!((first.version, shown["given"].clone()), (1, serde_json::Value::Null));
    let secret = hub.secret(0).1;
    let text = serde_json::to_string(&first).unwrap();
    assert!(!text.contains(&secret) && !text.contains(&secret[..12]), "a link lets nobody in");
    assert!(first.room.games.iter().all(|g| g.state == RoomGameState::Ready && !g.begun));

    // Nobody has it yet, so a change is not a new version. After it was copied, a change is.
    let player = |name: &str| {
        let team = &first.room.games[0].teams[0];
        Command::SetTeam { team: team.id, name: name.into(), players: vec![], tags: vec![], fixed: vec![] }
    };
    hub.go(player("Early"));
    let (early, _) = hub.link(0);
    assert_eq!(early.version, 1);
    hub.copied(early.room_id, early.at);
    assert!(!hub.notices().contains("new link"));
    hub.go(player("Late"));
    let (late, shown) = hub.link(0);
    assert_eq!((late.version, shown["given"].clone()), (2, serde_json::json!(1)));
    assert!(late.at >= early.at);
    assert!(hub.notices().contains("Room 1 needs a new link"), "{}", hub.notices());
    hub.close();

    // It is remembered, and goes away while a device in the room is connected, or once it is copied again.
    let hub = Hub::open(&path);
    assert!(hub.notices().contains("Room 1 needs a new link"));
    let mut phone = Phone::new(&hub, 1);
    phone.hello(hub.secret(0), None, vec![]);
    assert!(matches!(phone.hear(), Some(FromDirector::Welcome { .. })));
    assert!(!hub.notices().contains("new link"));
    hub.core.send(Msg::Link(Incoming::Closed(1))).ok().unwrap();
    assert!(hub.notices().contains("new link"));
    let (late, _) = hub.link(0);
    hub.copied(late.room_id, late.at);
    assert!(!hub.notices().contains("new link"));
}

/// Scored from a room link, imported, and then the same device joins after all.
#[test]
fn a_result_from_a_room_link_waits_and_joining_later_settles_it() {
    let dir = tempfile::tempdir().unwrap();
    let hub = day(&dir.path().join("Day.qbst"));
    let (link, _) = hub.link(0);
    let game = &link.room.games[0];
    let all = finished([210, 100]);
    let waiting = hub.import_one("form.csv", &game_file("device-1", None, "log-one-1", game, &all));
    assert_eq!(waiting.became, ImportedAs::Review);
    assert_eq!(hub.view("run")["day"][0]["finals"], 0, "it waits for the director");
    let mut phone = Phone::new(&hub, 1);
    phone.hello(hub.secret(0), None, vec![Head { log: "log-one-1".into(), seq: 2, hash: String::new() }]);
    assert!(matches!(phone.hear(), Some(FromDirector::Welcome { .. })));
    phone.say(&FromScorer::Push { log: "log-one-1".into(), game: game.id, entries: log("log-one-1", &all) });
    phone.hear_until(|m| matches!(m, FromDirector::Ack { seq: 2, .. }));
    assert_eq!(hub.first_points(), serde_json::json!([210, 100]));
    let ask = &hub.view("run")["round"]["games"][0]["ask"];
    assert!(ask.is_null(), "nothing is left to ask: {ask}");
    hub.close();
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
    let players = hub.view("reports")[0]["view"]["players"].clone();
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

/// A device that typed a code, up to the point where it shows a number.
struct Asker {
    id: u64,
    core: UnboundedSender<Msg>,
    got: UnboundedReceiver<(u64, Option<String>)>,
}
impl Asker {
    fn new(hub: &Hub, id: u64, code: &str) -> Asker {
        let (conn, got) = Conn::pair(id);
        hub.core.send(Msg::Link(Incoming::Asked(conn, code.into()))).ok().unwrap();
        Asker { id, core: hub.core.clone(), got }
    }
    fn say(&self, text: String) {
        self.core.send(Msg::Link(Incoming::Text(self.id, text))).ok().unwrap();
    }
    fn hear(&mut self) -> Option<serde_json::Value> {
        next(&mut self.got).map(|t| serde_json::from_str(&t).unwrap())
    }
    fn show(&mut self, code: &str) -> (Seal, String) {
        let device = Typed::new();
        self.say(device.ask());
        let key: ToAsker = serde_json::from_value(self.hear().unwrap()).unwrap();
        let (show, seal, number) = device.show(code, key);
        self.say(show);
        (seal, number)
    }
}
fn with_codes(path: &Path) -> (Hub, watch::Receiver<Slots>, String) {
    let (leave, slots) = watch::channel(Slots::default());
    let hub = Hub::open_with(path, |c| c.with_mailbox([leave, watch::channel(Slots::default()).0]).unwrap());
    hub.view("rooms");
    let codes = slots.borrow().codes.clone();
    hub.core.send(Msg::Link(Incoming::Codes { codes: codes.clone(), taken: vec![] })).ok().unwrap();
    // The staff code comes first.
    (hub, slots, codes[1].clone())
}

#[test]
fn a_typed_code_asks_the_director_and_then_works_like_the_card() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("Day.qbst");
    day(&path).close();
    let (hub, _slots, code) = with_codes(&path);
    assert_eq!(hub.view("rooms")["rooms"][0]["code"], code.as_str());
    // The room already has a device, so a scanned card would have to ask.
    let mut first = Phone::new(&hub, 1);
    first.hello(hub.secret(0), None, vec![]);
    first.hear_until(|m| matches!(m, FromDirector::Welcome { .. }));

    let mut asker = Asker::new(&hub, 50, &code);
    let (seal, number) = asker.show(&code);
    let asking = hub.view("run")["joining"].clone();
    assert_eq!((asking[0]["number"].as_str(), asking[0]["name"].as_str()), (Some(number.as_str()), Some("iPad (Safari)")));
    assert_eq!(asking[0]["room_name"], "Room 1");
    hub.let_in("typed-50");
    let card = asker.hear().unwrap()["card"].as_str().unwrap().to_string();
    let card = Card::decode(&seal.open(Purpose::Card, &card).unwrap()).unwrap();
    assert_eq!((card.room, qb_link::join::hex(&card.secret)), hub.secret(0));
    let me = serde_json::to_string(&Me { device: "device-2".into(), key: None }).unwrap();
    asker.say(serde_json::to_string(&FromAsker::Me { me: seal.close(Purpose::Me, &me) }).unwrap());
    assert_eq!(asker.hear().unwrap()["t"], "done");
    assert!(asker.hear().is_none(), "Director hangs up");

    let mut second = Phone::new(&hub, 2);
    second.hello(hub.secret(0), None, vec![]);
    second.hear_until(|m| matches!(m, FromDirector::Welcome { .. }));
    assert!(hub.view("run")["joining"].as_array().unwrap().is_empty());
    hub.close();
}

#[test]
fn a_device_already_in_the_tournament_can_type_its_way_to_another_room() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("Day.qbst");
    day(&path).close();
    let (hub, slots, _) = with_codes(&path);
    let code = slots.borrow().codes[2].clone();
    let key_of = |p: &mut Phone| match p.hear_until(|m| matches!(m, FromDirector::Welcome { .. })) {
        FromDirector::Welcome { key, .. } => key,
        _ => unreachable!(),
    };
    let (mut one, mut two) = (Phone::new(&hub, 1), Phone::new(&hub, 2));
    one.hello(hub.secret(0), None, vec![]);
    two.hello(hub.secret(1), None, vec![]);
    let key = key_of(&mut one);
    key_of(&mut two);
    let go = |id: u64, key: Option<String>| {
        let mut asker = Asker::new(&hub, id, &code);
        let (seal, _) = asker.show(&code);
        hub.view("run");
        hub.let_in(&format!("typed-{id}"));
        asker.hear();
        let me = serde_json::to_string(&Me { device: "device-1".into(), key }).unwrap();
        asker.say(serde_json::to_string(&FromAsker::Me { me: seal.close(Purpose::Me, &me) }).unwrap());
        assert_eq!(asker.hear().unwrap()["t"], "done");
    };
    // Saying it is device 1 is not enough to move device 1.
    go(60, Some("0".repeat(32)));
    let room_of = |hub: &Hub, room: usize| hub.view("rooms")["rooms"][room]["devices"].as_array().unwrap().len();
    assert_eq!((room_of(&hub, 0), room_of(&hub, 1)), (1, 1));
    go(61, Some(key.clone()));
    assert_eq!((room_of(&hub, 0), room_of(&hub, 1)), (0, 2));
    let mut again = Phone::new(&hub, 3);
    again.device = "device-1".into();
    again.hello(hub.secret(1), Some(key), vec![]);
    key_of(&mut again);
    hub.close();
}

#[test]
fn a_typed_code_opens_nothing_by_itself() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("Day.qbst");
    day(&path).close();
    let (hub, _slots, code) = with_codes(&path);
    let why = |a: &mut Asker| a.hear().map(|m| m["why"].as_str().unwrap_or("").to_string());
    let mut wrong = Asker::new(&hub, 40, "TTTTTT");
    assert_eq!(why(&mut wrong).as_deref(), Some("gone"));

    // Only three can wait for one room.
    let mut askers: Vec<Asker> = (50..54).map(|id| Asker::new(&hub, id, &code)).collect();
    assert_eq!(why(&mut askers[3]).as_deref(), Some("busy"));
    // It has not shown a number yet, so there is nothing to allow.
    let (reply, answer) = oneshot::channel();
    hub.core.send(Msg::Device { id: "typed-50".into(), allow: true, reply }).ok().unwrap();
    assert!(answer.blocking_recv().unwrap().is_err());
    assert!(hub.view("run")["joining"].as_array().unwrap().is_empty());

    askers[1].show(&code);
    hub.view("run");
    hub.device("typed-51", false);
    assert_eq!(why(&mut askers[1]).as_deref(), Some("declined"));
    assert!(askers[1].hear().is_none());
    // Anything out of order ends it.
    askers[2].say(r#"{"t":"me","me":"x"}"#.into());
    assert!(askers[2].hear().is_none());

    // Turning the mailbox off ends whatever is waiting, and hides the codes.
    let mut last = Asker::new(&hub, 70, &code);
    last.show(&code);
    let (reply, answer) = oneshot::channel();
    hub.core.send(Msg::UseMailbox { on: false, reply }).ok().unwrap();
    answer.blocking_recv().unwrap().unwrap();
    assert_eq!(why(&mut last).as_deref(), Some("gone"));
    assert!(hub.view("rooms")["rooms"][0]["code"].is_null());
    hub.close();
}

#[test]
fn a_room_keeps_its_code_unless_another_tournament_has_it() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("Day.qbst");
    day(&path).close();
    let (hub, _slots, code) = with_codes(&path);
    let shown = |hub: &Hub| hub.view("rooms")["rooms"][0]["code"].as_str().map(str::to_string);
    assert_eq!(shown(&hub).as_ref(), Some(&code));
    hub.close();

    let (hub, slots, same) = with_codes(&path);
    assert_eq!(same, code, "it is in the file");
    hub.core.send(Msg::Link(Incoming::Codes { codes: vec![code.clone()], taken: vec![code.clone()] })).ok().unwrap();
    assert_eq!(shown(&hub), None, "the new one is not shown until the mailbox has it");
    let new = slots.borrow().codes[1].clone();
    assert_ne!(new, code);
    hub.core.send(Msg::Link(Incoming::Codes { codes: vec![new.clone()], taken: vec![] })).ok().unwrap();
    assert_eq!(shown(&hub), Some(new));
    assert!(hub.view("run")["notices"][0].as_str().unwrap().contains("Print its desk card again"));
    hub.close();
}


fn enter(hub: &Hub, id: u64, room: usize) -> (Phone, RoomState) {
    let mut phone = Phone::new(hub, id);
    phone.hello(hub.secret(room), None, vec![]);
    let Some(FromDirector::Welcome { room, .. }) = phone.hear() else { panic!() };
    (phone, room)
}
fn begin(room: &RoomState) -> String {
    let teams = [0, 1].map(|i| room.games[0].teams[i].id);
    body(Op::Begin { teams, rules: room.rules.clone(), at: 1 })
}

#[test]
fn a_result_for_a_replaced_schedule_is_kept_until_the_director_decides() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("Day.qbst");
    let hub = day(&path);
    let (mut phone, room) = enter(&hub, 1, 0);
    let game = room.games[0].id;
    let mut played = vec![begin(&room)];
    push(&mut phone, "log-one-1", game, &played);
    hub.go(Command::ChoosePlan { division: None, shape: qb_engine::plan::Shape::RoundRobin { legs: 2, last_game: false }, force: true });
    played.extend(finished([310, 100]));
    push(&mut phone, "log-one-1", game, &played);
    let strays = hub.view("run")["strays"].clone();
    assert!(strays[0]["question"].as_str().unwrap().contains("310"), "{strays}");
    hub.close();

    let hub = Hub::open(&path);
    assert_eq!(hub.view("run")["strays"], strays, "it is still there after Director restarts");
    hub.go(serde_json::from_value(strays[0]["choices"][0]["command"].clone()).unwrap());
    let finals: u64 = hub.view("run")["day"].as_array().unwrap().iter().map(|d| d["finals"].as_u64().unwrap()).sum();
    assert_eq!(finals, 1);
    hub.close();
}

#[test]
fn a_game_keeps_the_rules_it_began_with() {
    let dir = tempfile::tempdir().unwrap();
    let hub = day(&dir.path().join("Day.qbst"));
    let (mut phone, room) = enter(&hub, 1, 0);
    push(&mut phone, "log-one-1", room.games[0].id, &[begin(&room)]);
    hub.go(Command::SetRules { rules: qb_engine::Rules { tossups: 24, ..Default::default() }, force: true });
    let changed = phone.hear_until(|m| matches!(m, FromDirector::Room { room, .. } if room.rules.tossups == 24));
    let FromDirector::Room { room: now, .. } = changed else { unreachable!() };
    assert_eq!(now.games[0].rules, Some(room.rules));
    assert_eq!(now.games[1].rules, None);
    hub.close();
}

#[test]
fn copies_do_not_wait_for_one_open_game_and_include_corrections() {
    let dir = tempfile::tempdir().unwrap();
    let copies = dir.path().join("Copies");
    let hub = set_up(Hub::with_backups(&dir.path().join("Day.qbst"), Some(copies.clone())));
    let (mut one, first) = enter(&hub, 1, 0);
    let (mut two, second) = enter(&hub, 2, 1);
    for g in &first.games {
        push(&mut one, &format!("log-one-{}", g.id), g.id, &finished([200, 100]));
    }
    // Round 1 stays open in the second room.
    for g in second.games.iter().skip(1) {
        push(&mut two, &format!("log-two-{}", g.id), g.id, &finished([200, 100]));
    }
    let mut corrected = finished([200, 100]);
    corrected.push(finished([90, 100]).remove(1));
    push(&mut one, &format!("log-one-{}", first.games[0].id), first.games[0].id, &corrected);
    hub.close();
    let have = |name: &str| copies.join(name).exists();
    assert_eq!([1, 2, 3].map(|r| have(&format!("After round {r}.qbst"))), [false, true, true]);
    let copy = Hub::open(&copies.join("Latest.qbst"));
    let run = copy.view("run");
    assert_eq!(run["round"]["games"][0]["points"], serde_json::json!([90, 100]));
    copy.close();
}

#[test]
fn an_abandoned_attempt_resent_late_does_not_come_back() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("Day.qbst");
    let hub = day(&path);
    let secret = hub.secret(0);
    let (mut phone, room) = enter(&hub, 1, 0);
    let game = room.games[0].id;
    let attempt = |at: u64, points: [i32; 2]| {
        let teams = [0, 1].map(|i| room.games[0].teams[i].id);
        vec![
            body(Op::Begin { teams, rules: room.rules.clone(), at }),
            body(Op::Summary { points, question: 3 }),
            body(Op::Summary { points, question: 4 }),
        ]
    };
    let (old, new) = (attempt(10, [30, 0]), attempt(20, [0, 45]));
    // The newer attempt arrives first, then the older one in two pieces.
    push(&mut phone, "log-newer", game, &new);
    push(&mut phone, "log-older", game, &old[..1]);
    push(&mut phone, "log-older", game, &old);
    let shown = |hub: &Hub| hub.view("run")["round"]["games"][0]["points"].clone();
    assert_eq!(shown(&hub), serde_json::json!([0, 45]));
    hub.close();

    let hub = Hub::open(&path);
    assert_eq!(shown(&hub), serde_json::json!([0, 45]), "and the same after a restart");
    let mut second = Phone::new(&hub, 2);
    second.hello(secret, None, vec![]);
    assert_eq!(second.hear().unwrap(), FromDirector::Wait);
    hub.let_in("device-2");
    second.hear_until(|m| matches!(m, FromDirector::Welcome { .. }));
    second.say(&FromScorer::Copy { game });
    let copy = second.hear_until(|m| matches!(m, FromDirector::Copy { .. }));
    assert_eq!(copy, FromDirector::Copy { game, entries: new.clone() });
    hub.close();
}

#[test]
fn a_device_that_joins_reaches_the_latest_copy() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("Day.qbst");
    let copies = dir.path().join("Copies");
    set_up(Hub::with_backups(&path, Some(copies.clone()))).close();
    // Nothing has changed since this one opened.
    let hub = Hub::with_backups(&path, Some(copies.clone()));
    let (_phone, _) = enter(&hub, 1, 0);
    hub.close();
    let copy = Hub::open(&copies.join("Latest.qbst"));
    assert_eq!(copy.view("rooms")["rooms"][0]["devices"][0]["id"], "device-1");
    copy.close();
}

#[test]
fn a_score_left_by_a_device_waiting_to_be_let_in_still_asks_the_director() {
    let dir = tempfile::tempdir().unwrap();
    let hub = day(&dir.path().join("Day.qbst"));
    let (mut first, room) = enter(&hub, 1, 0);
    assert!(!room.games.is_empty());
    // The mailbox replays what a second device left: hello, its scores, and gone.
    let mut spare = Phone::new(&hub, 2);
    spare.hello(hub.secret(0), None, vec![]);
    assert_eq!(spare.hear(), Some(FromDirector::Wait));
    let entries = log("log-spare-1", &finished([150, 90]));
    spare.say(&FromScorer::Push { log: "log-spare-1".into(), game: room.games[0].id, entries });
    hub.core.send(Msg::Link(Incoming::Closed(2))).ok().unwrap();
    while first.got.try_recv().is_ok() {}

    let joining = hub.view("run")["joining"].clone();
    assert_eq!(joining[0]["device"], "device-2", "it is switched off, and can still be let in: {joining}");
    hub.let_in("device-2");
    assert_eq!(hub.view("run")["joining"], serde_json::json!([]));
    hub.close();
}

#[test]
fn a_device_cannot_score_another_rooms_game_without_the_director() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("Day.qbst");
    let hub = day(&path);
    let (mut one, _) = enter(&hub, 1, 0);
    let (mut two, other) = enter(&hub, 2, 1);
    let game = other.games[0].id;
    let team = other.games[0].teams[0].id;
    let mut bodies = vec![begin(&other), body(Op::Roster { team, players: vec!["Mallory".into()] })];
    bodies.extend(finished([400, 0]));
    push(&mut one, "log-one-1", game, &bodies);
    let games = |hub: &Hub| hub.view("run")["round"]["games"].as_array().unwrap().clone();
    let asked = games(&hub).into_iter().find(|g| g["id"] == game).unwrap();
    assert!(asked["ask"]["question"].as_str().unwrap().contains("another room"), "{asked}");
    assert_eq!(hub.view("run")["day"][0]["finals"], 0);
    assert!(!hub.view("setup").to_string().contains("Mallory"));

    // It can neither read the other room's scoresheet nor stop that room from finishing.
    push(&mut two, "log-two-2", game, &[begin(&other)]);
    one.say(&FromScorer::Copy { game });
    let copy = one.hear_until(|m| matches!(m, FromDirector::Copy { .. }));
    assert_eq!(copy, FromDirector::Copy { game, entries: vec![] });
    let mut real = vec![begin(&other)];
    real.extend(finished([200, 90]));
    push(&mut two, "log-two-2", game, &real);
    let asked = games(&hub).into_iter().find(|g| g["id"] == game).unwrap();
    assert!(asked["ask"]["question"].as_str().unwrap().contains("another room"), "{asked}");
    hub.answer(game, "Keep 200–90");
    hub.close();
}

#[test]
fn a_game_that_moved_while_its_device_was_away_still_counts() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("Day.qbst");
    let hub = day(&path);
    let (_, mine) = enter(&hub, 1, 0);
    let game = mine.games[0].id;
    let elsewhere = hub.secret(1).0;
    hub.go(Command::MoveGame { game, room: elsewhere });
    hub.close();

    let hub = Hub::open(&path);
    let (mut phone, _) = enter(&hub, 1, 0);
    let mut bodies = vec![begin(&mine)];
    bodies.extend(finished([250, 120]));
    push(&mut phone, "log-one-1", game, &bodies);
    assert_eq!(hub.view("run")["day"][0]["finals"], 1);
    hub.close();
}

#[test]
fn a_forfeit_on_the_scoresheet_beats_the_score() {
    let dir = tempfile::tempdir().unwrap();
    let hub = day(&dir.path().join("Day.qbst"));
    let (mut phone, room) = enter(&hub, 1, 0);
    let game = room.games[0].id;
    let qbj = serde_json::json!({ "match_teams": [{ "forfeit_loss": true }, {}] });
    let last = Op::Final { points: [210, 40], tossups: Some(8), protest: false, protests: vec![], qbj };
    push(&mut phone, "log-one-1", game, &[begin(&room), body(last)]);
    let run = hub.view("run");
    let played = run["round"]["games"].as_array().unwrap().iter().find(|g| g["id"] == game).unwrap();
    assert_eq!((&played["forfeit"], &played["winner"]), (&true.into(), &1.into()), "{played}");
    assert_eq!(run["day"][0]["finals"], 1);
    hub.close();
}

/// These tests use several ports in a row, so only one of them looks for free ones at a time.
static PORTS: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

#[tokio::test]
async fn a_start_that_fails_lets_go_of_its_ports() {
    use qb_hub::session::{Options, Ports, Session};
    let _one = PORTS.lock().await;
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("Day.qbst");
    // A free port, held so that the start fails after other ports are open.
    let blocker = std::net::TcpListener::bind("0.0.0.0:0").unwrap();
    let ports = Ports::from(blocker.local_addr().unwrap().port());
    let options = Options { ports, scorer_url: "http://x/".into(), scorer_dir: None, ui_dir: None, mailbox_url: None, live_url: None, computer: None };
    assert!(Session::open(&path, &options).await.is_err());
    drop(blocker);
    tokio::time::sleep(std::time::Duration::from_millis(200)).await;
    let session = Session::open(&path, &options).await.map_err(|e| e.to_string()).expect("the other ports are free");
    session.close().await;
}

#[tokio::test]
async fn the_address_a_room_types_opens_the_join_page() {
    use qb_hub::session::{Options, Ports, Session};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let _one = PORTS.lock().await;
    let dir = tempfile::tempdir().unwrap();
    let scorer = dir.path().join("scorer");
    std::fs::create_dir_all(scorer.join("join")).unwrap();
    std::fs::write(scorer.join("join/index.html"), "join here").unwrap();
    // Another program can hold the port after a free one, so try a few.
    let mut open = None;
    for _ in 0..20 {
        let free = std::net::TcpListener::bind("0.0.0.0:0").unwrap().local_addr().unwrap().port();
        let ports = Ports::from(free);
        let lan = ports.lan;
        let options = Options { ports, scorer_url: "http://x/".into(), scorer_dir: Some(scorer.clone()), ui_dir: None, mailbox_url: None, live_url: None, computer: None };
        if let Ok(session) = Session::open(&dir.path().join("Day.qbst"), &options).await {
            open = Some((session, lan));
            break;
        }
    }
    let (session, lan) = open.expect("some ports are free");
    let ask = async |path: &str| {
        let mut stream = tokio::net::TcpStream::connect(("127.0.0.1", lan)).await.unwrap();
        stream.write_all(format!("GET {path} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n").as_bytes()).await.unwrap();
        let mut answer = String::new();
        stream.read_to_string(&mut answer).await.unwrap();
        answer
    };
    let moved = ask("/scorer/join").await;
    assert!(moved.to_lowercase().contains("location: /scorer/join/\r\n"), "{moved}");
    assert!(ask("/scorer/join/").await.ends_with("join here"));
    session.close().await;
}

#[test]
fn handing_over_does_not_let_a_device_score_another_rooms_game() {
    let dir = tempfile::tempdir().unwrap();
    let hub = day(&dir.path().join("Day.qbst"));
    let (_, other) = enter(&hub, 1, 0);
    let mut phone = Phone::new(&hub, 2);
    phone.hello(hub.secret(1), None, vec![]);
    let Some(FromDirector::Welcome { key, .. }) = phone.hear() else { panic!() };
    let file = game_file("device-2", Some(&key), "log-two-2", &other.games[0], &finished([400, 0]));
    let text = as_text(&Packed { file: None, ..Packed::read(&file["_qbsheet"]).unwrap() }.sealed(Some(&key)));
    phone.say(&FromScorer::Hand { text });
    phone.hear_until(|m| matches!(m, FromDirector::Handed { .. }));
    assert_eq!(hub.view("run")["day"][0]["finals"], 0);
    let games = hub.view("run")["round"]["games"].clone();
    let asked = games.as_array().unwrap().iter().find(|g| g["id"] == other.games[0].id).unwrap().clone();
    assert!(asked["ask"]["question"].as_str().unwrap().contains("another room"), "{asked}");
    hub.close();
}

#[test]
fn a_room_can_get_the_director_and_hears_that_they_are_coming() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("day.qbst");
    let hub = day(&path);
    let (mut phone, room) = enter(&hub, 1, 0);
    let call = |at| FromScorer::Call { reason: "Wrong packet".into(), packet: true, ruling: false, game: Some(room.games[0].id), at };
    let state = |m: &FromDirector| match m {
        FromDirector::Room { room, .. } => Some(room.call.clone()),
        _ => None,
    };
    phone.say(&call(5));
    phone.hear_until(|m| state(m).flatten().is_some_and(|c| c.at == 5 && !c.coming));
    // A device that lost its connection says it again, and that is the same call.
    phone.say(&call(5));
    let shown = hub.view("run")["calls"].clone();
    assert_eq!((shown.as_array().unwrap().len(), &shown[0]["packet"]), (1, &room.games[0].id.into()));

    let press = |hub: &Hub, coming| {
        let (reply, answer) = oneshot::channel();
        hub.core.send(Msg::AnswerCall { room: shown[0]["room"].as_u64().unwrap() as u32, coming, reply }).ok().unwrap();
        answer.blocking_recv().unwrap().unwrap();
    };
    press(&hub, true);
    phone.hear_until(|m| state(m).flatten().is_some_and(|c| c.coming));
    // Closing Director does not lose it.
    hub.close();
    let hub = Hub::open(&path);
    assert_eq!(hub.view("run")["calls"][0]["coming"], true);
    press(&hub, false);
    assert_eq!(hub.view("run")["calls"].as_array().unwrap().len(), 0);
    hub.close();
}

#[test]
fn a_room_hears_who_reads_there_and_never_a_phone_number() {
    use qb_engine::desk::{DeskChange, Kind};
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("day.qbst");
    let hub = day(&path);
    let desk = |hub: &Hub, change| hub.go(Command::Desk { change });
    let (mut phone, _) = enter(&hub, 1, 0);
    desk(&hub, DeskChange::AddStaff { text: "Ana Ruiz, 555-0101, moderator\nBo Chen, 555-0102, moderator".into() });
    desk(&hub, DeskChange::FillPosts { round: 1 });
    let heard = phone.hear_until(|m| matches!(m, FromDirector::Room { room, .. } if room.games[0].moderator.is_some()));
    let text = serde_json::to_string(&heard).unwrap();
    assert!(text.contains("Ana Ruiz") && !text.contains("555"), "{text}");

    desk(&hub, DeskChange::AddThings { kind: Kind::Buzzers, count: 3, name: String::new(), from: String::new() });
    desk(&hub, DeskChange::PlaceBuzzers);
    phone.say(&FromScorer::Call { reason: "Buzzers or device not working".into(), packet: false, ruling: false, game: None, at: 5 });
    phone.hear_until(|m| matches!(m, FromDirector::Room { room, .. } if room.call.is_some()));
    let send = hub.view("run")["calls"][0]["send"][0].clone();
    assert!(send["label"].as_str().unwrap().starts_with("Send Buzzers"), "{send}");
    hub.go(serde_json::from_value(send["command"].clone()).unwrap());
    let things = hub.view("desk")["things"].clone();
    // The set that went there, and the broken one, are still so after a restart.
    hub.close();
    let hub = Hub::open(&path);
    assert_eq!(hub.view("desk")["things"], things);
    assert_eq!(things.as_array().unwrap().iter().filter(|x| x["state"] == "broken").count(), 1);
    hub.close();
}

fn tell(hub: &Hub, text: &str, room: Option<u32>) -> Result<(), String> {
    let (reply, answer) = oneshot::channel();
    hub.core.send(Msg::Tell { text: text.into(), room, reply }).ok().unwrap();
    answer.blocking_recv().unwrap().map_err(|r| r.message)
}
fn told(m: &FromDirector) -> Option<Vec<RoomMessage>> {
    match m {
        FromDirector::Room { room, .. } | FromDirector::Welcome { room, .. } => Some(room.messages.clone()),
        _ => None,
    }
}

#[test]
fn rooms_hear_the_director_and_say_when_they_have_read_it() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("day.qbst");
    let hub = day(&path);
    let rooms: Vec<(u32, String)> = hub.view("rooms")["rooms"].as_array().unwrap().iter()
        .map(|r| (r["id"].as_u64().unwrap() as u32, r["name"].as_str().unwrap().to_string())).collect();
    let (mut one, _) = enter(&hub, 1, 0);
    let (mut two, _) = enter(&hub, 2, 1);
    assert!(tell(&hub, "  ", None).is_err());
    assert!(tell(&hub, "Hello", Some(9999)).is_err());
    tell(&hub, "Lunch is at 12:30.", None).unwrap();
    tell(&hub, "Bring back the packet.", Some(rooms[0].0)).unwrap();
    let first = one.hear_until(|m| told(m).is_some_and(|x| x.len() == 2));
    let read = told(&first).unwrap()[0].clone();
    assert_eq!((read.text.as_str(), read.seen), ("Lunch is at 12:30.", false));
    two.hear_until(|m| told(m).is_some_and(|x| x.len() == 1));

    one.say(&FromScorer::Seen { at: read.at });
    one.hear_until(|m| told(m).is_some_and(|x| x[0].seen && !x[1].seen));
    let shown = hub.view("run")["messages"].clone();
    // Newest first.
    assert_eq!((&shown[0]["to"], &shown[0]["seen"]), (&serde_json::json!(rooms[0].1), &serde_json::json!(0)));
    assert_eq!((&shown[1]["seen"], &shown[1]["waiting"]), (&serde_json::json!(1), &serde_json::json!([rooms[1].1])));
    let without: Vec<&str> = shown[1]["without"].as_array().unwrap().iter().map(|x| x.as_str().unwrap()).collect();
    assert_eq!(without, rooms[2..].iter().map(|r| r.1.as_str()).collect::<Vec<_>>());

    // Closing Director loses none of it, and one can be taken back.
    hub.close();
    let hub = Hub::open(&path);
    assert_eq!(hub.view("run")["messages"][1]["seen"], 1);
    let (reply, answer) = oneshot::channel();
    hub.core.send(Msg::TakeBack { at: read.at, reply }).ok().unwrap();
    answer.blocking_recv().unwrap().unwrap();
    assert_eq!(hub.view("run")["messages"].as_array().unwrap().len(), 1);
    // A copied link says nothing that will be old by the time it is opened.
    assert_eq!(room_link(&hub, 0).room.messages, []);
    hub.close();
}

fn room_link(hub: &Hub, room: usize) -> qb_link::room_link::RoomCopy {
    let link = hub.view("rooms")["rooms"][room]["copy"]["link"].as_str().unwrap().to_string();
    qb_link::room_link::decode(link.split("#r=").nth(1).unwrap()).unwrap()
}

#[test]
fn a_newer_scorer_that_still_fits_gets_in_and_one_that_does_not_is_explained() {
    let dir = tempfile::tempdir().unwrap();
    let hub = day(&dir.path().join("day.qbst"));
    let (room, secret) = hub.secret(0);
    let hello = |v, oldest, secret: &str| FromScorer::Hello {
        v, oldest, device: "device-from-later".into(), name: "iPad".into(), room, secret: Some(secret.into()), key: None, logs: vec![], who: None,
        term: None,
    };
    let no = Some(FromDirector::No { why: Refused::Version, v: Some(VERSION) });
    let notices = |hub: &Hub| hub.view("run")["notices"].to_string();

    // Anyone can say hello. Only a device with the room's card is worth the director's time.
    let mut stranger = Phone::new(&hub, 1);
    stranger.say(&hello(VERSION + 1, Some(VERSION + 1), "guess"));
    assert_eq!(stranger.hear(), no);
    assert_eq!(notices(&hub), "[]");

    let mut later = Phone::new(&hub, 2);
    later.say(&hello(VERSION + 1, Some(VERSION + 1), &secret));
    assert_eq!(later.hear(), no);
    assert!(notices(&hub).contains("this Director is out of date"), "{}", notices(&hub));

    let mut older = Phone::new(&hub, 3);
    older.say(&hello(OLDEST - 1, None, &secret));
    assert_eq!(older.hear(), no);
    assert!(notices(&hub).contains("Reload the page there"), "{}", notices(&hub));

    // One that is newer and says it can still work with this Director gets in, and that settles it.
    let mut fits = Phone::new(&hub, 4);
    fits.say(&hello(VERSION + 1, Some(VERSION), &secret));
    assert!(matches!(fits.hear(), Some(FromDirector::Welcome { .. })));
    // Something it says that this Director has never heard of is not the end of the connection.
    hub.core.send(Msg::Link(Incoming::Text(4, r#"{"t":"wave"}"#.into()))).ok().unwrap();
    fits.say(&FromScorer::Ping);
    fits.hear_until(|m| *m == FromDirector::Pong);
    assert_eq!(notices(&hub), "[]");
    hub.close();
}

#[test]
fn copies_also_go_to_a_second_place_and_catch_up_when_it_comes_back() {
    use qb_hub::elsewhere::{Copier, Place};
    let dir = tempfile::tempdir().unwrap();
    let (ours, stick) = (dir.path().join("copies"), dir.path().join("stick"));
    let there = stick.join("QBSheet backups/Day");
    let place = Place { path: stick.clone(), name: "KINGSTON".into() };
    let start = |place: Option<Place>| {
        Hub::start_with_core(&dir.path().join("Day.qbst"), Some(ours.clone()), |core, to| {
            core.with_second(Copier::start(move |c| drop(to.send(Msg::Copied(c)))).unwrap(), "Day".into(), place)
        })
    };
    // The stick is not in. Scoring goes on, and once a round has begun the director hears about it.
    let hub = set_up(start(Some(place)));
    let (mut phone, room) = enter(&hub, 1, 0);
    let second = |hub: &Hub| hub.frame("run")["second"].clone();
    let until = |hub: &Hub, done: &dyn Fn(&serde_json::Value) -> bool| {
        for _ in 0..200 {
            if done(&second(hub)) {
                return;
            }
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        panic!("never happened: {}", second(hub));
    };
    until(&hub, &|s| s["trouble"].as_str().is_some_and(|t| t.contains("KINGSTON is not connected")));
    assert_eq!(second(&hub)["at"], serde_json::Value::Null);
    assert!(hub.view("run")["notices"].to_string().contains("KINGSTON"));
    push(&mut phone, "log-one-1", room.games[0].id, &finished([200, 100]));
    // Closing Director sends the newest there if it can by then.
    std::fs::create_dir(&stick).unwrap();
    hub.close();
    let copy = Hub::open(&there.join("Latest.qbst"));
    assert_eq!(copy.view("run")["round"]["games"][0]["points"], serde_json::json!([200, 100]));
    copy.close();
    // Changing where they go starts one there at once, and stopping stops.
    let hub = start(None);
    assert!(second(&hub).is_null());
    let other = dir.path().join("other");
    std::fs::create_dir(&other).unwrap();
    let choose = |place| {
        let (reply, answer) = oneshot::channel();
        hub.core.send(Msg::Elsewhere { place, reply }).ok().unwrap();
        answer.blocking_recv().unwrap().unwrap();
    };
    choose(Some(Place { path: other.clone(), name: "OneDrive".into() }));
    until(&hub, &|s| s["at"].is_i64() && s["trouble"].is_null());
    assert!(other.join("QBSheet backups/Day/Latest.qbst").exists());
    choose(None);
    assert!(second(&hub).is_null());
    hub.close();
}

#[test]
fn what_a_protest_is_about_reaches_the_director() {
    let dir = tempfile::tempdir().unwrap();
    let hub = day(&dir.path().join("day.qbst"));
    let (mut phone, room) = enter(&hub, 1, 0);
    let game = &room.games[0];
    let about = RoomProtest { question: 7, team: Some(1), about: "Bonus answer".into(), text: "Said it\nin time.".into() };
    let qbj = serde_json::json!({});
    let last = Op::Final { points: [200, 190], tossups: Some(20), protest: true, protests: vec![about], qbj };
    push(&mut phone, "log-protest", game.id, &[begin(&room), body(last)]);
    let shown = hub.view("run")["round"]["games"][0]["ask"]["details"][0].as_str().unwrap().to_string();
    assert_eq!(shown, format!("{}, question 7, bonus answer: Said itin time.", game.teams[1].name));
    hub.answer(game.id, "Count it for now");
    phone.hear_until(|m| matches!(m, FromDirector::Room { room, .. } if room.games[0].state == RoomGameState::Accepted));
    assert_eq!(hub.view("run")["protests"].as_array().unwrap().len(), 1);
    hub.close();
}

// ---- The staff code. See docs/director-v2/SPEC.md, section 6.15.

impl Hub {
    fn staff_card(&self) -> (u32, String) {
        let link = self.view("desk")["sign_in"]["link"].as_str().unwrap().to_string();
        let card = Card::decode(link.split("#j=").nth(1).unwrap()).unwrap();
        (card.room, qb_link::join::hex(&card.secret))
    }
    fn staffing(&self, change: StaffChange) {
        let (reply, answer) = oneshot::channel();
        self.core.send(Msg::Staff { change, reply }).ok().unwrap();
        answer.blocking_recv().unwrap().unwrap();
    }
    fn desk(&self, change: DeskChange) {
        self.go(Command::Desk { change });
    }
    fn undo(&self) {
        let seq = self.frame("run")["undo"]["seq"].as_u64().unwrap();
        self.undo_that(seq, None).unwrap();
    }
    fn undo_that(&self, seq: u64, by: Option<MadeBy>) -> Result<(), Refusal> {
        let (reply, answer) = oneshot::channel();
        let id = qb_link::join::hex(&qb_hub::random::<8>());
        self.core.send(Msg::Undo { id, seq, by, reply }).ok().unwrap();
        answer.blocking_recv().unwrap()
    }
}
impl Phone {
    /// A phone that scanned the staff code, and what it shows first.
    fn staff(hub: &Hub, id: u64) -> (Phone, StaffState) {
        let mut p = Phone::new(hub, id);
        p.hello(hub.staff_card(), None, vec![]);
        p.hear_until(|m| matches!(m, FromDirector::Welcome { .. }));
        let first = p.staff_state(|_| true);
        (p, first)
    }
    fn staff_state(&mut self, f: impl Fn(&StaffState) -> bool) -> StaffState {
        while !self.shows.as_ref().is_some_and(&f) {
            self.hear().expect("still connected");
        }
        self.shows.clone().unwrap()
    }
    /// Why it could not be done, or `None`.
    fn act(&mut self, id: &str, act: StaffAct) -> Option<String> {
        self.act_at(id, qb_hub::now(), act)
    }
    /// The same for something done at this time, which may only arrive now.
    fn act_at(&mut self, id: &str, at: i64, act: StaffAct) -> Option<String> {
        let id = format!("staff-act-{id}");
        self.say(&FromScorer::Act { id: id.clone(), at, act });
        match self.hear_until(|m| matches!(m, FromDirector::Did { id: done, .. } if *done == id)) {
            FromDirector::Did { problem, .. } => problem,
            _ => unreachable!(),
        }
    }
}
fn person(s: &StaffState, name: &str) -> u32 {
    s.people.iter().find(|p| p.name == name).unwrap_or_else(|| panic!("no {name}")).id
}

#[test]
fn staff_scan_one_code_say_who_they_are_and_check_teams_in() {
    let dir = tempfile::tempdir().unwrap();
    let hub = day(&dir.path().join("Day.qbst"));
    hub.desk(DeskChange::AddStaff { text: "Jordan Hill\nSam Lee, 555-0100".into() });
    let (mut one, first) = Phone::staff(&hub, 1);
    let (mut two, _) = Phone::staff(&hub, 2);
    assert_eq!((first.me, first.lead, first.joining.len()), (None, false, 0));
    assert!(!serde_json::to_string(&first).unwrap().contains("555"), "no phone numbers unless the director shares them");

    assert_eq!(one.act("me", StaffAct::Me { person: person(&first, "Jordan Hill") }), None);
    let team = first.schools[0].teams[0].id;
    assert_eq!(one.act("team", StaffAct::Team { team, here: true }), None);
    let seen = two.staff_state(|s| s.schools[0].teams[0].here && s.people.iter().any(|p| p.here));
    assert_eq!(seen.me, None, "it is only about the first phone");

    // What the director did last is undone, not what staff did since.
    hub.desk(DeskChange::Arrived { teams: vec![first.schools[1].teams[0].id], here: true });
    assert_eq!(two.act("another", StaffAct::Team { team: first.schools[2].teams[0].id, here: true }), None);
    hub.undo();
    let now = two.staff_state(|s| !s.schools[1].teams[0].here);
    assert!(now.schools[0].teams[0].here && now.schools[2].teams[0].here);

    // Sending it again does not bring back what has changed since.
    hub.desk(DeskChange::Arrived { teams: vec![team], here: false });
    assert_eq!(one.act("team", StaffAct::Team { team, here: true }), None);
    let desk = hub.view("desk");
    assert_eq!(desk["schools"][0]["teams"][0]["here"], false);
    let devices = desk["sign_in"]["devices"].as_array().unwrap();
    assert_eq!((devices.len(), devices[0]["person"].is_null(), devices[1]["person"].is_null()), (2, false, true));
    hub.close();
}

#[test]
fn an_older_staff_change_that_arrives_late_does_nothing() {
    let dir = tempfile::tempdir().unwrap();
    let hub = day(&dir.path().join("Day.qbst"));
    let (mut one, first) = Phone::staff(&hub, 1);
    let (mut two, _) = Phone::staff(&hub, 2);
    let [a, b] = [first.schools[0].teams[0].id, first.schools[1].teams[0].id];
    let here = |school: usize| hub.view("desk")["schools"][school]["teams"][0]["here"].clone();
    let earlier = qb_hub::now();
    std::thread::sleep(std::time::Duration::from_millis(20));

    // The other phone said later that the team has not come, which is what Director had already.
    assert_eq!(two.act("later", StaffAct::Team { team: a, here: false }), None);
    assert_eq!(one.act_at("late", earlier, StaffAct::Team { team: a, here: true }), None);
    assert_eq!(here(0), false);

    // The same when it is the director who changed it since.
    hub.desk(DeskChange::Arrived { teams: vec![b], here: true });
    hub.desk(DeskChange::Arrived { teams: vec![b], here: false });
    assert_eq!(one.act_at("late-too", earlier, StaffAct::Team { team: b, here: true }), None);
    assert_eq!(here(1), false);

    // One phone's changes go in the order it made them, however quickly.
    let now = qb_hub::now();
    assert_eq!(one.act_at("on", now, StaffAct::Team { team: a, here: true }), None);
    assert_eq!(one.act_at("off", now + 1, StaffAct::Team { team: a, here: false }), None);
    assert_eq!(here(0), false);
    hub.close();
}

#[test]
fn staff_do_only_what_the_director_allows() {
    let dir = tempfile::tempdir().unwrap();
    let hub = day(&dir.path().join("Day.qbst"));
    let (mut p, first) = Phone::staff(&hub, 1);
    let game = hub.view("run")["round"]["games"][0]["id"].as_u64().unwrap() as u32;
    let school = first.schools[0].name.clone();
    assert!(first.paper.is_empty() && first.schools[0].contact.is_none() && first.schools[0].owes.is_none());
    assert!(p.act("score", StaffAct::Score { game, points: [200, 100] }).unwrap().contains("turned this off"));
    assert!(p.act("paid", StaffAct::Paid { school: school.clone(), owed: 0 }).unwrap().contains("turned this off"));
    assert!(p.act("join", StaffAct::Join { device: "device-9".into(), allow: true }).unwrap().contains("Only the director"));
    // A room's device is not staff, whatever it sends.
    let mut room = Phone::new(&hub, 5);
    room.hello(hub.secret(0), None, vec![]);
    room.hear_until(|m| matches!(m, FromDirector::Welcome { .. }));
    assert!(room.act("not-staff", StaffAct::Team { team: first.schools[0].teams[0].id, here: true }).is_some());

    let jobs = StaffJobs { check_in: false, scores: true, ..StaffJobs::default() };
    hub.staffing(StaffChange::Jobs { jobs });
    let off = p.staff_state(|s| !s.jobs.check_in);
    assert!(off.schools.is_empty());
    assert!(p.act("off", StaffAct::Team { team: 1, here: true }).unwrap().contains("turned this off"));
    // This room keeps score with QBSheet, so its score does not come from paper.
    assert!(p.act("score2", StaffAct::Score { game, points: [200, 100] }).is_some());
    let first_room = hub.secret(0).0;
    let (reply, answer) = oneshot::channel();
    hub.core.send(Msg::KeepScore { room: Some(first_room), way: Way::Paper, reply }).ok().unwrap();
    answer.blocking_recv().unwrap().unwrap();
    let paper = p.staff_state(|s| !s.paper.is_empty()).paper;
    assert_eq!(p.act("score3", StaffAct::Score { game: paper[0].id, points: [200, 100] }), None);
    assert!(p.act("score4", StaffAct::Score { game: paper[0].id, points: [10, 100] }).unwrap().contains("already has a score"));
    assert_eq!(hub.first_points(), serde_json::json!([200, 100]));
    hub.close();
}

#[test]
fn fees_are_marked_paid_only_at_the_amount_that_was_shown() {
    let dir = tempfile::tempdir().unwrap();
    let hub = day(&dir.path().join("Day.qbst"));
    let fees = serde_json::from_value(serde_json::json!({ "team": 8000 })).unwrap();
    hub.desk(DeskChange::Fees { fees });
    hub.staffing(StaffChange::Jobs { jobs: StaffJobs { fees: true, ..StaffJobs::default() } });
    let (mut p, first) = Phone::staff(&hub, 1);
    let (school, owed) = (first.schools[0].name.clone(), first.schools[0].owes.unwrap());
    assert!(owed > 0);
    assert!(p.act("wrong", StaffAct::Paid { school: school.clone(), owed: owed - 100 }).unwrap().contains("has changed"));
    assert_eq!(p.act("right", StaffAct::Paid { school: school.clone(), owed }), None);
    let after = p.staff_state(|s| s.schools[0].owes == Some(0));
    assert_eq!(after.schools[1].owes, Some(owed));
    hub.close();
}

#[test]
fn a_helper_answers_a_call_and_moves_buzzers() {
    let dir = tempfile::tempdir().unwrap();
    let hub = day(&dir.path().join("Day.qbst"));
    hub.desk(DeskChange::AddStaff { text: "Jordan Hill".into() });
    hub.desk(DeskChange::AddThings { kind: Kind::Buzzers, count: 1, name: "Buzzers".into(), from: "".into() });
    let mut room = Phone::new(&hub, 1);
    room.hello(hub.secret(0), None, vec![]);
    let FromDirector::Welcome { room: seen, .. } = room.hear_until(|m| matches!(m, FromDirector::Welcome { .. })) else { unreachable!() };
    assert!(seen.calls);
    room.say(&FromScorer::Call { reason: "Buzzers not working".into(), packet: false, ruling: false, game: None, at: 5 });
    let (mut helper, first) = Phone::staff(&hub, 2);
    helper.act("me", StaffAct::Me { person: person(&first, "Jordan Hill") });
    let call = first.calls[0].clone();
    assert_eq!(helper.act("coming", StaffAct::Call { room: call.room, at: call.at, coming: true }), None);
    let told = |m: &FromDirector| matches!(m, FromDirector::Room { room, .. } if room.call.as_ref().is_some_and(|c| c.coming));
    let FromDirector::Room { room: news, .. } = room.hear_until(told) else { unreachable!() };
    assert_eq!(news.call.unwrap().who.as_deref(), Some("Jordan Hill"));
    assert_eq!(hub.view("run")["calls"][0]["who"], "Jordan Hill");

    assert!(first.rooms[0].no_buzzers);
    assert_eq!(helper.act("move", StaffAct::Buzzers { thing: first.buzzers[0].id, room: Some(call.room) }), None);
    assert!(!helper.staff_state(|s| s.buzzers[0].room.is_some()).rooms[0].no_buzzers);
    assert_eq!(helper.act("done", StaffAct::Call { room: call.room, at: call.at, coming: false }), None);
    assert!(hub.view("run")["calls"].as_array().unwrap().is_empty());
    // Late news about that call does not bring it back.
    assert_eq!(helper.act("late", StaffAct::Call { room: call.room, at: call.at, coming: true }), None);
    assert!(hub.view("run")["calls"].as_array().unwrap().is_empty());
    hub.close();
}

#[test]
fn staff_go_into_a_free_room_and_come_back_and_a_taken_one_asks() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("Day.qbst");
    let hub = day(&path);
    let (mut p, first) = Phone::staff(&hub, 1);
    let card = |p: &mut Phone, room: u32| {
        p.say(&FromScorer::Go { room });
        let FromDirector::Card { card } = p.hear_until(|m| matches!(m, FromDirector::Card { .. })) else { unreachable!() };
        let card = Card::decode(&card).unwrap();
        (card.room, qb_link::join::hex(&card.secret))
    };
    let (free, taken) = (first.rooms[0].id, first.rooms[1].id);
    let mut other = Phone::new(&hub, 7);
    other.hello(hub.secret(1), None, vec![]);
    other.hear_until(|m| matches!(m, FromDirector::Welcome { .. }));

    let to = card(&mut p, free);
    assert_eq!(to.0, free);
    p.hello(to, None, vec![]);
    let FromDirector::Welcome { key, room, .. } = p.hear_until(|m| matches!(m, FromDirector::Welcome { .. })) else { unreachable!() };
    assert_eq!(room.room, "Room 1");
    assert_eq!(hub.view("desk")["sign_in"]["devices"][0]["room"], "Room 1");
    // Going straight from one room to another asks, because there is a device in it.
    let to = card(&mut p, taken);
    p.hello(to, Some(key.clone()), vec![]);
    p.hear_until(|m| matches!(m, FromDirector::Wait));
    hub.device("device-1", false);
    p.hear_until(|m| matches!(m, FromDirector::No { .. }));
    // It was only turned away from that room.
    p.hello(hub.staff_card(), Some(key.clone()), vec![]);
    p.hear_until(|m| matches!(m, FromDirector::Welcome { .. }));
    assert_eq!(p.staff_state(|_| true).rooms.iter().filter(|r| r.taken).count(), 1);
    hub.close();

    // And Director remembers, with the key it gave out.
    let hub = Hub::open(&path);
    let mut p = Phone::new(&hub, 1);
    p.hello(hub.staff_card(), Some(key), vec![]);
    p.hear_until(|m| matches!(m, FromDirector::Welcome { .. }));
    hub.close();
}

#[test]
fn a_new_staff_code_signs_staff_out_and_leaves_rooms_alone() {
    let dir = tempfile::tempdir().unwrap();
    let hub = day(&dir.path().join("Day.qbst"));
    let old = hub.staff_card();
    let (mut p, _) = Phone::staff(&hub, 1);
    let mut room = Phone::new(&hub, 2);
    room.hello(hub.secret(0), None, vec![]);
    room.hear_until(|m| matches!(m, FromDirector::Welcome { .. }));
    hub.staffing(StaffChange::NewCode);
    p.hear_until(|m| matches!(m, FromDirector::No { why: Refused::NotAllowed, .. }));
    assert_ne!(hub.staff_card(), old);
    let mut late = Phone::new(&hub, 3);
    late.hello(old, None, vec![]);
    late.hear_until(|m| matches!(m, FromDirector::No { .. }));
    assert!(hub.view("desk")["sign_in"]["devices"].as_array().unwrap().is_empty());
    assert_eq!(hub.view("rooms")["rooms"][0]["devices"].as_array().unwrap().len(), 1);
    room.say(&FromScorer::Ping);
    room.hear_until(|m| matches!(m, FromDirector::Pong));
    hub.close();
}

#[test]
fn a_typed_staff_code_and_a_name_ask_and_a_trusted_phone_can_answer() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("Day.qbst");
    let made = day(&path);
    made.desk(DeskChange::AddStaff { text: "Jordan Hill\nDana Cruz".into() });
    made.close();
    let (hub, slots, _) = with_codes(&path);
    let code = hub.view("desk")["sign_in"]["code"].as_str().unwrap().to_string();
    assert_eq!(slots.borrow().near.as_deref(), Some(code.as_str()));
    // Beside one for each room.
    assert_eq!(slots.borrow().codes.len(), 3);

    let (mut lead, first) = Phone::staff(&hub, 1);
    lead.act("me", StaffAct::Me { person: person(&first, "Dana Cruz") });
    hub.staffing(StaffChange::Lead { device: "device-1".into(), on: true });

    let mut asker = Asker::new(&hub, 50, &code);
    let device = Typed::new();
    asker.say(device.ask());
    let key: ToAsker = serde_json::from_value(asker.hear().unwrap()).unwrap();
    let (show, seal, number) = device.show_as(&code, key, " jordan  hill / iPad (Safari)");
    asker.say(show);
    let ask = lead.staff_state(|s| !s.joining.is_empty()).joining[0].clone();
    assert_eq!(ask.number.as_deref(), Some(number.as_str()));
    let shown = hub.view("run")["joining"][0].clone();
    assert_eq!((shown["who"].as_str(), shown["name"].as_str(), shown["room_name"].as_str()), (Some("jordan  hill"), Some("iPad (Safari)"), Some("")));
    assert!(shown["known"].is_string());

    assert_eq!(lead.act("allow", StaffAct::Join { device: ask.device, allow: true }), None);
    let card = asker.hear().unwrap()["card"].as_str().unwrap().to_string();
    let card = Card::decode(&seal.open(Purpose::Card, &card).unwrap()).unwrap();
    assert_eq!(card.room, STAFF);
    let me = serde_json::to_string(&Me { device: "device-2".into(), key: None }).unwrap();
    asker.say(serde_json::to_string(&FromAsker::Me { me: seal.close(Purpose::Me, &me) }).unwrap());
    assert_eq!(asker.hear().unwrap()["t"], "done");
    let (_two, state) = Phone::staff(&hub, 2);
    assert_eq!(state.me, Some(person(&state, "Jordan Hill")), "the name they typed was on the list");
    assert!(state.people.iter().find(|p| p.name == "Jordan Hill").unwrap().here);

    hub.staffing(StaffChange::Jobs { jobs: StaffJobs { near: false, ..StaffJobs::default() } });
    hub.view("desk");
    assert_eq!(slots.borrow().near, None);
    hub.close();
}

#[test]
fn someone_not_on_the_list_is_added_and_given_no_room() {
    let dir = tempfile::tempdir().unwrap();
    let hub = day(&dir.path().join("Day.qbst"));
    let (mut p, _) = Phone::staff(&hub, 1);
    assert_eq!(p.act("new", StaffAct::New { name: "Alex, 555-0111".into() }), None);
    let staff = hub.view("desk")["staff"].clone();
    assert_eq!((staff[0]["name"].as_str(), staff[0]["phone"].as_str(), staff[0]["can"].as_str()), (Some("Alex 555-0111"), Some(""), Some("other")));
    assert_eq!(staff[0]["state"], "here");
    // A name that is already there keeps what the list says about it.
    hub.desk(DeskChange::AddStaff { text: "Jordan Hill".into() });
    let (mut r, _) = Phone::staff(&hub, 3);
    assert_eq!(r.act("new3", StaffAct::New { name: "jordan hill".into() }), None);
    assert_eq!(hub.view("desk")["staff"].as_array().unwrap().iter().find(|p| p["name"] == "Jordan Hill").unwrap()["can"], "both");
    // Someone else with the same name is the same person, not a second entry.
    let (mut q, _) = Phone::staff(&hub, 2);
    assert_eq!(q.act("new2", StaffAct::New { name: "alex  555-0111 ".into() }), None);
    assert_eq!(hub.view("desk")["staff"].as_array().unwrap().len(), 2);
    hub.close();
}

#[test]
fn an_act_that_was_answered_never_runs_later() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("Day.qbst");
    let hub = day(&path);
    let (mut one, first) = Phone::staff(&hub, 1);
    let (mut two, _) = Phone::staff(&hub, 2);
    let team = first.schools[0].teams[0].id;
    assert_eq!(one.act("first", StaffAct::Team { team, here: true }), None);
    // Already ticked, so this one changes nothing.
    assert_eq!(two.act("second", StaffAct::Team { team, here: true }), None);
    let school = first.schools[0].name.clone();
    let paid = StaffAct::Paid { school, owed: 0 };
    let refused = two.act("third", paid.clone()).expect("fees are off");
    hub.desk(DeskChange::Arrived { teams: vec![team], here: false });
    hub.staffing(StaffChange::Jobs { jobs: StaffJobs { fees: true, ..StaffJobs::default() } });
    hub.close();

    // The answers were lost, and it asks again after Director has been closed.
    let hub = Hub::open(&path);
    let (mut two, _) = Phone::staff(&hub, 2);
    assert_eq!(two.act("second", StaffAct::Team { team, here: true }), None);
    assert_eq!(two.act("third", paid), Some(refused));
    assert_eq!(hub.view("desk")["schools"][0]["teams"][0]["here"], false);
    hub.close();
}

#[test]
fn a_new_staff_code_is_in_the_mailbox_at_once() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("Day.qbst");
    day(&path).close();
    let (hub, mut slots, _) = with_codes(&path);
    let old = hub.staff_card().1;
    left(&mut slots, &old, |l| l.staff.is_some());
    hub.staffing(StaffChange::NewCode);
    let new = hub.staff_card().1;
    assert_ne!(new, old);
    left(&mut slots, &new, |l| l.staff.is_some());
    hub.close();
}

fn laptop(path: &Path, id: &str) -> Hub {
    let computer = Computer { id: id.into(), name: format!("{id}'s laptop") };
    Hub::open_with(path, move |core| core.with_computer(computer))
}
fn hello_having_heard(phone: &Phone, secret: (u32, String), key: Option<String>, term: u64) {
    let (room, secret) = secret;
    phone.say(&FromScorer::Hello { v: VERSION, oldest: Some(OLDEST), device: phone.device.clone(), name: "Test".into(), room, secret: Some(secret), key, logs: vec![], who: None, term: Some(term) });
}
fn moved() -> Option<FromDirector> {
    Some(FromDirector::No { why: Refused::Moved, v: None })
}

#[test]
fn another_computer_opens_it_without_taking_it_over() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("Day.qbst");
    let hub = set_up(laptop(&path, "a"));
    let secret = hub.secret(0);
    let mut phone = Phone::new(&hub, 1);
    phone.hello(secret.clone(), None, vec![]);
    let Some(FromDirector::Welcome { key, term: Some(first), .. }) = phone.hear() else { panic!() };
    hub.close();

    let hub = laptop(&path, "b");
    let host = hub.frame("run")["host"].clone();
    assert_eq!((&host["here"], &host["last"]), (&false.into(), &"a's laptop".into()));
    let mut phone = Phone::new(&hub, 1);
    phone.hello(secret.clone(), Some(key.clone()), vec![]);
    assert_eq!(phone.hear(), moved());
    let (reply, answer) = oneshot::channel();
    hub.core.send(Msg::Do { id: "rename".into(), command: Command::Rename { name: "Other".into() }, sent: Sent::default(), reply }).ok().unwrap();
    assert!(answer.blocking_recv().unwrap().is_err(), "nothing is changed on a computer that is not running it");

    let (reply, answer) = oneshot::channel();
    hub.core.send(Msg::RunHere { after: 0, reply }).ok().unwrap();
    answer.blocking_recv().unwrap().unwrap();
    phone.hello(secret, Some(key), vec![]);
    let Some(FromDirector::Welcome { term: Some(second), .. }) = phone.hear() else { panic!() };
    assert!(second > first);
    hub.close();
}

#[test]
fn a_computer_stands_down_when_a_device_has_heard_from_a_newer_one() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("Day.qbst");
    let hub = set_up(laptop(&path, "a"));
    let secret = hub.secret(0);
    let mut phone = Phone::new(&hub, 1);
    phone.hello(secret.clone(), None, vec![]);
    let Some(FromDirector::Welcome { key, term: Some(term), .. }) = phone.hear() else { panic!() };

    // Somebody with only the desk card is not believed.
    let mut stranger = Phone::new(&hub, 2);
    hello_having_heard(&stranger, secret.clone(), None, term + 1);
    assert_eq!(stranger.hear(), moved());
    assert_eq!(hub.frame("run")["host"]["here"], true);

    hello_having_heard(&phone, secret.clone(), Some(key), term + 1);
    phone.hear_until(|m| Some(m) == moved().as_ref());
    assert_eq!(hub.frame("run")["host"]["here"], false);
    hub.close();

    // It remembers, so opening it again does not start a second one.
    let hub = laptop(&path, "a");
    assert_eq!(hub.frame("run")["host"]["here"], false);
    hub.close();
}

#[test]
fn the_director_can_hand_it_over() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("Day.qbst");
    let hub = set_up(laptop(&path, "a"));
    let (conn, mut got) = Conn::pair(50);
    hub.core.send(Msg::Link(Incoming::Heir(conn))).ok().unwrap();
    let ask = serde_json::to_string(&Ask { name: "Spare".into(), changed: 0 }).unwrap();
    hub.core.send(Msg::Link(Incoming::Text(50, ask))).ok().unwrap();
    let asking = hub.frame("run")["host"]["asking"].clone();
    assert_eq!(asking["name"], "Spare");
    assert!(asking["behind"].as_u64().unwrap() > 0, "{asking}");

    let (reply, answer) = oneshot::channel();
    hub.core.send(Msg::AnswerHeir { yes: true, reply }).ok().unwrap();
    answer.blocking_recv().unwrap().unwrap();
    let said: Said = serde_json::from_str(&next(&mut got).unwrap()).unwrap();
    assert!(said.yes && said.term > 0);
    assert_eq!(hub.frame("run")["host"]["here"], false);
    hub.close();
}

// ---- Two people directing. See docs/director-v2/SPEC.md, section 6.17.

fn sam() -> MadeBy {
    MadeBy { device: "sams-phone".into(), name: "Sam".into() }
}

#[test]
fn a_command_from_an_old_screen_is_refused_and_says_what_changed() {
    let dir = tempfile::tempdir().unwrap();
    let hub = day(&dir.path().join("Day.qbst"));
    let (mut phone, room) = enter(&hub, 1, 0);
    let game = room.games[0].id;
    let seen = || hub.frame("run")["seq"].as_u64().unwrap();
    let score = |points| Command::EnterResult { game, points, outcome: qb_engine::Outcome::Played, sheet: None, settles: false, force: true };
    let from = |by: Option<MadeBy>, seen| Sent { by, seen: Some(seen) };
    let library = Command::RenameRoom { room: hub.secret(1).0, name: "Library".into() };

    // Something else that Sam did: the laptop's screen is too old, and Sam's own is not.
    let before = seen();
    hub.send(library.clone(), from(Some(sam()), before)).unwrap();
    let no = hub.send(Command::Rename { name: "Fall".into() }, from(None, before)).unwrap_err();
    assert!(no.message.contains("Sam did this") && no.message.contains("Rename room"), "{}", no.message);
    assert_eq!((no.can_force, no.newer), (false, Some(seen())));
    hub.send(Command::Rename { name: "Spring".into() }, from(Some(sam()), before)).unwrap();
    // Told what changed, they can do it anyway.
    hub.send(Command::Rename { name: "Fall".into() }, from(None, seen())).unwrap();

    // A final from a room matters to its own game, and not to the others.
    let before = seen();
    let last = Op::Final { points: [200, 190], tossups: Some(20), protest: false, protests: vec![], qbj: serde_json::json!({}) };
    push(&mut phone, "log-seen", game, &[begin(&room), body(last)]);
    assert!(seen() > before);
    let no = hub.send(score([300, 0]), from(None, before)).unwrap_err();
    assert!(no.message.contains("Final from the room"), "{}", no.message);
    hub.send(Command::Rename { name: "Winter".into() }, from(None, before)).unwrap();
    hub.send(score([300, 0]), from(None, seen())).unwrap();
    hub.close();
}

#[test]
fn undo_says_whose_change_it_is_and_takes_back_only_that_one() {
    let dir = tempfile::tempdir().unwrap();
    let hub = day(&dir.path().join("Day.qbst"));
    let undo = |device: Option<&str>| hub.frame_on("run", device)["undo"].clone();
    hub.send(Command::Rename { name: "Fall".into() }, Sent::default()).unwrap();
    let mine = undo(None);
    assert_eq!((&mine["mine"], &mine["by"]), (&true.into(), &serde_json::Value::Null));
    assert_eq!(undo(Some("sams-phone"))["mine"], false);

    let library = Command::RenameRoom { room: hub.secret(1).0, name: "Library".into() };
    hub.send(library, Sent { by: Some(sam()), seen: None }).unwrap();
    let sams = undo(None);
    assert_eq!((&sams["mine"], &sams["by"]), (&false.into(), &"Sam".into()));
    assert_eq!(undo(Some("sams-phone"))["mine"], true);

    // The button said the first one, and another change came in as it was pressed.
    let no = hub.undo_that(mine["seq"].as_u64().unwrap(), None).unwrap_err();
    assert!(no.message.contains("Rename room"), "{}", no.message);
    assert_eq!(undo(None), sams);
    hub.undo_that(sams["seq"].as_u64().unwrap(), None).unwrap();
    assert_eq!(undo(None), mine);
    hub.close();
}

#[test]
fn only_the_director_or_the_room_ends_a_call_about_a_ruling() {
    let dir = tempfile::tempdir().unwrap();
    let hub = day(&dir.path().join("Day.qbst"));
    let (phone, _) = enter(&hub, 1, 0);
    phone.say(&FromScorer::Call { reason: "Protest or rules question".into(), packet: false, ruling: true, game: None, at: 5 });
    let (mut helper, first) = Phone::staff(&hub, 2);
    let call = first.calls[0].clone();
    assert!(call.ruling);
    assert_eq!(helper.act("going", StaffAct::Call { room: call.room, at: call.at, coming: true }), None);
    assert!(helper.act("ended", StaffAct::Call { room: call.room, at: call.at, coming: false }).is_some());
    assert_eq!(hub.view("run")["calls"].as_array().unwrap().len(), 1);
    phone.say(&FromScorer::CallOff);
    assert!(hub.view("run")["calls"].as_array().unwrap().is_empty());
    hub.close();
}

// ---- Directing from another device. See docs/director-v2/SPEC.md, section 6.18.

impl Hub {
    /// Give somebody full access, and read what their code says.
    fn let_direct(&self, name: &str) -> (u32, String) {
        self.staffing(StaffChange::Direct { name: name.into() });
        let all = self.view("desk")["sign_in"]["directors"].clone();
        let link = all.as_array().unwrap().iter().find_map(|d| d["link"].as_str()).unwrap().to_string();
        let card = Card::decode(link.split("#d=").nth(1).unwrap()).unwrap();
        (card.room, qb_link::join::hex(&card.secret))
    }
}
impl Phone {
    fn directs(hub: &Hub, id: u64, code: &(u32, String)) -> Phone {
        let p = Phone::new(hub, id);
        p.hello(code.clone(), Some(p.own_key()), vec![]);
        p
    }
    /// It makes this up itself.
    fn own_key(&self) -> String {
        format!("{:032}", self.id)
    }
    fn ask(&mut self, id: &str, route: &str, body: serde_json::Value) -> Result<serde_json::Value, serde_json::Value> {
        let id = format!("directing-{id}");
        self.say(&FromScorer::Ask { id: id.clone(), route: route.into(), body });
        match self.hear_until(|m| matches!(m, FromDirector::Answer { id: a, .. } if *a == id)) {
            FromDirector::Answer { ok: true, body, .. } => Ok(body),
            FromDirector::Answer { body, .. } => Err(body),
            _ => unreachable!(),
        }
    }
    fn was_done(&mut self, id: &str) -> bool {
        let id = format!("directing-{id}");
        self.say(&FromScorer::WasDone { id: id.clone() });
        matches!(self.hear_until(|m| matches!(m, FromDirector::Done { id: a, .. } if *a == id)), FromDirector::Done { done: true, .. })
    }
}
fn refused() -> Option<FromDirector> {
    Some(FromDirector::No { why: Refused::NotAllowed, v: None })
}
fn rename(name: &str, seen: Option<u64>) -> serde_json::Value {
    serde_json::json!({ "id": "", "command": Command::Rename { name: name.into() }, "seen": seen })
}

#[test]
fn a_code_lets_one_device_direct_until_the_director_ends_it() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("Day.qbst");
    let hub = day(&path);
    let code = hub.let_direct("Sam");
    let mut sam = Phone::directs(&hub, 1, &code);
    assert!(matches!(sam.hear(), Some(FromDirector::Directing { name, .. }) if name == "Sam"));
    let listed = hub.view("desk")["sign_in"]["directors"][0].clone();
    assert_eq!((&listed["connected"], &listed["link"], &listed["device"]), (&true.into(), &serde_json::Value::Null, &"Test".into()));

    // The same code does nothing for anybody else, and neither does the device's name without its key.
    let mut other = Phone::directs(&hub, 2, &code);
    assert_eq!(other.hear(), refused());
    let mut copy = Phone::new(&hub, 3);
    copy.device = sam.device.clone();
    copy.hello(code.clone(), Some("0".repeat(32)), vec![]);
    assert_eq!(copy.hear(), refused());
    assert!(other.ask("other", "/commands", rename("Taken", None)).is_err());

    sam.ask("rename", "/commands", rename("Fall Classic", None)).unwrap();
    let frame = hub.frame("run");
    assert_eq!((&frame["view"]["name"], &frame["undo"]["by"]), (&"Fall Classic".into(), &"Sam".into()));

    // It is in the file, so it still works after Director was closed.
    hub.close();
    let hub = Hub::open(&path);
    let mut sam = Phone::directs(&hub, 1, &code);
    assert!(matches!(sam.hear(), Some(FromDirector::Directing { .. })));
    hub.staffing(StaffChange::EndDirect { place: code.0 });
    assert_eq!(sam.hear(), refused());
    assert!(sam.ask("late", "/commands", rename("Taken", None)).is_err());
    let mut again = Phone::directs(&hub, 1, &code);
    assert_eq!(again.hear(), refused());
    assert_eq!(hub.view("run")["name"], "Fall Classic");
    hub.close();
}

#[test]
fn staff_cannot_direct_and_a_new_code_ends_it_for_everybody() {
    let dir = tempfile::tempdir().unwrap();
    let hub = day(&dir.path().join("Day.qbst"));
    let (mut helper, _) = Phone::staff(&hub, 1);
    let no = helper.ask("helper", "/commands", rename("Taken", None)).unwrap_err();
    assert!(no["message"].as_str().unwrap().contains("not allowed"), "{no}");
    helper.say(&FromScorer::Look { view: 0, what: Some(serde_json::json!({ "screen": "run", "round": null })) });

    let code = hub.let_direct("Sam");
    let mut sam = Phone::directs(&hub, 2, &code);
    sam.hear();
    // Letting others in, files and handing over stay with the computer.
    for route in ["/staff", "/host/answer", "/host/run", "/copy", "/mailbox", "/import", "/close"] {
        assert!(sam.ask(&format!("no{}", route.replace('/', "-")), route, serde_json::json!({})).is_err(), "{route}");
    }
    hub.staffing(StaffChange::NewCode);
    assert_eq!(sam.hear(), refused());
    assert!(hub.view("desk")["sign_in"]["directors"].as_array().unwrap().is_empty());
    hub.close();
}

#[test]
fn somebody_directing_from_an_old_screen_is_refused_and_a_repeat_happens_once() {
    let dir = tempfile::tempdir().unwrap();
    let hub = day(&dir.path().join("Day.qbst"));
    let code = hub.let_direct("Sam");
    let mut sam = Phone::directs(&hub, 1, &code);
    sam.hear();
    sam.say(&FromScorer::Look { view: 3, what: Some(serde_json::json!({ "screen": "run", "round": null })) });
    sam.hear_until(|m| matches!(m, FromDirector::Shown { view: 3, .. }));

    let seen = hub.frame("run")["seq"].as_u64();
    hub.go(Command::Rename { name: "Changed at the laptop".into() });
    let no = sam.ask("old", "/commands", rename("Old", seen)).unwrap_err();
    assert_eq!(no["newer"], hub.frame("run")["seq"]);
    assert!(!sam.was_done("old"));
    sam.ask("again", "/commands", rename("New", no["newer"].as_u64())).unwrap();

    // It never heard the answer, and comes back.
    let tell = serde_json::json!({ "text": "Lunch is at noon.", "room": null });
    sam.ask("lunch", "/messages", tell.clone()).unwrap();
    let mut sam = Phone::directs(&hub, 1, &code);
    sam.hear();
    assert!(sam.was_done("lunch") && sam.was_done("again"));
    assert!(!sam.was_done("never sent"));

    // Asking for what is already so changes nothing, and is still remembered.
    let started = serde_json::json!({ "id": "", "command": Command::StartRound { round: 1 } });
    sam.ask("same", "/commands", started).unwrap();
    assert!(sam.was_done("same"));
    sam.ask("lunch", "/messages", tell).unwrap();
    assert_eq!(hub.view("run")["messages"].as_array().unwrap().len(), 1);
    hub.close();
}

#[test]
fn directing_carries_on_with_the_computer_that_takes_over() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("Day.qbst");
    let hub = laptop(&path, "a");
    let code = hub.let_direct("Sam");
    let mut sam = Phone::directs(&hub, 1, &code);
    let Some(FromDirector::Directing { term: Some(first), .. }) = sam.hear() else { panic!() };
    hub.close();

    // It cannot take the tournament over, only wait for somebody there to.
    let hub = laptop(&path, "b");
    let mut sam = Phone::directs(&hub, 1, &code);
    assert_eq!(sam.hear(), moved());
    assert!(sam.ask("run", "/host/run", serde_json::json!({})).is_err());
    let (reply, answer) = oneshot::channel();
    hub.core.send(Msg::RunHere { after: 0, reply }).ok().unwrap();
    answer.blocking_recv().unwrap().unwrap();
    let mut sam = Phone::directs(&hub, 1, &code);
    let Some(FromDirector::Directing { term: Some(second), .. }) = sam.hear() else { panic!() };
    assert!(second > first);
    hub.close();
}

#[test]
fn setup_can_be_changed_from_a_phone_but_not_who_directs() {
    let dir = tempfile::tempdir().unwrap();
    let hub = day(&dir.path().join("Day.qbst"));
    let code = hub.let_direct("Sam");
    let mut sam = Phone::directs(&hub, 1, &code);
    sam.hear();
    sam.ask("ways", "/ways", serde_json::json!({ "room": null, "way": "paper" })).unwrap();
    assert_eq!(hub.view("rooms")["way"], "paper");
    let mut jobs = hub.view("desk")["sign_in"]["jobs"].clone();
    jobs["scores"] = (!jobs["scores"].as_bool().unwrap()).into();
    sam.ask("jobs", "/staff", serde_json::json!({ "set": "jobs", "jobs": jobs })).unwrap();
    assert_eq!(hub.view("desk")["sign_in"]["jobs"], jobs);
    let send = serde_json::json!({ "form": null, "email": { "to": "not an address", "always": true }, "folder": null, "note": null });
    assert!(sam.ask("send", "/send-to", send).is_err());

    let direct = serde_json::json!({ "set": "direct", "name": "Pat" });
    let end = serde_json::json!({ "set": "end-direct", "place": code.0 });
    for (i, change) in [direct, end, serde_json::json!({ "set": "new-code" })].into_iter().enumerate() {
        assert!(sam.ask(&format!("staff {i}"), "/staff", change).is_err());
    }
    assert_eq!(hub.view("desk")["sign_in"]["directors"].as_array().unwrap().len(), 1);
    hub.close();
}
