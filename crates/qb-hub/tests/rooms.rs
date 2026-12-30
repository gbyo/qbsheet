//! Devices talking to the tournament thread, without a network.

use std::path::{Path, PathBuf};

use qb_engine::Command;
use qb_hub::core::{Core, Msg, Reach};
use qb_link::join::Card;
use qb_link::proto::*;
use qb_link::routes::{Conn, Incoming};
use qb_store::Store;
use tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver, UnboundedSender};
use tokio::sync::oneshot;

struct Hub {
    core: UnboundedSender<Msg>,
    thread: Option<std::thread::JoinHandle<()>>,
}
impl Hub {
    fn open(path: &Path) -> Hub {
        Hub::with_backups(path, None)
    }
    fn with_backups(path: &Path, backups: Option<PathBuf>) -> Hub {
        let card = Card {
            identity: [1; 32],
            certificate: [2; 32],
            rtc_port: 1,
            wt_port: 2,
            name: [3; 16],
            room: 0,
            secret: [0; 16],
            addresses: vec![],
        };
        let reach = Reach { card, lan_port: 0, scorer_url: "http://x/".into() };
        let (core, inbox) = unbounded_channel();
        let owner = Core::new(Store::open(path).unwrap(), reach, backups).unwrap();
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
    set_up(Hub::open(path))
}
fn set_up(hub: Hub) -> Hub {
    hub.go(Command::AddTeams { text: "Greenwood\nRiverton\nEast\nWest".into(), force: false });
    hub.go(Command::SetRoomCount { count: 2 });
    hub.go(Command::ChoosePlan { shape: qb_engine::plan::Shape::RoundRobin { legs: 1, last_game: false }, force: false });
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
    phone.hear_until(|m| matches!(m, FromDirector::Room { room } if room.games[0].state == RoomGameState::Accepted));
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
    hub.go(Command::ChoosePlan { shape: qb_engine::plan::Shape::RoundRobin { legs: 2, last_game: false }, force: true });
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
    let changed = phone.hear_until(|m| matches!(m, FromDirector::Room { room } if room.rules.tossups == 24));
    let FromDirector::Room { room: now } = changed else { unreachable!() };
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
