//! Devices that the director gave full access, each with a key of its own.
//! See docs/director-v2/SPEC.md, section 6.18.
//!
//! What one may ask for is the list in [`Core::do_asked`] and nothing else. The local API never opens to the network.

use std::path::Path;

use qb_engine::history::MadeBy;
use qb_engine::Refusal;
use qb_link::direct::{squeeze, DIRECTING};
use qb_link::join::hex;
use qb_link::proto::{FromDirector, Refused};
use qb_link::routes::mailbox::Slot;
use qb_link::seal::Seal;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tokio::sync::oneshot;

use crate::api::{checked, from_a_window, Asked, CallAnswer, DeviceChoice, Gave, KeepScore, Pasted, Switch, Tell, Told, Undoing};
use crate::core::{broken, clip, say, Answer, Core, Msg, Out, Sent, Watch, Watching};
use crate::form::{self, FormCheck};
use crate::staff::StaffChange;
use crate::{now, random};

/// How long a code waits to be scanned.
const UNUSED_MS: i64 = 10 * 60_000;
const MOST: usize = 20;
/// The device takes longer than this for a lost connection.
const FORM: std::time::Duration = std::time::Duration::from_secs(6);
/// How many screens one device can have open.
const VIEWS: usize = 16;
const ON_THE_LAPTOP: &str = "That can only be done at the computer that runs the tournament.";
/// Characters of the pages in one message.
const PART: usize = 400_000;

/// Kept in the tournament file, so that these devices can follow it to another computer.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Access {
    /// How many there have ever been, so that no place is used twice.
    made: u32,
    all: Vec<Grant>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
struct Grant {
    place: u32,
    /// Who it is for, as the director chose.
    name: String,
    /// What the code holds. It also seals everything said through the mailbox.
    secret: [u8; 16],
    made: i64,
    /// The one device that used the code.
    device: Option<Held>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
struct Held {
    id: String,
    key: String,
    /// What it is, such as "iPhone (Safari)".
    name: String,
}

impl Access {
    pub(crate) fn knows(&self, device: &str, key: Option<&str>) -> bool {
        self.all.iter().filter_map(|g| g.device.as_ref()).any(|d| d.id == device && key == Some(&d.key))
    }
    fn at(&self, place: u32) -> Option<&Grant> {
        self.all.iter().find(|g| g.place == place)
    }
    pub(crate) fn slots(&self) -> impl Iterator<Item = Slot> + '_ {
        self.all.iter().map(|g| Slot { seal: Seal::new(&g.secret), state: None })
    }
}

/// Somebody who can direct from another device, as the staff page lists them.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct Director {
    pub place: u32,
    pub name: String,
    /// What they use, once they have scanned the code.
    pub device: Option<String>,
    pub connected: bool,
    /// The code's contents, until it is used.
    pub link: Option<String>,
}

/// The pages of Director's window, made for a device somewhere else.
pub(crate) struct Pages {
    /// Changes when they do.
    name: String,
    z: String,
}
impl Pages {
    /// `None` when this Director was started without them.
    pub(crate) fn read(ui: &Path) -> Option<Pages> {
        let part = |file: &str| std::fs::read_to_string(ui.join("away").join(file)).ok();
        let whole = json!({ "script": part("app.js")?, "style": part("app.css")? }).to_string();
        Some(Pages { name: hex(&Sha256::digest(&whole)[..16]), z: squeeze(&whole) })
    }
}

fn read<T: DeserializeOwned>(body: Value) -> Result<T, Refusal> {
    serde_json::from_value(body).map_err(|_| Refusal::new("Director did not understand that."))
}

/// A view on one of these devices has a number that no window's has.
fn watcher(conn: u64, view: u32) -> u64 {
    1 << 63 | conn << 32 | u64::from(view)
}

impl Core {
    fn keep_access(&mut self, access: Access) -> Answer {
        if access != self.access {
            self.store.set_fact("directing", &serde_json::to_vec(&access).unwrap_or_default()).map_err(broken)?;
            self.access = access;
            self.changed = true;
        }
        Ok(())
    }

