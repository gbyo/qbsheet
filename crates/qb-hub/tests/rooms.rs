//! Devices talking to the tournament thread, without a network.

use std::path::Path;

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
        let owner = Core::new(Store::open(path).unwrap(), reach, None).unwrap();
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
