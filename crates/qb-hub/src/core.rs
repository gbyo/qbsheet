//! The one thread that owns a tournament.

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::path::{Path, PathBuf};

use qb_engine::history::{Actor, Recorded};
use qb_engine::view::{self, Live, LiveDevice, LiveGame};
use qb_engine::{Command, History, Refusal, RoomId, Rules};
use qb_link::join::Card;
use qb_link::proto::{FromDirector, FromScorer, Head, Op, Refused, RoomRules, VERSION};
use qb_link::routes::{Conn, Incoming};
use qb_link::sync::{judge, Verdict};
use qb_store::{Device, Entry, Log, Store, StoreError};
use serde::{Deserialize, Serialize};
use tokio::sync::mpsc::{UnboundedReceiver, UnboundedSender};
use tokio::sync::oneshot;

use crate::rooms::{self, RoomCard, RoomDevice, RoomsView};
use crate::{now, random};

/// A device says something at least every five seconds.
const QUIET_MS: i64 = 12_000;
/// While anything is changing, the latest copy is never older than this.
const BACK_UP_MS: i64 = 60_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
#[serde(rename_all = "kebab-case")]
pub enum Screen {
    Setup,
    Run,
    Reports,
    Rooms,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct Watch {
    pub screen: Screen,
    /// For Run: look at this round instead of the current one.
    pub round: Option<u32>,
}

pub type Answer = Result<(), Refusal>;

pub enum Msg {
    Link(Incoming),
    Do { id: String, command: Command, reply: oneshot::Sender<Answer> },
    Undo { reply: oneshot::Sender<Answer> },
    /// The whole tournament as a QBJ file.
    Qbj { reply: oneshot::Sender<serde_json::Value> },
    /// Let a waiting device in, or send any device away.
    Device { id: String, allow: bool, reply: oneshot::Sender<Answer> },
    Watch { watcher: u64, watch: Watch, out: UnboundedSender<String> },
    Unwatch { watcher: u64 },
    /// The link a typed address leads to, by room. These always ask the director first.
    TypedRooms { reply: oneshot::Sender<Vec<(String, String)>> },
    /// The whole tournament as one file, to keep somewhere else.
    Copy { reply: oneshot::Sender<Result<Vec<u8>, String>> },
    /// This tournament was just opened from such a file.
    Restored { reply: oneshot::Sender<Answer> },
    Tick,
    Stop,
}

/// What a room card is made from. The room and secret are filled in per room.
pub struct Reach {
    pub card: Card,
    pub lan_port: u16,
    pub scorer_url: String,
}

struct Talking {
    conn: Conn,
    device: Option<String>,
    allowed: bool,
    heard: i64,
    told: Option<FromDirector>,
}

struct Watching {
    watch: Watch,
    out: UnboundedSender<String>,
    last: String,
}

pub struct Core {
    store: Store,
    history: History,
    devices: Vec<Device>,
    heard: HashMap<String, i64>,
    games: BTreeMap<u32, LiveGame>,
    /// For each game, when its latest attempt began and that attempt's log. Its score is on screen, and
    /// a spare device carries it on.
    scoring: HashMap<u32, (u64, String)>,
    notices: Vec<String>,
    talking: HashMap<u64, Talking>,
    watching: HashMap<u64, Watching>,
    reach: Reach,
    secret: Vec<u8>,
    backups: Option<PathBuf>,
    /// Rounds that have a copy of their own.
    backed_up: BTreeSet<u32>,
    changed: bool,
    tried_at: i64,
    /// When the latest copy was made, as the Run screen shows it.
    copied_at: i64,
    ticks: u64,
}

impl Core {
    pub fn new(mut store: Store, reach: Reach, backups: Option<PathBuf>) -> Result<Core, StoreError> {
        let secret = match store.fact("secret")? {
            Some(s) => s,
            None => {
                let s = random::<32>().to_vec();
                store.set_fact("secret", &s)?;
                s
            }
        };
        let history = History::load(store.history()?);
        let mut games = BTreeMap::new();
        let mut scoring = HashMap::new();
        // Logs come in the order they first arrived, which settles attempts that began at the same time.
        for log in store.logs()? {
            let began = store.entries(&log.id)?.iter().flat_map(|e| ops(&e.body)).find_map(begin).map_or(0, |b| b.2);
            if scoring.get(&log.game).is_none_or(|(at, _)| began >= *at) {
                scoring.insert(log.game, (began, log.id));
            }
        }
        for (game, (_, log)) in &scoring {
            for op in store.entries(log)?.iter().rev().flat_map(|e| ops(&e.body)) {
                if let Op::Summary { points, question } = op {
                    games.insert(*game, LiveGame { points, question });
                    break;
                }
            }
        }
        let backed_up = finished_rounds(&history);
        let devices = store.devices()?;
        Ok(Core {
            store,
            history,
            devices,
            heard: HashMap::new(),
            games,
            scoring,
            notices: vec![],
            talking: HashMap::new(),
            watching: HashMap::new(),
            reach,
            secret,
            backups,
            backed_up,
            changed: false,
            tried_at: 0,
            copied_at: 0,
            ticks: 0,
        })
    }

