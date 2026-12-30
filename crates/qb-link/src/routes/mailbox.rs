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
    /// Which copy of the service to use.
    pub place: Place,
    /// Goes up when the director turns the mailbox on or off, chooses another copy, or asks for it back from another computer.
    pub turn: u32,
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
    Codes { codes: &'a [String] },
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
    #[serde(other)]
    Unknown,
}

type Line = WebSocketStream<MaybeTlsStream<TcpStream>>;

enum End {
    Lost,
    Replaced,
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
            let (on, place, turn) = {
                let s = self.slots.borrow();
                (s.rooms.is_some(), s.place.clone(), s.turn)
            };
            if let Some(old) = used.take_if(|u| !on || *u != place) {
                // On its own, so that a copy that is down cannot hold up the one that is wanted now.
                let task = erasing.spawn(erase(old.clone(), self.token.clone()));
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
            if let Some(line) = dial(&place, &self.token).await {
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
        // Parcels whose every entry Director has dealt with.
        let (done, mut finished) = unbounded_channel::<u64>();

        let mut left = self.slots.borrow_and_update().rooms.clone().unwrap_or_default();
        let mut codes = self.slots.borrow().codes.clone();
        let mut waiting = vec![rooms(&left, None)];
        if !codes.is_empty() {
            waiting.push(json(&Say::Codes { codes: &codes }));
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
                            self.unpack(id, texts.unwrap_or_default(), done.clone());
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
                Some(id) = finished.recv() => waiting.push(json(&Say::Took { id })),
                changed = self.slots.changed() => {
                    if changed.is_err() {
                        break End::Over;
                    }
                    let (now, now_codes) = {
                        let s = self.slots.borrow_and_update();
                        (s.rooms.clone().filter(|_| s.place == *place), s.codes.clone())
                    };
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
                    if codes != now_codes {
                        codes = now_codes;
                        waiting.push(json(&Say::Codes { codes: &codes }));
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
    fn unpack(&self, parcel: u64, texts: Vec<String>, done: UnboundedSender<u64>) {
        let id = self.ids.fetch_add(1, Ordering::Relaxed);
        let (out, mut answers) = unbounded_channel();
        let _ = self.events.send(Incoming::Open(Conn { id, quiet: DEVICE_QUIET, out }));
        for text in texts {
            let _ = self.events.send(Incoming::Text(id, text));
        }
        let _ = self.events.send(Incoming::Closed(id));
        // Director lets go of the connection once it has worked through all of it. If it could not save
        // something, the device still has it and sends it again.
        tokio::spawn(async move {
            while answers.recv().await.is_some() {}
            let _ = done.send(parcel);
        });
    }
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

async fn dial(place: &Place, token: &str) -> Option<Line> {
    let id = hex(&mailbox_id(token));
    let mut request = format!("{}/v1/{id}/director", place.url.trim_end_matches('/')).into_client_request().ok()?;
    request.headers_mut().insert("authorization", format!("Bearer {token}").parse().ok()?);
    if let Some(secret) = &place.secret {
        request.headers_mut().insert("x-setup-secret", secret.parse().ok()?);
    }
    let dialled = tokio_tungstenite::connect_async_tls_with_config(request, None, true, Some(Connector::Rustls(tls()?)));
    Some(tokio::time::timeout(Duration::from_secs(10), dialled).await.ok()?.ok()?.0)
}

/// Erase a mailbox that is not used any more, however long it takes to reach.
async fn erase(place: Place, token: String) {
    for wait in WAITS.iter().chain(std::iter::repeat(&60)) {
        if let Some(line) = dial(&place, &token).await {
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
