//! Director's side of the internet mailbox, against a stand-in for the service.

use std::sync::atomic::AtomicU64;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use futures_util::{SinkExt, StreamExt};
use qb_link::routes::mailbox::{Mailbox, MailboxStatus, Place, Slot, Slots};
use qb_link::routes::Incoming;
use qb_link::seal::{Purpose, Seal};
use serde_json::{json, Value};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver};
use tokio::sync::watch;
use tokio::time::timeout;
use tokio_tungstenite::tungstenite::protocol::{frame::coding::CloseCode, CloseFrame};
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::WebSocketStream;

const SOON: Duration = Duration::from_secs(5);

struct Service(TcpListener);
struct Line(WebSocketStream<TcpStream>);

impl Service {
    async fn accept(&self) -> Line {
        let (stream, _) = timeout(SOON, self.0.accept()).await.expect("Director connects").unwrap();
        Line(tokio_tungstenite::accept_async(stream).await.unwrap())
    }
    /// Whether Director stays away for longer than its first retry takes.
    async fn left_alone(&self) -> bool {
        timeout(Duration::from_millis(1500), self.0.accept()).await.is_err()
    }
}
impl Line {
    async fn say(&mut self, v: Value) {
        self.0.send(Message::text(v.to_string())).await.unwrap();
    }
    async fn hear(&mut self) -> Value {
        loop {
            let m = timeout(SOON, self.0.next()).await.expect("Director speaks").unwrap().unwrap();
            match m.to_text() {
                Ok("ping") => {}
                Ok(text) => return serde_json::from_str(text).unwrap(),
                Err(_) => panic!("{m:?}"),
            }
        }
    }
}

struct Director {
    place: Place,
    slots: watch::Sender<Slots>,
    events: UnboundedReceiver<Incoming>,
    status: Arc<Mutex<Vec<MailboxStatus>>>,
}
impl Director {
    async fn next(&mut self) -> Incoming {
        timeout(SOON, self.events.recv()).await.expect("something happens").unwrap()
    }
    fn set(&self, states: Option<&[(u8, &str)]>, turn: u32) {
        let slot = |(secret, state): &(u8, &str)| Slot { seal: Seal::new(&[*secret; 16]), state: Some(Arc::from(*state)) };
        let place = self.place.clone();
        self.slots.send_replace(Slots { rooms: states.map(|s| s.iter().map(slot).collect()), place, turn, codes: vec![], near: None, decided: 0, term: 0, standby: false });
    }
    fn latest(&self) -> MailboxStatus {
        *self.status.lock().unwrap().last().unwrap()
    }
}

async fn service() -> (Service, Place) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("ws://{}", listener.local_addr().unwrap());
    (Service(listener), Place { url, secret: None })
}
async fn start() -> (Service, Director) {
    let (service, place) = service().await;
    let (slots, places) = watch::channel(Slots::default());
    let (events_in, events) = unbounded_channel();
    let status = Arc::new(Mutex::new(vec![]));
    let mailbox = Mailbox { token: "ab".repeat(32), ids: Arc::new(AtomicU64::new(1)), events: events_in, slots: places, takeover: Seal::new(&[9; 16]) };
    let log = status.clone();
    tokio::spawn(mailbox.serve(move |s| log.lock().unwrap().push(s)));
    (service, Director { place, slots, events, status })
}
fn opened(seal: &Seal, place: &Value) -> String {
    seal.open(Purpose::State, place["state"].as_str().unwrap()).unwrap()
}

#[tokio::test]
async fn leaves_state_and_talks_to_rooms() {
    let (service, mut director) = start().await;
    director.set(Some(&[(1, "one"), (2, "two")]), 0);
    let mut line = service.accept().await;
    let (one, two) = (Seal::new(&[1; 16]), Seal::new(&[2; 16]));
    let all = line.hear().await;
    assert_eq!((all["all"].as_bool(), all["rooms"].as_array().unwrap().len()), (Some(true), 2));
    assert_eq!(opened(&one, &all["rooms"][0]), "one");

    // Only the room that changed is sent again.
    director.set(Some(&[(1, "one"), (2, "moved")]), 0);
    let changed = line.hear().await;
    assert_eq!((changed["all"].as_bool(), changed["rooms"].as_array().unwrap().len()), (Some(false), 1));
    assert_eq!(opened(&two, &changed["rooms"][0]), "moved");

    line.say(json!({ "t": "open", "c": "x", "slot": two.slot })).await;
    let Incoming::Open(conn) = director.next().await else { panic!() };
    line.say(json!({ "t": "m", "c": "x", "d": two.close(Purpose::ToDirector, "hello") })).await;
    assert!(matches!(director.next().await, Incoming::Text(id, text) if id == conn.id && text == "hello"));
    conn.send("welcome".into());
    let m = line.hear().await;
    assert_eq!(two.open(Purpose::ToRoom, m["d"].as_str().unwrap()).as_deref(), Some("welcome"));

    // Sealed with another room's card, so it is hung up on.
    line.say(json!({ "t": "m", "c": "x", "d": one.close(Purpose::ToDirector, "let me in") })).await;
    assert_eq!(line.hear().await, json!({ "t": "x", "c": "x" }));

    drop(line);
    assert!(matches!(director.next().await, Incoming::Closed(id) if id == conn.id));
    service.accept().await;
}