    pub fn run(mut self, mut inbox: UnboundedReceiver<Msg>) {
        while let Some(first) = inbox.blocking_recv() {
            // Handle everything that is waiting before redrawing, so a burst costs one update.
            let mut next = Some(first);
            let mut handled = 0;
            while let Some(msg) = next {
                if matches!(msg, Msg::Stop) {
                    self.tried_at = 0;
                    return self.back_up();
                }
                self.handle(msg);
                handled += 1;
                next = if handled < 200 { inbox.try_recv().ok() } else { None };
            }
            self.tell_rooms();
            self.tell_watchers();
            self.back_up();
        }
    }

    fn handle(&mut self, msg: Msg) {
        match msg {
            Msg::Link(Incoming::Open(conn)) => {
                self.talking.insert(conn.id, Talking { conn, device: None, allowed: false, heard: now(), told: None });
            }
            Msg::Link(Incoming::Closed(id)) => {
                self.talking.remove(&id);
            }
            Msg::Link(Incoming::Text(id, text)) => self.hear(id, &text),
            Msg::Do { id, command, reply } => {
                let _ = reply.send(self.act(&id, &command));
            }
            Msg::Undo { reply } => {
                let done = self.history.prepare_undo(now()).and_then(|r| self.save(r, None));
                let _ = reply.send(done);
            }
            Msg::Qbj { reply } => {
                let _ = reply.send(view::qbj(self.history.state()));
            }
            Msg::Device { id, allow, reply } => {
                let _ = reply.send(self.decide_device(&id, allow));
            }
            Msg::Watch { watcher, watch, out } => {
                self.watching.insert(watcher, Watching { watch, out, last: String::new() });
            }
            Msg::Unwatch { watcher } => {
                self.watching.remove(&watcher);
            }
            Msg::TypedRooms { reply } => {
                let rooms = &self.history.state().rooms;
                let _ = reply.send(rooms.iter().map(|r| (r.name.clone(), self.card(r.id, "typed").encode())).collect());
            }
            Msg::Copy { reply } => {
                let _ = reply.send(self.copy());
            }
            Msg::Restored { reply } => {
                // Filed as a room's doing, so that undo passes over it.
                let done = match self.history.prepare(&Command::SkipNumbers, Actor::Room, now()) {
                    Ok(Some(record)) => self.save(record, None),
                    other => other.map(|_| ()),
                };
                let _ = reply.send(done);
            }
            Msg::Tick => {
                let late: Vec<u64> =
                    self.talking.iter().filter(|(_, t)| now() - t.heard > QUIET_MS).map(|(id, _)| *id).collect();
                for id in late {
                    if let Some(t) = self.talking.remove(&id) {
                        t.conn.close();
                    }
                }
                self.ticks += 1;
                if self.ticks.is_multiple_of(5) {
                    self.reach.card.addresses = qb_link::address::local();
                }
            }
            Msg::Stop => {}
        }
    }

    // ---- The director ----

    fn act(&mut self, id: &str, command: &Command) -> Answer {
        if self.store.has_command(id).map_err(broken)? {
            return Ok(());
        }
        match self.history.prepare(command, Actor::Director, now())? {
            Some(record) => self.save(record, Some(id)),
            None => Ok(()),
        }
    }