    /// Make a code for one person. Only the window on this computer can ask for this.
    pub(crate) fn let_direct(&mut self, name: &str) -> Answer {
        let name = clip(name.trim(), 60);
        if name.is_empty() {
            return Err(Refusal::new("Say who it is for."));
        }
        let mut next = self.access.clone();
        // One code on the screen at a time.
        next.all.retain(|g| g.device.is_some());
        if next.all.len() >= MOST {
            return Err(Refusal::new("Remove somebody first. That is as many devices as can direct."));
        }
        next.made += 1;
        next.all.push(Grant { place: DIRECTING + next.made, name, secret: random(), made: now(), device: None });
        self.keep_access(next)
    }

    pub(crate) fn end_directing(&mut self, which: impl Fn(u32) -> bool) -> Answer {
        let mut next = self.access.clone();
        next.all.retain(|g| !which(g.place));
        self.keep_access(next)?;
        let out: Vec<u64> = self.directing.iter().filter(|(_, place)| which(**place)).map(|(conn, _)| *conn).collect();
        for conn in out {
            self.stop_showing(conn);
            if let Some(t) = self.talking.get(&conn) {
                say(&t.conn, &FromDirector::No { why: Refused::NotAllowed, v: None });
            }
        }
        Ok(())
    }

    /// A code nobody scanned stops working.
    pub(crate) fn drop_unused_codes(&mut self) {
        let old = |g: &Grant| g.device.is_none() && now() - g.made > UNUSED_MS;
        if self.access.all.iter().any(old) {
            let mut next = self.access.clone();
            next.all.retain(|g| !old(g));
            let _ = self.keep_access(next);
        }
    }

    pub(crate) fn directors(&self) -> Vec<Director> {
        let link = |g: &Grant| format!("{}#d={}", self.reach.scorer_url, self.card_with(g.place, g.secret).encode());
        let one = |g: &Grant| Director {
            place: g.place,
            name: g.name.clone(),
            device: g.device.as_ref().map(|d| d.name.clone()),
            connected: self.directing.values().any(|p| *p == g.place),
            link: g.device.is_none().then(|| link(g)),
        };
        self.access.all.iter().map(one).collect()
    }

    /// Forget that a connection was directing. It may still be open.
    pub(crate) fn stop_showing(&mut self, conn: u64) {
        if self.directing.remove(&conn).is_some() {
            self.watching.retain(|_, w| !matches!(&w.out, Out::Away { conn: c, .. } if c.id == conn));
        }
    }

    /// `key` is one the device made up itself, so it can come back even if it never heard that it was let in.
    pub(crate) fn hello_directing(&mut self, conn: u64, place: u32, device: &str, name: &str, secret: Option<&str>, key: Option<&str>) {
        let Some(c) = self.talking.get(&conn).map(|t| t.conn.clone()) else { return };
        let refuse = || say(&c, &FromDirector::No { why: Refused::NotAllowed, v: None });
        let grant = self.access.at(place).filter(|g| secret == Some(&hex(&g.secret))).cloned();
        let (Some(grant), Some(key)) = (grant, key) else { return refuse() };
        match &grant.device {
            Some(held) if held.id == device && held.key == key => {}
            // Somebody else used the code first.
            Some(_) => return refuse(),
            None if !(8..=64).contains(&device.len()) || !(32..=64).contains(&key.len()) => return refuse(),
            None => {
                let mut next = self.access.clone();
                for g in next.all.iter_mut().filter(|g| g.place == place) {
                    g.device = Some(Held { id: device.into(), key: key.into(), name: clip(name, 40) });
                }
                if self.keep_access(next).is_err() {
                    return c.close();
                }
            }
        }
        // One device has one connection, so nothing it said on the last one can still arrive.
        let old: Vec<u64> = self.directing.iter().filter(|(id, p)| **p == place && **id != conn).map(|(id, _)| *id).collect();
        for id in old {
            self.stop_showing(id);
            if let Some(t) = self.talking.remove(&id) {
                t.conn.close();
            }
        }
        self.directing.insert(conn, place);
        if self.pages.is_none() {
            self.pages = self.ui.as_deref().and_then(Pages::read);
        }
        say(&c, &FromDirector::Directing {
            name: grant.name,
            tournament: self.history.state().name.clone(),
            pages: self.pages.as_ref().map(|p| p.name.clone()),
            addresses: self.reach.card.addresses.iter().map(|a| a.to_string()).collect(),
            certificate: hex(&self.reach.card.certificate),
            host: self.own_host(),
            term: self.term(),
        });
    }