#[tokio::test]
async fn takes_a_parcel_only_once_director_has_dealt_with_it() {
    let (service, mut director) = start().await;
    director.set(Some(&[(1, "one")]), 0);
    let mut line = service.accept().await;
    line.hear().await;
    let one = Seal::new(&[1; 16]);
    line.say(json!({ "t": "kept", "id": 7, "slot": one.slot, "d": one.close(Purpose::Parcel, r#"["hello","push"]"#) })).await;
    let Incoming::Open(conn) = director.next().await else { panic!() };
    for expected in ["hello", "push"] {
        assert!(matches!(director.next().await, Incoming::Text(_, text) if text == expected));
    }
    assert!(matches!(director.next().await, Incoming::Closed(id) if id == conn.id));
    let early = timeout(Duration::from_millis(200), line.hear()).await;
    assert!(early.is_err(), "Director has not finished with it: {early:?}");
    drop(conn);
    assert_eq!(line.hear().await, json!({ "t": "took", "id": 7 }));
}

#[tokio::test]
async fn erases_the_mailbox_when_turned_off() {
    let (service, director) = start().await;
    director.set(Some(&[(1, "one")]), 0);
    let mut line = service.accept().await;
    line.hear().await;
    director.set(None, 1);
    assert_eq!(line.hear().await, json!({ "t": "forget" }));
    // The connection breaks before the mailbox confirms it, so Director asks again.
    drop(line);
    let mut line = service.accept().await;
    assert_eq!(line.hear().await, json!({ "t": "forget" }));
    line.say(json!({ "t": "forgotten" })).await;
    assert!(service.left_alone().await);
    assert_eq!(director.latest(), MailboxStatus::Off);

    // On and off again, confirmed the first time.
    director.set(Some(&[(1, "one")]), 2);
    let mut line = service.accept().await;
    line.hear().await;
    director.set(None, 3);
    assert_eq!(line.hear().await, json!({ "t": "forget" }));
    line.say(json!({ "t": "forgotten" })).await;
    assert!(service.left_alone().await);
}

#[tokio::test]
async fn does_not_fight_another_computer_until_asked() {
    let (service, director) = start().await;
    director.set(Some(&[(1, "one")]), 0);
    let mut line = service.accept().await;
    line.hear().await;
    line.0.close(Some(CloseFrame { code: CloseCode::from(4001), reason: "".into() })).await.unwrap();
    assert!(service.left_alone().await);
    assert_eq!(director.latest(), MailboxStatus::Elsewhere);
    director.set(Some(&[(1, "one")]), 1);
    service.accept().await;
}

#[tokio::test]
async fn moves_to_another_copy_and_empties_the_first() {
    let (first, mut director) = start().await;
    director.set(Some(&[(1, "one")]), 0);
    let mut line = first.accept().await;
    line.hear().await;
    let one = Seal::new(&[1; 16]);
    line.say(json!({ "t": "open", "c": "x", "slot": one.slot })).await;
    let Incoming::Open(conn) = director.next().await else { panic!() };

    let (second, place) = service().await;
    director.place = place;
    conn.send("look over there".into());
    director.set(Some(&[(1, "one")]), 1);
    let m = line.hear().await;
    assert_eq!(one.open(Purpose::ToRoom, m["d"].as_str().unwrap()).as_deref(), Some("look over there"));
    assert_eq!(line.hear().await, json!({ "t": "forget" }));
    // The first copy dies without confirming. That must not hold up the second.
    drop(line);
    drop(first);
    let mut line = second.accept().await;
    assert_eq!(opened(&one, &line.hear().await["rooms"][0]), "one");
    assert_eq!(director.latest(), MailboxStatus::On);
}

#[tokio::test]
async fn passes_on_somebody_who_typed_a_code() {
    let (service, mut director) = start().await;
    director.set(Some(&[(1, "one")]), 0);
    let mut line = service.accept().await;
    line.hear().await;
    director.slots.send_modify(|s| s.codes = vec!["K7M4PX".into()]);
    let mut said = line.hear().await;
    if said["t"] == "rooms" {
        said = line.hear().await;
    }
    assert_eq!(said, json!({ "t": "codes", "codes": ["K7M4PX"] }));
    line.say(json!({ "t": "codes", "codes": ["K7M4PX"], "taken": [] })).await;
    assert!(matches!(director.next().await, Incoming::Codes { codes, taken } if codes == ["K7M4PX"] && taken.is_empty()));

    line.say(json!({ "t": "ask", "c": "y", "code": "K7M4PX" })).await;
    let Incoming::Asked(conn, code) = director.next().await else { panic!() };
    assert_eq!(code, "K7M4PX");
    // Not sealed, because it has no key yet.
    line.say(json!({ "t": "m", "c": "y", "d": "hello" })).await;
    assert!(matches!(director.next().await, Incoming::Text(id, text) if id == conn.id && text == "hello"));
    conn.send("key".into());
    assert_eq!(line.hear().await, json!({ "t": "m", "c": "y", "d": "key" }));
    conn.close();
    assert_eq!(line.hear().await, json!({ "t": "x", "c": "y" }));
    assert!(matches!(director.next().await, Incoming::Closed(id) if id == conn.id));
}

#[tokio::test]
async fn stands_down_when_another_computer_takes_over() {
    let (service, mut director) = start().await;
    director.set(Some(&[(1, "one")]), 0);
    let mut line = service.accept().await;
    line.hear().await;
    line.0.close(Some(CloseFrame { code: CloseCode::from(4012), reason: "77".into() })).await.unwrap();
    assert!(matches!(director.next().await, Incoming::Moved { term: 77 }));
    // What is in the mailbox belongs to the other computer now, so nothing is erased.
    director.slots.send_modify(|s| s.standby = true);
    assert!(service.left_alone().await);
    assert_eq!(director.latest(), MailboxStatus::Off);
}