    fn save(&mut self, record: Recorded, command: Option<&str>) -> Answer {
        self.store.add_event(&record, command).map_err(broken)?;
        self.history.commit(record);
        self.changed = true;
        Ok(())
    }

    fn decide_device(&mut self, id: &str, allow: bool) -> Answer {
        let Some(at) = self.devices.iter().position(|d| d.id == id) else {
            return Err(Refusal::new("That device is gone."));
        };
        if allow {
            self.devices[at].allowed = true;
            self.store.save_device(&self.devices[at]).map_err(broken)?;
        } else {
            self.store.forget_device(id).map_err(broken)?;
            self.devices.remove(at);
        }
        self.changed = true;
        let conns: Vec<u64> = self.talking.iter().filter(|(_, t)| t.device.as_deref() == Some(id)).map(|(c, _)| *c).collect();
        for c in conns {
            if allow {
                self.welcome(c, vec![]);
            } else if let Some(t) = self.talking.get_mut(&c) {
                (t.device, t.allowed) = (None, false);
                say(&t.conn, &FromDirector::No { why: Refused::NotAllowed });
            }
        }
        Ok(())
    }

    // ---- Rooms ----

    fn hear(&mut self, id: u64, text: &str) {
        let Some(t) = self.talking.get_mut(&id) else { return };
        t.heard = now();
        if let Some(d) = &t.device {
            self.heard.insert(d.clone(), t.heard);
        }
        match serde_json::from_str(text) {
            Ok(FromScorer::Ping) => say(&t.conn, &FromDirector::Pong),
            Ok(FromScorer::Hello { v, device, name, room, secret, key, logs }) => {
                if v != VERSION {
                    return say(&t.conn, &FromDirector::No { why: Refused::Version });
                }
                self.hello(id, device, name, room, secret, key, logs);
            }
            Ok(FromScorer::Push { log, game, entries }) => {
                let Some(device) = t.device.clone().filter(|_| t.allowed) else { return };
                let conn = t.conn.clone();
                if let Some(answer) = self.push(&device, log, game, entries) {
                    say(&conn, &answer);
                }
            }
            Ok(FromScorer::Copy { game }) => {
                if t.allowed {
                    let conn = t.conn.clone();
                    say(&conn, &FromDirector::Copy { game, entries: self.last_heard(game) });
                }
            }
            Err(_) => t.conn.close(),
        }
    }

    /// What was recorded for a game, from the device last heard from. Its score is the one on screen.
    fn last_heard(&self, game: u32) -> Vec<String> {
        let entries = self.scoring.get(&game).and_then(|(_, log)| self.store.entries(log).ok());
        entries.unwrap_or_default().into_iter().map(|e| e.body).collect()
    }

