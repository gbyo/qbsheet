//! The internet mailbox: a service both sides connect out to, for networks that keep devices apart.
//!
//! To the rest of Director a device that comes this way is a connection like any other. This also leaves
//! each room's state in the mailbox, and takes what devices left there while Director was away.
//! The frames must match apps/mailbox/src/messages.ts.

use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use futures_util::stream::{SplitSink, SplitStream};
use futures_util::{SinkExt, StreamExt};
use serde::{Deserialize, Serialize};
use tokio::net::TcpStream;
use tokio::sync::mpsc::{unbounded_channel, UnboundedSender};
use tokio::sync::watch;
use tokio::task::{AbortHandle, JoinSet};
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::{Connector, MaybeTlsStream, WebSocketStream};

use super::{Conn, Incoming, MAX_MESSAGE};
use crate::join::hex;
use crate::seal::{mailbox_id, Purpose, Seal};

pub const URL: &str = "wss://mailbox.qbsheet.com";

const PING: Duration = Duration::from_secs(10);
const QUIET: Duration = Duration::from_secs(25);
const WAITS: [u64; 5] = [1, 2, 5, 10, 15];
/// The mailbox's close code for a newer Director with the same tournament.
const REPLACED: u16 = 4001;
/// Its close code when another computer has taken the tournament over. The reason is that computer's number.
const MOVED: u16 = 4012;
/// Its close code to somebody asking for a tournament that nobody is directing.
const DIRECTOR_AWAY: u16 = 4010;
/// How long the director of the other computer has to answer.
const ANSWER_WITHIN: Duration = Duration::from_secs(120);
/// An idle device checks in only once a minute here, because the service may count every message. It says at
/// once when one hangs up, so this is only for a connection that died without a word.
const DEVICE_QUIET: i64 = 150_000;

/// A copy of the service.
#[derive(Debug, Clone, Default, PartialEq, Eq, Hash)]
pub struct Place {
    /// Starting with `wss://`.
    pub url: String,
    /// What a copy the director deployed asks for.
    pub secret: Option<String>,
}

/// One room card's place in the mailbox, and what to leave there.
#[derive(Clone)]
pub struct Slot {
    pub seal: Seal,
    /// `None` leaves nothing.
    pub state: Option<Arc<str>>,
}