    fn who_directs(&self, conn: u64) -> Option<MadeBy> {
        let grant = self.access.at(*self.directing.get(&conn)?)?;
        Some(MadeBy { device: grant.device.as_ref()?.id.clone(), name: grant.name.clone() })
    }

    pub(crate) fn send_pages(&self, conn: u64) {
        let (Some(_), Some(t), Some(pages)) = (self.directing.get(&conn), self.talking.get(&conn), &self.pages) else { return };
        // Base 64, so every cut is between two characters.
        let parts: Vec<&str> = pages.z.as_bytes().chunks(PART).map(|p| std::str::from_utf8(p).unwrap_or_default()).collect();
        for (part, z) in parts.iter().enumerate() {
            let (part, parts) = (part as u32, parts.len() as u32);
            say(&t.conn, &FromDirector::Pages { name: pages.name.clone(), part, parts, z: (*z).into() });
        }
    }

    pub(crate) fn look(&mut self, conn: u64, view: u32, what: Option<Value>) {
        let Some(who) = self.who_directs(conn) else { return };
        let Some(c) = self.talking.get(&conn).map(|t| t.conn.clone()) else { return };
        match what.map(serde_json::from_value::<Watch>) {
            Some(Ok(watch)) => {
                let open = self.watching.values().filter(|w| matches!(&w.out, Out::Away { conn: to, .. } if to.id == conn)).count();
                if open >= VIEWS && !self.watching.contains_key(&watcher(conn, view)) {
                    return;
                }
                let out = Out::Away { conn: c, view, sent: 0, seq: 0 };
                self.watching.insert(watcher(conn, view), Watching { watch, device: Some(who.device), out, last: String::new() });
            }
            // A screen this Director does not have.
            Some(Err(_)) => {}
            None => {
                self.watching.remove(&watcher(conn, view));
            }
        }
    }

    /// What became of a request, if it was carried out.
    fn finished(&self, id: &str) -> Result<Option<Answer>, Refusal> {
        if let Some(problem) = self.store.receipt(id).map_err(broken)? {
            return Ok(Some(problem.map_or(Ok(()), |p| Err(Refusal::new(p)))));
        }
        Ok(self.store.has_command(id).map_err(broken)?.then_some(Ok(())))
    }

    /// A device that lost its connection before it heard the answer.
    pub(crate) fn was_it_done(&self, conn: u64, id: String) {
        let Some(t) = self.talking.get(&conn).filter(|_| self.directing.contains_key(&conn)) else { return };
        if let Ok(done) = self.finished(&id) {
            say(&t.conn, &FromDirector::Done { id, done: done.is_some() });
        }
    }

    /// Do what a window would ask for, for somebody who is somewhere else.
    pub(crate) fn asked(&mut self, conn: u64, id: String, route: &str, body: Value) {
        let Some(c) = self.talking.get(&conn).map(|t| t.conn.clone()) else { return };
        if let ("/form", Some(_), Some(net)) = (route, self.who_directs(conn), &self.net) {
            // This looks at a page on the internet, which must not hold up the tournament.
            if let Ok(Pasted { link }) = read(body) {
                net.spawn(async move {
                    let found = tokio::time::timeout(FORM, form::check(&link)).await;
                    let found = found.unwrap_or_else(|_| FormCheck { to: link, ..FormCheck::default() });
                    say(&c, &FromDirector::Answer { id, ok: true, body: serde_json::to_value(found).unwrap_or_default() });
                });
            }
            return;
        }
        let answer = match self.who_directs(conn) {
            Some(_) if !(8..=64).contains(&id.len()) => return,
            Some(by) => match self.finished(&id) {
                Ok(Some(before)) => before.map(|()| json!({ "ok": true })),
                Ok(None) => self.do_asked(&id, by, route, body),
                Err(no) => Err(no),
            },
            None => Err(Refusal::new("This device is not allowed to direct.")),
        };
        // What it shows comes first. Otherwise it would show the old state for a moment.
        for w in self.watching.values_mut() {
            if let Out::Away { conn: to, sent, .. } = &mut w.out {
                if to.id == conn {
                    *sent = 0;
                }
            }
        }
        self.tell_watchers();
        let (ok, body) = match answer {
            Ok(body) => (true, body),
            Err(no) => (false, serde_json::to_value(no).unwrap_or_default()),
        };
        say(&c, &FromDirector::Answer { id, ok, body });
    }