    #[allow(clippy::too_many_arguments)]
    fn hello(&mut self, id: u64, device: String, name: String, room: RoomId, secret: Option<String>, key: Option<String>, logs: Vec<Head>) {
        let known = self.devices.iter().position(|d| d.id == device && key.as_deref() == Some(&d.key));
        let card = |kind| secret.as_deref() == Some(&qb_link::join::hex(&self.room_secret(room, kind)));
        let (scanned, typed) = (card("card"), card("typed"));
        let real_room = self.history.state().room(room).is_some();
        let taken = self.devices.iter().any(|d| d.room == room && d.allowed && d.id != device);
        let let_in = self.devices.iter().any(|d| d.id == device && d.room == room && d.allowed);
        let clip = |s: String, n: usize| s.chars().filter(|c| !c.is_control()).take(n).collect::<String>();

        let entry = match known {
            // Back again, in the same room.
            Some(at) if self.devices[at].room == room || !(scanned || typed) => {
                // It was waiting for the device before it, which has gone since.
                let allowed = self.devices[at].allowed || (self.devices[at].room == room && scanned && !taken);
                Some(Device { name: clip(name, 40), allowed, ..self.devices[at].clone() })
            }
            // A device that is already in moves to another room.
            Some(at) if real_room => Some(Device { room, allowed: scanned && !taken, name: clip(name, 40), ..self.devices[at].clone() }),
            None if real_room && (scanned || typed) && (8..=64).contains(&device.len()) => Some(Device {
                id: clip(device, 64),
                name: clip(name, 40),
                room,
                key: qb_link::join::hex(&random::<16>()),
                // It may have been let in while it was away, before it could be given its key.
                allowed: (scanned && !taken) || let_in,
            }),
            _ => None,
        };
        let Some(t) = self.talking.get_mut(&id) else { return };
        let Some(entry) = entry else { return say(&t.conn, &FromDirector::No { why: Refused::NotAllowed }) };
        if self.store.save_device(&entry).is_err() {
            return t.conn.close();
        }
        // A device coming back unchanged is nothing new to copy.
        self.changed |= !self.devices.contains(&entry);
        (t.device, t.allowed) = (Some(entry.id.clone()), entry.allowed);
        self.heard.insert(entry.id.clone(), now());
        // One device has one connection. A reload leaves the old one behind.
        let old: Vec<u64> =
            self.talking.iter().filter(|(c, x)| **c != id && x.device.as_ref() == Some(&entry.id)).map(|(c, _)| *c).collect();
        for c in old {
            if let Some(x) = self.talking.remove(&c) {
                x.conn.close();
            }
        }
        let allowed = entry.allowed;
        self.devices.retain(|d| d.id != entry.id);
        self.devices.push(entry);
        if allowed {
            self.welcome(id, logs);
        } else {
            say(&self.talking[&id].conn, &FromDirector::Wait);
        }
    }

    fn welcome(&mut self, id: u64, asked: Vec<Head>) {
        let Some(device) = self.talking.get(&id).and_then(|t| t.device.as_ref()).and_then(|d| self.devices.iter().find(|x| x.id == *d))
        else {
            return;
        };
        let room = rooms::state(self.history.state(), &self.live(), device.room);
        let heads = asked
            .into_iter()
            .map(|h| match self.store.head(&h.log) {
                Ok(Some((seq, hash))) => Head { log: h.log, seq, hash },
                _ => Head { log: h.log, seq: 0, hash: String::new() },
            })
            .collect();
        let hello = FromDirector::Welcome {
            key: device.key.clone(),
            logs: heads,
            addresses: self.reach.card.addresses.iter().map(|a| a.to_string()).collect(),
            certificate: qb_link::join::hex(&self.reach.card.certificate),
            room: room.clone(),
        };
        if let Some(t) = self.talking.get_mut(&id) {
            t.allowed = true;
            t.told = Some(FromDirector::Room { room });
            say(&t.conn, &hello);
        }
    }

    /// Store what is new, count a final if there is one, and only then acknowledge.
    fn push(&mut self, device: &str, id: String, game: u32, offered: Vec<qb_link::proto::WireEntry>) -> Option<FromDirector> {
        if !(8..=64).contains(&id.len()) {
            return None;
        }
        let log = self.store.log(&id).ok()?.unwrap_or(Log { id: id.clone(), device: device.into(), game });
        if log.device != device {
            return Some(FromDirector::Fork { log: id, seq: 1 });
        }
        let head = self.store.head(&id).ok()?;
        let new = match judge(&id, head.clone(), |seq| self.store.hash_at(&id, seq).ok().flatten(), &offered) {
            Verdict::Take(new) => new,
            Verdict::Fork(seq) => return Some(FromDirector::Fork { log: id, seq }),
            Verdict::Broken => return None,
        };
        let entries: Vec<Entry> = new.into_iter().map(|e| Entry { seq: e.seq, hash: e.hash, body: e.body }).collect();
        if !entries.is_empty() {
            // Work on a copy, so that nothing is counted unless it is also saved.
            let mut after: Option<History> = None;
            let mut changes: Vec<Recorded> = vec![];
            let played = self.store.entries(&id).ok()?;
            let began = played.iter().chain(&entries).flat_map(|e| ops(&e.body)).find_map(begin);
            let teams = began.as_ref().map(|b| b.0);
            let at = began.map_or(0, |b| b.2);
            // Resending an abandoned attempt must not make it the game again.
            let chosen = match self.scoring.get(&log.game) {
                Some((best, current)) => *current == id || at > *best || (head.is_none() && at == *best),
                None => true,
            };
            for op in entries.iter().flat_map(|e| ops(&e.body)) {
                let command = match op {
                    Op::Begin { teams, rules, .. } if chosen => {
                        Command::RecordBegun { game: log.game, teams, rules: engine_rules(rules) }
                    }
                    Op::Summary { points, question } => {
                        if chosen {
                            self.games.insert(log.game, LiveGame { points, question });
                        }
                        continue;
                    }
                    Op::Roster { team, players } => Command::RecordPlayers { team, players },
                    Op::Final { points, tossups, protest, qbj } => {
                        Command::RecordFinal { game: log.game, log: id.clone(), teams, points, tossups, protest, qbj: Some(qbj) }
                    }
                    _ => continue,
                };
                let after = after.get_or_insert_with(|| self.history.clone());
                // The only refusal is players for a team that was deleted, and nobody needs those.
                if let Ok(Some(record)) = after.prepare(&command, Actor::Room, now()) {
                    after.commit(record.clone());
                    changes.push(record);
                }
            }
            if let Err(e) = self.store.add_entries(&log, &entries, &changes) {
                // Not saved, so not acknowledged. The room keeps it and tries again.
                self.note(e.to_string());
                return None;
            }
            if let Some(after) = after {
                self.history = after;
            }
            if chosen {
                self.scoring.insert(log.game, (at, id.clone()));
            }
            self.changed = true;
        }
        let (seq, hash) = entries.last().map(|e| (e.seq, e.hash.clone())).or(head).unwrap_or_default();
        Some(FromDirector::Ack { log: id, seq, hash })
    }