#[derive(Clone, Default)]
pub struct Slots {
    /// Every place, or `None` while the mailbox is turned off.
    pub rooms: Option<Vec<Slot>>,
    /// Every room's typed code. Only the copy that QBSheet hosts is told.
    pub codes: Vec<String>,
    /// The one that people on Director's own network can use without typing it.
    pub near: Option<String>,
    /// Which copy of the service to use.
    pub place: Place,
    /// Goes up when the director turns the mailbox on or off, chooses another copy, or asks for it back from another computer.
    pub turn: u32,
    /// Goes up when the director lets a device in or removes one, so what could not be saved is tried again.
    pub decided: u32,
    /// This computer's number. The mailbox turns away one that is lower than another's.
    pub term: u64,
    /// Another computer runs the tournament, so stay away from the mailbox and leave what is in it.
    pub standby: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
#[serde(rename_all = "kebab-case")]
pub enum MailboxStatus {
    Off,
    Connecting,
    On,
    /// No internet, or the service is down. It keeps trying.
    Unreachable,
    /// This tournament is open in another Director, which has the mailbox now.
    Elsewhere,
}

#[derive(Serialize)]
#[serde(tag = "t", rename_all = "kebab-case")]
enum Say<'a> {
    Rooms { all: bool, rooms: Vec<Spot<'a>> },
    M { c: &'a str, d: String },
    X { c: &'a str },
    Took { id: u64 },
    Codes {
        codes: &'a [String],
        #[serde(skip_serializing_if = "Option::is_none")]
        near: Option<&'a str>,
    },
    Forget,
}
#[derive(Serialize)]
struct Spot<'a> {
    slot: &'a str,
    state: Option<String>,
}

#[derive(Deserialize)]
#[serde(tag = "t", rename_all = "kebab-case")]
enum Hear {
    Open { c: String, slot: String },
    Ask { c: String, code: String },
    Codes { codes: Vec<String>, taken: Vec<String> },
    M { c: String, d: String },
    X { c: String },
    Kept { id: u64, slot: String, d: String },
    Forgotten,
    Heir { c: String },
    #[serde(other)]
    Unknown,
}

type Line = WebSocketStream<MaybeTlsStream<TcpStream>>;

enum End {
    Lost,
    Replaced,
    /// Another computer has taken the tournament over, with this number if it said.
    Moved(Option<u64>),
    /// This computer let go of the tournament.
    Stood,
    /// It was turned off, and the mailbox says it is empty.
    Erased,
    /// Director is closing this tournament.
    Over,
}

pub struct Mailbox {
    pub token: String,
    pub ids: Arc<AtomicU64>,
    pub events: UnboundedSender<Incoming>,
    pub slots: watch::Receiver<Slots>,
    /// What another computer's request to take over is sealed with.
    pub takeover: Seal,
}

impl Mailbox {
    /// Stay connected for as long as the mailbox is on. Returns when `slots` or `events` goes away.
    pub async fn serve(mut self, status: impl Fn(MailboxStatus)) {
        // Where something of ours may be. Once it is not used any more, it has to be erased.
        let mut used: Option<Place> = None;
        // Dropping this stops them all.
        let mut erasing = JoinSet::new();
        let mut erasers: HashMap<Place, AbortHandle> = HashMap::new();
        let mut failures = 0;
        loop {
            if self.events.is_closed() || self.slots.has_changed().is_err() {
                return;
            }
            let (on, place, turn, term, standby) = {
                let s = self.slots.borrow();
                (s.rooms.is_some(), s.place.clone(), s.turn, s.term, s.standby)
            };
            // Whatever is in the mailbox now belongs to the computer that runs the tournament.
            if standby {
                status(MailboxStatus::Off);
                failures = 0;
                if self.slots.changed().await.is_err() {
                    return;
                }
                continue;
            }
            if let Some(old) = used.take_if(|u| !on || *u != place) {
                // On its own, so that a copy that is down cannot hold up the one that is wanted now.
                let task = erasing.spawn(erase(old.clone(), self.token.clone(), term));
                erasers.insert(old, task);
                failures = 0;
            }
            if !on {
                status(MailboxStatus::Off);
                failures = 0;
                if self.slots.changed().await.is_err() {
                    return;
                }
                continue;
            }
            if let Some(task) = erasers.remove(&place) {
                task.abort();
            }
            if failures == 0 {
                status(MailboxStatus::Connecting);
            }
            if let Some(line) = dial(&place, &self.token, term).await {
                used = Some(place.clone());
                failures = 0;
                match self.talk(line, &place, &status).await {
                    End::Over => return,
                    End::Replaced => {
                        status(MailboxStatus::Elsewhere);
                        used = None;
                        // Taking it back would start a fight. Wait until the director asks.
                        if self.slots.wait_for(|s| s.turn != turn).await.is_err() {
                            return;
                        }
                    }
                    End::Moved(newer) => {
                        status(MailboxStatus::Elsewhere);
                        used = None;
                        let _ = self.events.send(Incoming::Moved { term: newer.unwrap_or(term + 1) });
                        if self.slots.wait_for(|s| s.standby || s.turn != turn).await.is_err() {
                            return;
                        }
                        continue;
                    }
                    End::Stood => {
                        used = None;
                        continue;
                    }
                    End::Erased => used = None,
                    End::Lost => {}
                }
            }
            if self.slots.borrow().turn != turn {
                failures = 0;
                continue;
            }
            status(MailboxStatus::Unreachable);
            let wait = Duration::from_secs(WAITS[failures.min(WAITS.len() - 1)]);
            failures += 1;
            let _ = tokio::time::timeout(wait, self.slots.wait_for(|s| s.turn != turn)).await;
        }
    }

    async fn talk(&mut self, line: Line, place: &Place, status: &impl Fn(MailboxStatus)) -> End {
        let (mut out, mut heard) = line.split();
        // Rooms by the mailbox's name for them, and by Director's number. Somebody who typed a code has no seal.
        let mut open: HashMap<String, (u64, Option<Seal>)> = HashMap::new();
        let mut names: HashMap<u64, String> = HashMap::new();
        let (orders_in, mut orders) = unbounded_channel::<(u64, Option<String>)>();
        // What became of each parcel, and the ones Director has not been able to save yet.
        let (done, mut finished) = unbounded_channel::<(Parcel, bool)>();
        let mut unsaved: HashMap<(String, String), Parcel> = HashMap::new();
        let mut decided = self.slots.borrow().decided;

        let mut left = self.slots.borrow_and_update().rooms.clone().unwrap_or_default();
        let mut codes = self.slots.borrow().codes.clone();
        let mut near = self.slots.borrow().near.clone();
        let mut waiting = vec![rooms(&left, None)];
        if !codes.is_empty() {
            waiting.push(json(&Say::Codes { codes: &codes, near: near.as_deref() }));
        }
        let mut last = Instant::now();
        let mut ping = tokio::time::interval(PING);
        status(MailboxStatus::On);

        let end = 'line: loop {
            for text in waiting.drain(..) {
                let sent = tokio::time::timeout(QUIET, out.send(Message::text(text))).await;
                if !matches!(sent, Ok(Ok(()))) {
                    break 'line End::Lost;
                }
            }
            tokio::select! {
                got = heard.next() => {
                    last = Instant::now();
                    let text = match got {
                        Some(Ok(Message::Text(text))) => text,
                        Some(Ok(Message::Close(Some(why)))) if u16::from(why.code) == REPLACED => break End::Replaced,
                        Some(Ok(Message::Close(Some(why)))) if u16::from(why.code) == MOVED => {
                            break End::Moved(why.reason.parse().ok());
                        }
                        Some(Ok(Message::Close(_)) | Err(_)) | None => break End::Lost,
                        Some(Ok(_)) => continue,
                    };
                    let Ok(said) = serde_json::from_str::<Hear>(&text) else { continue };
                    match said {
                        Hear::Open { c, slot } => {
                            let Some(seal) = left.iter().find(|s| s.seal.slot == slot).map(|s| s.seal.clone()) else {
                                waiting.push(json(&Say::X { c: &c }));
                                continue;
                            };
                            let id = self.ids.fetch_add(1, Ordering::Relaxed);
                            names.insert(id, c.clone());
                            open.insert(c, (id, Some(seal)));
                            let _ = self.events.send(Incoming::Open(Conn { id, quiet: DEVICE_QUIET, out: orders_in.clone() }));
                        }
                        Hear::Ask { c, code } => {
                            let id = self.ids.fetch_add(1, Ordering::Relaxed);
                            names.insert(id, c.clone());
                            open.insert(c, (id, None));
                            let conn = Conn { id, quiet: DEVICE_QUIET, out: orders_in.clone() };
                            let _ = self.events.send(Incoming::Asked(conn, code));
                        }
                        Hear::Heir { c } => {
                            let id = self.ids.fetch_add(1, Ordering::Relaxed);
                            names.insert(id, c.clone());
                            open.insert(c, (id, Some(self.takeover.clone())));
                            let _ = self.events.send(Incoming::Heir(Conn { id, quiet: DEVICE_QUIET, out: orders_in.clone() }));
                        }
                        Hear::Codes { codes, taken } => {
                            let _ = self.events.send(Incoming::Codes { codes, taken });
                        }
                        Hear::M { c, d } => {
                            let Some((id, seal)) = open.get(&c) else { continue };
                            let text = match seal {
                                Some(seal) => seal.open(Purpose::ToDirector, &d),
                                None => Some(d),
                            };
                            match text.filter(|t| t.len() <= MAX_MESSAGE) {
                                Some(text) => { let _ = self.events.send(Incoming::Text(*id, text)); }
                                None => waiting.push(json(&Say::X { c: &c })),
                            }
                        }
                        Hear::X { c } => {
                            if let Some((id, _)) = open.remove(&c) {
                                names.remove(&id);
                                let _ = self.events.send(Incoming::Closed(id));
                            }
                        }
                        Hear::Kept { id, slot, d } => {
                            let seal = left.iter().find(|s| s.seal.slot == slot).map(|s| &s.seal);
                            let texts = seal.and_then(|s| s.open(Purpose::Parcel, &d)).and_then(|t| serde_json::from_str::<Vec<String>>(&t).ok());
                            self.unpack(Parcel { id, slot, texts: texts.unwrap_or_default() }, done.clone());
                        }
                        Hear::Forgotten | Hear::Unknown => {}
                    }
                }
                Some((id, text)) = orders.recv() => {
                    let closing = text.is_none();
                    waiting.extend(relay(&open, &names, id, text));
                    if closing {
                        if let Some(c) = names.remove(&id) {
                            open.remove(&c);
                            let _ = self.events.send(Incoming::Closed(id));
                        }
                    }
                }
                Some((parcel, saved)) = finished.recv() => {
                    // A device's later parcel holds everything its earlier one did.
                    let from = (parcel.slot.clone(), parcel.device());
                    if saved {
                        unsaved.remove(&from);
                        waiting.push(json(&Say::Took { id: parcel.id }));
                    } else {
                        unsaved.insert(from, parcel);
                    }
                }
                changed = self.slots.changed() => {
                    if changed.is_err() {
                        break End::Over;
                    }
                    let (now, now_codes, now_near, now_decided, standby) = {
                        let s = self.slots.borrow_and_update();
                        (s.rooms.clone().filter(|_| s.place == *place), s.codes.clone(), s.near.clone(), s.decided, s.standby)
                    };
                    if standby {
                        // The other computer is told yes before this one hangs up.
                        while let Ok((id, text)) = orders.try_recv() {
                            if let Some(text) = relay(&open, &names, id, text) {
                                let _ = out.send(Message::text(text)).await;
                            }
                        }
                        break End::Stood;
                    }
                    let Some(now) = now else {
                        // Devices are first told where to look from now on.
                        while let Ok((id, text)) = orders.try_recv() {
                            if let Some(text) = relay(&open, &names, id, text) {
                                let _ = out.send(Message::text(text)).await;
                            }
                        }
                        break if forget(&mut out, &mut heard).await { End::Erased } else { End::Lost };
                    };
                    waiting.push(rooms(&now, Some(&left)));
                    left = now;
                    if decided != now_decided {
                        decided = now_decided;
                        for parcel in unsaved.drain().map(|(_, p)| p) {
                            self.unpack(parcel, done.clone());
                        }
                    }
                    if codes != now_codes || near != now_near {
                        (codes, near) = (now_codes, now_near);
                        waiting.push(json(&Say::Codes { codes: &codes, near: near.as_deref() }));
                    }
                }
                _ = ping.tick() => {
                    if last.elapsed() > QUIET {
                        break End::Lost;
                    }
                    waiting.push("ping".into());
                }
            }
        };
        for (id, _) in open.into_values() {
            let _ = self.events.send(Incoming::Closed(id));
        }
        end
    }

    /// Replay what a device left, as if it had connected, said it all and gone.
    fn unpack(&self, parcel: Parcel, done: UnboundedSender<(Parcel, bool)>) {
        let id = self.ids.fetch_add(1, Ordering::Relaxed);
        let (out, mut answers) = unbounded_channel();
        let _ = self.events.send(Incoming::Open(Conn { id, quiet: DEVICE_QUIET, out }));
        for text in &parcel.texts {
            let _ = self.events.send(Incoming::Text(id, text.clone()));
        }
        let _ = self.events.send(Incoming::Closed(id));
        // Director lets go of the connection once it has worked through all of it. It may not have saved it:
        // the device may not have been let in yet. The mailbox keeps it until every push and act is answered.
        let pushes = parcel.texts.iter().filter(|t| matches!(kind(t).as_deref(), Some("push" | "act"))).count();
        tokio::spawn(async move {
            let mut saved = 0;
            while let Some((_, answer)) = answers.recv().await {
                saved += usize::from(answer.is_some_and(|a| matches!(kind(&a).as_deref(), Some("ack" | "did"))));
            }
            let _ = done.send((parcel, saved >= pushes));
        });
    }
}

/// What one device left in the mailbox.
struct Parcel {
    id: u64,
    slot: String,
    texts: Vec<String>,
}
impl Parcel {
    fn device(&self) -> String {
        let hello = self.texts.first().and_then(|t| serde_json::from_str::<serde_json::Value>(t).ok());
        hello.and_then(|h| h.get("device")?.as_str().map(String::from)).unwrap_or_default()
    }
}

/// The kind of a message between a device and Director.
fn kind(text: &str) -> Option<String> {
    serde_json::from_str::<serde_json::Value>(text).ok()?.get("t")?.as_str().map(String::from)
}

/// What Director says to one device, or that it hangs up.
fn relay(open: &HashMap<String, (u64, Option<Seal>)>, names: &HashMap<u64, String>, id: u64, text: Option<String>) -> Option<String> {
    let c = names.get(&id)?;
    Some(match text {
        Some(text) => {
            let d = match &open.get(c)?.1 {
                Some(seal) => seal.close(Purpose::ToRoom, &text),
                None => text,
            };
            json(&Say::M { c, d })
        }
        None => json(&Say::X { c }),
    })
}

async fn dial(place: &Place, token: &str, term: u64) -> Option<Line> {
    enter(place, token, &format!("director?term={term}")).await
}

async fn enter(place: &Place, token: &str, who: &str) -> Option<Line> {
    let id = hex(&mailbox_id(token));
    let mut request = format!("{}/v1/{id}/{who}", place.url.trim_end_matches('/')).into_client_request().ok()?;
    request.headers_mut().insert("authorization", format!("Bearer {token}").parse().ok()?);
    if let Some(secret) = &place.secret {
        request.headers_mut().insert("x-setup-secret", secret.parse().ok()?);
    }
    let dialled = tokio_tungstenite::connect_async_tls_with_config(request, None, true, Some(Connector::Rustls(tls()?)));
    Some(tokio::time::timeout(Duration::from_secs(10), dialled).await.ok()?.ok()?.0)
}

/// Erase a mailbox that is not used any more, however long it takes to reach.
async fn erase(place: Place, token: String, term: u64) {
    for wait in WAITS.iter().chain(std::iter::repeat(&60)) {
        if let Some(line) = dial(&place, &token, term).await {
            let (mut out, mut heard) = line.split();
            if forget(&mut out, &mut heard).await {
                return;
            }
        }
        tokio::time::sleep(Duration::from_secs(*wait)).await;
    }
}

/// The rooms to tell the mailbox about: all of them, or those that differ from `before`.
fn rooms(now: &[Slot], before: Option<&[Slot]>) -> String {
    let same_rooms = before.filter(|b| b.len() == now.len() && b.iter().zip(now).all(|(b, n)| b.seal.slot == n.seal.slot));
    let changed = |i: usize, s: &Slot| same_rooms.is_none_or(|b| b[i].state != s.state);
    let list = now.iter().enumerate().filter(|(i, s)| changed(*i, s));
    let rooms = list
        .map(|(_, s)| Spot { slot: &s.seal.slot, state: s.state.as_ref().map(|t| s.seal.close(Purpose::State, t)) })
        .collect();
    json(&Say::Rooms { all: same_rooms.is_none(), rooms })
}

/// Erase the mailbox. Whether it said it had.
async fn forget(out: &mut SplitSink<Line, Message>, heard: &mut SplitStream<Line>) -> bool {
    let answered = async {
        out.send(Message::text(json(&Say::Forget))).await.ok()?;
        while let Some(Ok(m)) = heard.next().await {
            // Another computer has the tournament now, so there is nothing of ours left.
            if matches!(&m, Message::Close(Some(why)) if u16::from(why.code) == MOVED) {
                return Some(());
            }
            if m.to_text().is_ok_and(|t| matches!(serde_json::from_str(t), Ok(Hear::Forgotten))) {
                return Some(());
            }
        }
        None
    };
    matches!(tokio::time::timeout(Duration::from_secs(5), answered).await, Ok(Some(())))
}

fn json(say: &Say) -> String {
    serde_json::to_string(say).expect("these always turn into JSON")
}

/// Trusts what the computer trusts, because some schools inspect traffic with a certificate of their own.
/// They see sealed text.
// `ring` is what wtransport brings. A second library just for post-quantum keys is not worth it here, where
// the contents are sealed before TLS sees them.
#[allow(deprecated)]
pub fn tls() -> Option<Arc<rustls::ClientConfig>> {
    let mut roots = rustls::RootCertStore::empty();
    roots.add_parsable_certificates(rustls_native_certs::load_native_certs().certs);
    let config = rustls::ClientConfig::builder_with_provider(Arc::new(rustls::crypto::ring::default_provider()))
        .with_safe_default_protocol_versions()
        .ok()?
        .with_root_certificates(roots)
        .with_no_client_auth();
    Some(Arc::new(config))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Whether the mailbox would be told to delete a parcel holding one push, after Director answers with `answers`.
    async fn deleted(answers: &[&str]) -> bool {
        let (events, mut heard) = unbounded_channel();
        let (_keep, slots) = watch::channel(Slots::default());
        let takeover = Seal::new(&[0; 16]);
        let mailbox = Mailbox { token: "t".into(), ids: Arc::new(AtomicU64::new(1)), events, slots, takeover };
        let (done, mut finished) = unbounded_channel();
        let texts = vec![r#"{"t":"hello","device":"d"}"#.into(), r#"{"t":"push"}"#.into()];
        mailbox.unpack(Parcel { id: 1, slot: "s".into(), texts }, done);
        let Some(Incoming::Open(conn)) = heard.recv().await else { panic!("no connection") };
        for answer in answers {
            conn.send(answer.to_string());
        }
        drop(conn);
        finished.recv().await.unwrap().1
    }

    #[tokio::test]
    async fn a_parcel_stays_until_what_is_in_it_is_saved() {
        assert!(!deleted(&[r#"{"t":"wait"}"#]).await, "the device has not been let in");
        assert!(!deleted(&[r#"{"t":"welcome"}"#]).await, "nothing was saved");
        assert!(deleted(&[r#"{"t":"welcome"}"#, r#"{"t":"ack"}"#]).await);
    }
}

/// Why the computer that runs a tournament could not be asked for it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum NoAnswer {
    /// The mailbox could not be reached.
    Unreachable,
    /// Nobody is directing the tournament there.
    Away,
    /// It was asked, and nobody answered.
    Silent,
}

/// Ask the computer that runs this tournament, through the mailbox, and give back what it says.
pub async fn ask_takeover(place: &Place, token: &str, seal: &Seal, ask: &str) -> Result<String, NoAnswer> {
    let line = enter(place, token, "heir").await.ok_or(NoAnswer::Unreachable)?;
    let (mut out, mut heard) = line.split();
    let answered = async {
        let mut ping = tokio::time::interval(PING);
        loop {
            tokio::select! {
                got = heard.next() => match got {
                    Some(Ok(Message::Text(text))) => {
                        let text: &str = &text;
                        if text == "h" {
                            let sealed = format!("m{}", seal.close(Purpose::ToDirector, ask));
                            out.send(Message::text(sealed)).await.map_err(|_| NoAnswer::Unreachable)?;
                        } else if let Some(said) = text.strip_prefix('m') {
                            return seal.open(Purpose::ToRoom, said).ok_or(NoAnswer::Silent);
                        }
                    }
                    Some(Ok(Message::Close(Some(why)))) if u16::from(why.code) == DIRECTOR_AWAY => return Err(NoAnswer::Away),
                    Some(Ok(Message::Close(_)) | Err(_)) | None => return Err(NoAnswer::Silent),
                    Some(Ok(_)) => {}
                },
                _ = ping.tick() => out.send(Message::text("ping")).await.map_err(|_| NoAnswer::Unreachable)?,
            }
        }
    };
    tokio::time::timeout(ANSWER_WITHIN, answered).await.unwrap_or(Err(NoAnswer::Silent))
}