    fn do_asked(&mut self, id: &str, by: MadeBy, route: &str, body: Value) -> Result<Value, Refusal> {
        self.running()?;
        if let Some(game) = route.strip_prefix("/sheet/") {
            let gone = || Refusal::new("That game is no longer on the schedule.");
            let sheet = game.parse().ok().and_then(|g| qb_engine::sheet::sheet(self.history.state(), g)).ok_or_else(gone)?;
            return Ok(serde_json::to_value(sheet).unwrap_or_default());
        }
        match route {
            "/commands" => {
                let Asked { command, seen, .. } = read(body)?;
                from_a_window(&command)?;
                // It may change nothing, and then only the receipt below remembers it.
                self.act(id, &command, Sent { by: Some(by), seen })?;
            }
            "/undo" => {
                let Undoing { seq, .. } = read(body)?;
                self.undo(id, seq, Some(by))?;
            }
            "/calls" => {
                let CallAnswer { room, coming } = read(body)?;
                self.answer_call(room, coming, Some(by.name))?;
            }
            "/messages" => {
                let Tell { text, room } = read(body)?;
                self.ask_now(|reply| Msg::Tell { text, room, reply })?;
            }
            "/messages/take-back" => {
                let Told { at } = read(body)?;
                self.ask_now(|reply| Msg::TakeBack { at, reply })?;
            }
            "/devices" => {
                let DeviceChoice { device, allow } = read(body)?;
                self.decide_device(&device, allow)?;
            }
            "/ways" => {
                let KeepScore { room, way } = read(body)?;
                self.ask_now(|reply| Msg::KeepScore { room, way, reply })?;
            }
            "/settled" => {
                let Switch { on } = read(body)?;
                self.ask_now(|reply| Msg::Settled { settled: on, reply })?;
            }
            "/send-to" => {
                let to = checked(read(body)?).map_err(Refusal::new)?;
                self.ask_now(|reply| Msg::SendTo { to, reply })?;
            }
            "/links" => {
                let Gave { rooms } = read(body)?;
                self.ask_now(|reply| Msg::GaveLinks { rooms, reply })?;
            }
            "/staff" => match read(body)? {
                change @ (StaffChange::Jobs { .. } | StaffChange::Lead { .. }) => {
                    self.ask_now(|reply| Msg::Staff { change, reply })?;
                }
                _ => return Err(Refusal::new(ON_THE_LAPTOP)),
            },
            "/format" => {
                // Only a question. Nothing is changed or remembered.
                let crate::api::Trying { division, shape } = read(body)?;
                let (reply, mut found) = oneshot::channel();
                self.handle(Msg::TryFormat { division, shape, reply });
                let offer = found.try_recv().map_err(|_| Refusal::new("Director could not do that."))?;
                return Ok(serde_json::to_value(offer.map_err(Refusal::new)?).unwrap_or_default());
            }
            _ => return Err(Refusal::new(ON_THE_LAPTOP)),
        }
        self.store.add_receipt(id, None).map_err(broken)?;
        Ok(json!({ "ok": true }))
    }

    fn ask_now(&mut self, make: impl FnOnce(oneshot::Sender<Answer>) -> Msg) -> Answer {
        let (reply, mut answer) = oneshot::channel();
        self.handle(make(reply));
        answer.try_recv().unwrap_or_else(|_| Err(Refusal::new("Director could not do that.")))
    }
}