    fn note(&mut self, text: String) {
        if !self.notices.contains(&text) {
            self.notices.push(text);
        }
    }

    // ---- Telling people ----

    fn live(&self) -> Live {
        let online = |id: &str| self.talking.values().any(|t| t.device.as_deref() == Some(id));
        Live {
            games: self.games.clone(),
            devices: self
                .devices
                .iter()
                .filter(|d| d.allowed || online(&d.id))
                .map(|d| LiveDevice {
                    id: d.id.clone(),
                    name: d.name.clone(),
                    room: d.room,
                    connected: online(&d.id),
                    last_heard: self.heard.get(&d.id).copied(),
                    waiting: !d.allowed,
                })
                .collect(),
            notices: self.notices.clone(),
        }
    }

    fn tell_rooms(&mut self) {
        let live = self.live();
        for t in self.talking.values_mut().filter(|t| t.allowed) {
            let Some(d) = self.devices.iter().find(|d| Some(&d.id) == t.device.as_ref()) else { continue };
            let news = FromDirector::Room { room: rooms::state(self.history.state(), &live, d.room) };
            if t.told.as_ref() != Some(&news) {
                say(&t.conn, &news);
                t.told = Some(news);
            }
        }
    }

    fn tell_watchers(&mut self) {
        let live = self.live();
        let undo = self.history.undoable().map(|r| r.label.clone());
        let copied = (self.copied_at > 0).then_some(self.copied_at);
        let t = self.history.state();
        let mut made: Vec<(Watch, String)> = vec![];
        for w in self.watching.values() {
            if made.iter().any(|(k, _)| *k == w.watch) {
                continue;
            }
            let view = match w.watch.screen {
                Screen::Setup => serde_json::to_value(view::setup(t)),
                Screen::Run => serde_json::to_value(view::run(t, &live, w.watch.round)),
                Screen::Reports => serde_json::to_value(view::reports(t)),
                Screen::Rooms => serde_json::to_value(self.rooms_view(&live)),
            };
            let frame = serde_json::json!({ "screen": w.watch.screen, "undo": undo, "copied": copied, "view": view.unwrap_or_default() });
            made.push((w.watch.clone(), frame.to_string()));
        }
        for w in self.watching.values_mut() {
            if let Some((_, text)) = made.iter().find(|(k, _)| *k == w.watch) {
                if *text != w.last {
                    w.last = text.clone();
                    let _ = w.out.send(text.clone());
                }
            }
        }
    }

    fn rooms_view(&self, live: &Live) -> RoomsView {
        let t = self.history.state();
        RoomsView {
            name: t.name.clone(),
            address: self.reach.card.addresses.first().map(|a| format!("{a}:{}", self.reach.lan_port)),
            rooms: t
                .rooms
                .iter()
                .map(|r| RoomCard {
                    id: r.id,
                    name: r.name.clone(),
                    link: format!("{}#j={}", self.reach.scorer_url, self.card(r.id, "card").encode()),
                    devices: live
                        .devices
                        .iter()
                        .filter(|d| d.room == r.id)
                        .map(|d| RoomDevice {
                            id: d.id.clone(),
                            name: d.name.clone(),
                            connected: d.connected,
                            last_heard: d.last_heard.filter(|_| !d.connected),
                            waiting: d.waiting,
                        })
                        .collect(),
                })
                .collect(),
        }
    }

    fn room_secret(&self, room: RoomId, kind: &str) -> [u8; 16] {
        use sha2::{Digest, Sha256};
        let mut h = Sha256::new();
        h.update(&self.secret);
        h.update(format!("{kind}/{room}"));
        h.finalize()[..16].try_into().expect("a digest is longer than 16 bytes")
    }
    fn card(&self, room: RoomId, kind: &str) -> Card {
        Card { room, secret: self.room_secret(room, kind), ..self.reach.card.clone() }
    }

    /// Keep one copy as each round finishes, and one that is never far behind.
    fn back_up(&mut self) {
        let Some(dir) = self.backups.clone() else { return };
        let done: Vec<u32> = finished_rounds(&self.history).difference(&self.backed_up).copied().collect();
        for round in done {
            self.backed_up.insert(round);
            self.keep(&dir, &format!("After round {round}.qbst"));
        }
        if self.changed && now() - self.tried_at >= BACK_UP_MS {
            self.tried_at = now();
            if self.keep(&dir, "Latest.qbst") {
                (self.changed, self.copied_at) = (false, self.tried_at);
            }
        }
    }

    fn keep(&mut self, dir: &Path, name: &str) -> bool {
        let made = std::fs::create_dir_all(dir).map_err(|e| StoreError::Damaged(e.to_string()));
        match made.and_then(|()| self.store.back_up(&dir.join(name))) {
            Ok(()) => true,
            Err(e) => {
                self.note(format!("Director could not back up this tournament. {e}"));
                false
            }
        }
    }

    fn copy(&self) -> Result<Vec<u8>, String> {
        let file = std::env::temp_dir().join(format!("{}.qbst", qb_link::join::hex(&random::<8>())));
        let bytes = self.store.back_up(&file).map_err(|e| e.to_string()).and_then(|()| std::fs::read(&file).map_err(|e| e.to_string()));
        let _ = std::fs::remove_file(&file);
        bytes
    }
}

fn finished_rounds(h: &History) -> BTreeSet<u32> {
    let t = h.state();
    (1..=t.last_round()).filter(|r| t.round_done(*r)).collect()
}

fn engine_rules(r: RoomRules) -> Rules {
    Rules {
        tossups: r.tossups,
        tossup: r.tossup,
        power: r.power,
        super_power: r.super_power,
        neg: r.neg,
        bonuses: r.bonuses,
        bouncebacks: r.bouncebacks,
        bonus_parts: r.bonus_parts,
        bonus_part: r.bonus_part,
        overtime: r.overtime,
        overtime_bonuses: r.overtime_bonuses,
        lightning: r.lightning,
        players: r.players,
        timed: r.timed,
    }
}

/// Who is playing, by which rules, and when the attempt began.
fn begin(op: Op) -> Option<([u32; 2], RoomRules, u64)> {
    match op {
        Op::Begin { teams, rules, at } => Some((teams, rules, at)),
        _ => None,
    }
}

fn ops(body: &str) -> Vec<Op> {
    // One op this version cannot read must not hide the others.
    let list: Vec<serde_json::Value> = serde_json::from_str(body).unwrap_or_default();
    list.into_iter().filter_map(|v| serde_json::from_value(v).ok()).collect()
}

fn say(conn: &Conn, message: &FromDirector) {
    if let Ok(text) = serde_json::to_string(message) {
        conn.send(text);
    }
}

fn broken(e: StoreError) -> Refusal {
    Refusal::new(e.to_string())
}
