//! The one thread that owns a tournament.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::Arc;
use std::time::Duration;

use qb_engine::history::{Actor, MadeBy, Recorded};
use qb_engine::view::{self, Live, LiveCall, LiveDevice, LiveGame};
use qb_engine::{Command, History, HoldReason, Refusal, RoomId};
use qb_link::address::Named;
use qb_link::direct::{squeeze, DIRECTING};
use qb_link::join::Card;
use qb_link::proto::{fits, FromDirector, FromScorer, Head, Left, Op, Refused, RoomRules, RoomState, SendTo, WireEntry, VERSION};
use qb_link::room_link::{self, RoomCopy};
use qb_link::routes::mailbox::{MailboxStatus, Place, Slot, Slots};
use qb_link::routes::{Conn, Incoming};
use qb_link::seal::Seal;
use qb_link::staff::{StaffState, STAFF};
use qb_link::sync::{judge, Verdict};
use qb_store::{Device, Entry, Log, Store, StoreError};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tokio::sync::mpsc::{UnboundedReceiver, UnboundedSender};
use tokio::sync::{oneshot, watch};

use crate::asks::{Asks, Codes, LetIn};
use crate::awake::Awake;
use crate::directing::{Access, Pages};
use crate::elsewhere::{self, Copied, Copier, Job, SecondPlace};
use crate::host::{self, Computer, HeirView, Host, HostView, Knock};
use crate::import::{ImportFile, Imported};
use crate::links::Links;
use crate::live::{self, Feed, LiveStatus, LiveView};
use crate::messages::{self, Messages};
use crate::rooms::{self, Connect, OwnMailbox, RoomCard, RoomCopyLink, RoomDevice, RoomsView, Way, Ways};
use crate::staff::{StaffChange, Staffing};
use crate::web::host;
use crate::{now, random};

/// While anything is changing, the latest copy is never older than this.
const BACK_UP_MS: i64 = 60_000;
/// The second place gets each round as it finishes, and otherwise this often. An online folder has to upload
/// the whole file each time.
const ELSEWHERE_MS: i64 = 5 * 60_000;
/// How long to say that a room could not connect, if it never does.
const MISFIT_MS: i64 = 15 * 60_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
#[serde(rename_all = "kebab-case")]
pub enum Screen {
    Setup,
    Run,
    Reports,
    Rooms,
    Desk,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct Watch {
    pub screen: Screen,
    /// For Run: look at this round instead of the current one.
    pub round: Option<u32>,
}

pub type Answer = Result<(), Refusal>;

/// What comes with something a person directing asks for.
#[derive(Debug, Clone, Default)]
pub struct Sent {
    /// Who, if they are not at this computer.
    pub by: Option<MadeBy>,
    /// How much of the tournament their screen had seen. `None` to do it whatever has changed.
    pub seen: Option<u64>,
}

/// The change that Undo would take back.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct UndoView {
    pub seq: u64,
    pub label: String,
    /// Whoever is looking made it, on this device.
    pub mine: bool,
    /// Who made it, if it was not made at the computer that runs the tournament.
    pub by: Option<String>,
}

/// Files that hold the whole tournament for another program.
#[derive(Debug, Clone, Copy, serde::Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Export {
    Qbj,
    Yft,
}

pub enum Msg {
    Link(Incoming),
    Do { id: String, command: Command, sent: Sent, reply: oneshot::Sender<Answer> },
    /// Take back the latest change, if that is still the one numbered `seq`.
    Undo { id: String, seq: u64, by: Option<MadeBy>, reply: oneshot::Sender<Answer> },
    /// The whole tournament as a file for other programs.
    /// One division of it, when there are some: these files hold one field.
    Export { kind: Export, division: Option<u32>, reply: oneshot::Sender<serde_json::Value> },
    /// Let a waiting device in, or send any device away.
    Device { id: String, allow: bool, reply: oneshot::Sender<Answer> },
    /// `device` is the one looking, if it is not this computer.
    Watch { watcher: u64, watch: Watch, device: Option<String>, out: UnboundedSender<String> },
    Unwatch { watcher: u64 },
    /// The link a typed address leads to, by room. These always ask the director first.
    TypedRooms { reply: oneshot::Sender<Vec<(String, String)>> },
    /// Turn the internet mailbox on or off for this tournament.
    UseMailbox { on: bool, reply: oneshot::Sender<Answer> },
    /// How a copy of the mailbox is doing: the director's own, or the one QBSheet hosts.
    Mailbox { own: bool, status: MailboxStatus },
    /// Also use a copy of the mailbox that the director deployed, or stop using it.
    OwnMailbox { own: Option<Own>, reply: oneshot::Sender<Answer> },
    UseLive { saved: live::Saved, reply: oneshot::Sender<Answer> },
    /// Turning it on for the first time makes a page on the copy QBSheet runs.
    ShowLive { on: bool, reply: oneshot::Sender<Answer> },
    /// Go from the director's own copy to the one QBSheet runs.
    HostedLive { reply: oneshot::Sender<Answer> },
    /// Change what the page shows.
    LiveShows { change: live::LiveChange, reply: oneshot::Sender<Answer> },
    Live(live::News),
    /// How one room keeps score, or every room.
    KeepScore { room: Option<RoomId>, way: Way, reply: oneshot::Sender<Answer> },
    /// One game's scoresheet, to type into. `None` if the game is gone or has no teams yet.
    Sheet { game: u32, reply: oneshot::Sender<Option<qb_engine::sheet::SheetView>> },
    /// What a format somebody is building would be like, without choosing it.
    TryFormat { division: Option<u32>, shape: qb_engine::plan::Shape, reply: oneshot::Sender<Result<qb_engine::plan::Offer, String>> },
    /// How rooms that use QBSheet connect.
    Connect { how: Connect, reply: oneshot::Sender<Answer> },
    /// The director is done with the choices on the Rooms screen, or wants to see them again.
    Settled { settled: bool, reply: oneshot::Sender<Answer> },
    /// The director copied these rooms' links, so somebody has them.
    /// Each comes with the time the link says it last changed.
    GaveLinks { rooms: Vec<(RoomId, i64)>, reply: oneshot::Sender<Answer> },
    /// Read one file of results. The answer says what became of each game in it.
    Import { file: ImportFile, reply: oneshot::Sender<Vec<Imported>> },
    /// The director answered a room's call: on the way, or dealt with.
    AnswerCall { room: RoomId, coming: bool, reply: oneshot::Sender<Answer> },
    /// Tell one room something, or every room.
    Tell { text: String, room: Option<RoomId>, reply: oneshot::Sender<Answer> },
    TakeBack { at: i64, reply: oneshot::Sender<Answer> },
    /// Also keep copies there, or stop.
    Elsewhere { place: Option<elsewhere::Place>, reply: oneshot::Sender<Answer> },
    Copied(Copied),
    /// Where rooms should send files when they cannot connect.
    SendTo { to: SendTo, reply: oneshot::Sender<Answer> },
    /// What staff devices may do, and which may let others in.
    Staff { change: StaffChange, reply: oneshot::Sender<Answer> },
    /// The whole tournament as one file, to keep somewhere else.
    Copy { reply: oneshot::Sender<Result<Vec<u8>, String>> },
    /// This tournament was just opened from such a file.
    Restored { reply: oneshot::Sender<Answer> },
    /// Run the tournament on this computer from now on. `after` is the number of the one handing it over.
    RunHere { after: u64, reply: oneshot::Sender<Answer> },
    /// What it takes to ask the computer that runs it. `None` if this one cannot use the internet.
    HowToAsk { reply: oneshot::Sender<Option<Knock>> },
    /// The director's answer to a computer that asked to take over.
    AnswerHeir { yes: bool, reply: oneshot::Sender<Answer> },
    Tick,
    Stop,
}

/// The tournament's thread stopped on a fault.
#[derive(Debug)]
pub struct Crashed {
    /// The room's message it was reading, named so that the same one is known when it is sent again.
    pub message: Option<String>,
}

/// A device sends the same game again with whatever has happened since, so a game is known by its log.
fn known_as(msg: &Msg) -> Option<String> {
    let Msg::Link(Incoming::Text(_, text)) = msg else { return None };
    Some(match serde_json::from_str(text) {
        Ok(FromScorer::Push { log, .. }) => format!("game {log}"),
        _ => qb_link::join::hex(&Sha256::digest(text)),
    })
}

/// What a room card is made from. The room and secret are filled in per room.
pub struct Reach {
    pub card: Card,
    pub lan_port: u16,
    pub scorer_url: String,
}

pub(crate) struct Talking {
    pub(crate) conn: Conn,
    pub(crate) device: Option<String>,
    pub(crate) allowed: bool,
    heard: i64,
    told: Option<(RoomState, Option<String>)>,
    told_staff: Option<StaffState>,
}

/// Where a view goes.
pub(crate) enum Out {
    Window(UnboundedSender<String>),
    /// A device that somebody directs from. `sent` is when it last got this view, and `seq` the last change in that.
    Away { conn: Conn, view: u32, sent: i64, seq: u64 },
}

pub(crate) struct Watching {
    pub(crate) watch: Watch,
    pub(crate) device: Option<String>,
    pub(crate) out: Out,
    pub(crate) last: String,
}

/// A device somewhere else gets a view at most this often, and one in which only live scores moved less often. Its
/// owner may be paying for the data.
const AWAY_MS: i64 = 1000;
const AWAY_SCORES_MS: i64 = 3000;

/// As many as the mailbox keeps for one tournament.
const MAX_CODES: usize = 200;

fn slots_place(s: &watch::Sender<Slots>) -> Place {
    s.borrow().place.clone()
}

/// The director's own copy of the mailbox.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Own {
    pub origin: String,
    pub secret: String,
}
impl Own {
    fn place(&self) -> Place {
        Place { url: self.origin.replacen("http", "ws", 1), secret: Some(self.secret.clone()) }
    }
}

/// The internet mailbox, as the tournament sees it. Both copies hold the same things, so either is enough.
/// That is what makes it safe to put one in the same Cloudflare account as QBSheet Live, whose visitors can
/// use up that account's allowance for the day.
struct Post {
    /// The one QBSheet hosts, then the director's own.
    slots: [watch::Sender<Slots>; 2],
    own: Option<Own>,
    on: bool,
    turn: u32,
    /// See [`Slots::decided`].
    decided: u32,
    status: [MailboxStatus; 2],
    /// What was last left for each room.
    left: BTreeMap<RoomId, (LeftState, [Slot; 2])>,
}

type LeftState = (RoomState, Option<StaffState>);

/// QBSheet Live, as the tournament sees it. See [`live`] for why it is only a slot.
struct Page {
    feed: watch::Sender<Feed>,
    saved: Option<live::Saved>,
    status: LiveStatus,
    /// The director's own copy is older than this Director.
    old: bool,
    /// The copy QBSheet runs. `None` leaves only a director's own.
    url: Option<String>,
}

/// The second place for copies. See [`crate::elsewhere`].
struct Second {
    copier: Copier,
    /// The tournament's folder there.
    folder: String,
    place: Option<elsewhere::Place>,
    /// Something here is newer than the copy there.
    due: bool,
    tried_at: i64,
    copied_at: Option<i64>,
    trouble: Option<String>,
}

/// Another computer that is waiting for an answer.
struct Heir {
    conn: Conn,
    name: String,
    behind: u32,
}

/// What a tournament answers to on the network, while this computer runs it.
type Announce = Box<dyn Fn() -> Option<Named> + Send>;

/// What became of entries a device offered.
#[derive(Clone, Copy)]
pub(crate) enum By {
    /// A file the director imported.
    File,
    /// A device, about a game it was given.
    Room,
    /// A device, about a game it was never given. Only its final counts, once the director says so.
    Outside,
}

pub(crate) enum Taken {
    /// Everything up to here is on the disk.
    Upto { seq: u64, hash: String },
    Fork(u64),
    Broken,
    NotSaved(String),
}

pub struct Core {
    pub(crate) store: Store,
    pub(crate) history: History,
    pub(crate) devices: Vec<Device>,
    heard: HashMap<String, i64>,
    games: BTreeMap<u32, LiveGame>,
    /// For each game, when its latest attempt began and that attempt's log. Its score is on screen, and
    /// a spare device carries it on.
    scoring: HashMap<u32, (u64, String)>,
    notices: Vec<String>,
    pub(crate) talking: HashMap<u64, Talking>,
    pub(crate) watching: HashMap<u64, Watching>,
    /// Who may direct from another device, and the places of those connected now, by connection.
    pub(crate) access: Access,
    pub(crate) directing: HashMap<u64, u32>,
    pub(crate) ui: Option<PathBuf>,
    pub(crate) pages: Option<Pages>,
    /// For the one thing a device asks for that needs the internet.
    pub(crate) net: Option<tokio::runtime::Handle>,
    pub(crate) reach: Reach,
    secret: Vec<u8>,
    backups: Option<PathBuf>,
    /// Rounds that have a copy of their own.
    backed_up: BTreeSet<u32>,
    pub(crate) changed: bool,
    tried_at: i64,
    /// When the latest copy was made, as the Run screen shows it.
    copied_at: i64,
    ticks: u64,
    post: Option<Post>,
    page: Option<Page>,
    pub(crate) ways: Ways,
    pub(crate) staffing: Staffing,
    /// Names that waiting devices typed.
    pub(crate) claimed: HashMap<String, String>,
    send: SendTo,
    codes: Codes,
    links: Links,
    asks: Asks,
    /// Rooms that asked for the director. Kept in the file, because the rooms do not ask again.
    pub(crate) calls: Vec<LiveCall>,
    messages: Messages,
    second: Option<Second>,
    /// Rooms whose Scorer cannot work with this Director, when they last tried, and whether Director is the
    /// one that is out of date.
    misfits: BTreeMap<RoomId, (i64, bool)>,
    /// Devices waiting to be let in that left scores in the mailbox. They may be switched off.
    left_behind: HashSet<String>,
    awake: Awake,
    /// How many devices are connected, for the window to ask about before it quits.
    pub connected: Arc<AtomicU32>,
    /// Whether QBSheet Live is being updated, for the same question.
    pub on_live: Arc<AtomicBool>,
    /// Every game each device has been told about. It keeps them after the game or the device moves.
    given: BTreeMap<String, BTreeSet<u32>>,
    /// Logs about games their device was never given.
    outside: BTreeSet<String>,
    /// This computer. Without it, whoever has the file runs the tournament.
    computer: Option<Computer>,
    host: Host,
    /// Messages that have crashed this thread before. They are not read again.
    set_aside: HashSet<String>,
    /// Connections from computers that may ask to take over.
    heirs: HashMap<u64, Conn>,
    heir: Option<Heir>,
    announce: Option<Announce>,
    named: Option<Named>,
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
        let outside: BTreeSet<String> = store.fact("outside")?.and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        let given = store.fact("given")?.and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        // Logs come in the order they first arrived, which settles attempts that began at the same time.
        for log in store.logs()?.into_iter().filter(|l| !l.device.is_empty() && !outside.contains(&l.id)) {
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
        let ways = store.fact("ways")?.and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        let staffing = store.fact("staff")?.and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        let send = store.fact("send-to")?.and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        let codes = store.fact("codes")?.and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        let links = store.fact("links")?.and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        let calls = store.fact("calls")?.and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        let messages = store.fact("messages")?.and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        let access = store.fact("directing")?.and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        let devices = store.devices()?;
        let host = store.fact("host")?.and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        let mut core = Core {
            computer: None,
            host,
            set_aside: HashSet::new(),
            heirs: HashMap::new(),
            heir: None,
            announce: None,
            named: None,
            store,
            history,
            devices,
            heard: HashMap::new(),
            games,
            scoring,
            notices: vec![],
            talking: HashMap::new(),
            watching: HashMap::new(),
            access,
            directing: HashMap::new(),
            ui: None,
            pages: None,
            net: None,
            reach,
            secret,
            backups,
            backed_up,
            changed: false,
            tried_at: 0,
            copied_at: 0,
            ticks: 0,
            post: None,
            page: None,
            ways,
            staffing,
            claimed: HashMap::new(),
            send,
            codes,
            links,
            asks: Asks::default(),
            calls,
            messages,
            second: None,
            misfits: BTreeMap::new(),
            left_behind: HashSet::new(),
            awake: Awake::default(),
            connected: Arc::default(),
            on_live: Arc::default(),
            given,
            outside,
        };
        core.note_given();
        Ok(core)
    }

    fn note_given(&mut self) {
        let mut grew = false;
        for d in self.devices.iter().filter(|d| d.allowed) {
            let had = self.given.entry(d.id.clone()).or_default();
            for g in self.history.state().games.iter().filter(|g| g.room == Some(d.room)) {
                grew |= had.insert(g.id);
            }
        }
        if grew {
            if let Err(e) = self.store.set_fact("given", &serde_json::to_vec(&self.given).unwrap_or_default()) {
                self.note(e.to_string());
            }
        }
    }

    /// Whether a game is this device's to score: it is in the device's room, or was when the device was told.
    pub(crate) fn may_score(&self, device: &str, game: u32) -> bool {
        let room = self.devices.iter().find(|d| d.id == device).map(|d| d.room);
        self.given.get(device).is_some_and(|games| games.contains(&game))
            || room.is_some_and(|r| self.history.state().game(game).is_some_and(|g| g.room == Some(r)))
    }

    /// Say which computer this is. A new tournament is its own, and one last run elsewhere waits to be asked for.
    pub fn with_computer(mut self, computer: Computer) -> Core {
        if self.host.computer.is_empty() {
            self.host = Host::claim(Some(&computer), self.host.term);
            if let Err(e) = self.store.set_fact("host", &serde_json::to_vec(&self.host).unwrap_or_default()) {
                self.note(e.to_string());
            }
        }
        self.computer = Some(computer);
        self
    }

    /// Where the window's pages are, for devices somewhere else.
    pub fn with_ui(mut self, ui: Option<PathBuf>) -> Core {
        self.ui = ui;
        self.net = tokio::runtime::Handle::try_current().ok();
        self
    }

    /// Answer to the tournament's name on the network whenever this computer runs it.
    pub fn with_announce(mut self, announce: Announce) -> Core {
        self.named = self.hosting().then(&announce).flatten();
        self.announce = Some(announce);
        self
    }

    /// Whether rooms talk to this computer.
    fn hosting(&self) -> bool {
        self.host.is_here(self.computer.as_ref())
    }

    pub(crate) fn running(&self) -> Answer {
        if self.hosting() {
            Ok(())
        } else {
            Err(Refusal::new("This computer is not running the tournament. Press Run it here first."))
        }
    }

    fn keep_host(&mut self, host: Host) -> Answer {
        self.store.set_fact("host", &serde_json::to_vec(&host).unwrap_or_default()).map_err(broken)?;
        self.host = host;
        self.changed = true;
        Ok(())
    }

    /// Another computer, with this newer number, runs the tournament.
    fn moved(&mut self, term: u64) {
        if term <= self.host.term.max(self.host.seen) {
            return;
        }
        let was = self.hosting();
        if let Err(no) = self.keep_host(Host { seen: term, ..self.host.clone() }) {
            // Stand down anyway, because two computers running it is the worse outcome.
            self.note(no.message);
            self.host.seen = term;
        }
        if was {
            for t in self.talking.values_mut() {
                say(&t.conn, &FromDirector::No { why: Refused::Moved, v: None });
                (t.device, t.allowed, t.told) = (None, false, None);
            }
            for conn in self.directing.keys().copied().collect::<Vec<_>>() {
                self.stop_showing(conn);
            }
            self.asks.end_all();
            (self.heir, self.named) = (None, None);
        }
    }

    fn take_over(&mut self, after: u64) -> Answer {
        let newest = after.max(self.host.term).max(self.host.seen);
        self.keep_host(Host::claim(self.computer.as_ref(), newest))?;
        self.named = self.announce.as_ref().and_then(|a| a());
        self.tried_at = 0;
        if let Some(post) = &mut self.post {
            post.turn += 1;
            post.left.clear();
        }
        if let Some(s) = &mut self.second {
            s.due = s.place.is_some();
        }
        Ok(())
    }

    /// What a request to take over is sealed with. Only a computer with this file can make it.
    pub fn takeover_seal(&self) -> Seal {
        use sha2::{Digest, Sha256};
        let mut h = Sha256::new();
        h.update(&self.secret);
        h.update("takeover");
        Seal::new(&h.finalize()[..16].try_into().expect("a digest is longer than 16 bytes"))
    }

    fn how_to_ask(&self) -> Option<Knock> {
        let post = self.post.as_ref()?;
        let token = String::from_utf8(self.store.fact("mailbox-token").ok()??).ok()?;
        let own = post.own.as_ref().map(Own::place);
        let places = own.into_iter().chain([slots_place(&post.slots[0])]).collect();
        let changed = self.history.records().iter().rev().find(|r| r.actor == Actor::Director).map_or(0, |r| r.at);
        let name = self.computer.as_ref().map(|c| c.name.clone()).unwrap_or_default();
        let ask = serde_json::to_string(&host::Ask { name, changed }).ok()?;
        Some(Knock { places, token, seal: self.takeover_seal(), ask })
    }

    fn hear_heir(&mut self, id: u64, text: &str) {
        let Some(conn) = self.heirs.get(&id).cloned() else { return };
        let Ok(asked) = serde_json::from_str::<host::Ask>(text) else { return conn.close() };
        if !self.hosting() {
            return conn.close();
        }
        let mine = self.history.records().iter().filter(|r| r.actor == Actor::Director && r.at > asked.changed);
        let behind = mine.count() as u32;
        self.heir = Some(Heir { conn, name: clip(&asked.name, 40), behind });
    }

    fn answer_heir(&mut self, yes: bool) -> Answer {
        let Some(heir) = self.heir.take() else { return Err(Refusal::new("That computer stopped asking.")) };
        heir.conn.send(serde_json::to_string(&host::Said { yes, term: self.host.term }).unwrap_or_default());
        if yes {
            self.moved(self.host.term.saturating_add(1));
        }
        Ok(())
    }

    fn host_view(&self) -> HostView {
        let here = self.hosting();
        let elsewhere = self.computer.as_ref().is_some_and(|c| c.id != self.host.computer);
        HostView {
            here,
            last: (!here && elsewhere && self.host.seen <= self.host.term).then(|| self.host.name.clone()),
            asking: self.heir.as_ref().map(|h| HeirView { name: h.name.clone(), behind: h.behind }),
        }
    }

    /// Keep each room's state in the internet mailbox. On unless the director turned it off. `slots` are
    /// for the copy QBSheet hosts, then for the director's own.
    pub fn with_mailbox(mut self, slots: [watch::Sender<Slots>; 2]) -> Result<Core, StoreError> {
        let on = self.store.fact("mailbox")?.as_deref() != Some(b"off");
        let own = self.store.fact("mailbox-own")?.and_then(|b| serde_json::from_slice(&b).ok());
        self.post = Some(Post { slots, own, on, turn: 0, decided: 0, status: [MailboxStatus::Off; 2], left: BTreeMap::new() });
        self.leave_state();
        Ok(self)
    }

    /// Give QBSheet Live the public facts, if the director set it up.
    pub fn with_live(mut self, feed: watch::Sender<Feed>, url: Option<String>) -> Result<Core, StoreError> {
        let saved = self.store.fact("live")?.and_then(|b| serde_json::from_slice(&b).ok());
        self.page = Some(Page { feed, saved, status: LiveStatus::Off, old: false, url });
        self.feed_live();
        Ok(self)
    }

    /// Be able to keep copies in a second place, and start now if the director has chosen one.
    pub fn with_second(mut self, copier: Copier, folder: String, place: Option<elsewhere::Place>) -> Core {
        // What is there may be from before this computer last changed anything.
        let due = place.is_some();
        self.changed |= due;
        self.second = Some(Second { copier, folder, place, due, tried_at: 0, copied_at: None, trouble: None });
        self
    }

    pub fn with_set_aside(mut self, set_aside: HashSet<String>) -> Core {
        self.set_aside = set_aside;
        self
    }

    /// Work until told to stop. A crash is caught, so that the hub can open the tournament again. The file is
    /// closed by the time this returns either way.
    pub fn run(mut self, mut inbox: UnboundedReceiver<Msg>) -> Result<(), Crashed> {
        let mut doing = None;
        catch_unwind(AssertUnwindSafe(|| self.work(&mut inbox, &mut doing))).map_err(|_| Crashed { message: doing })
    }

    /// `doing` names the room's message being read, for [`Crashed`].
    fn work(&mut self, inbox: &mut UnboundedReceiver<Msg>, doing: &mut Option<String>) {
        while let Some(first) = inbox.blocking_recv() {
            // Handle everything that is waiting before redrawing, so a burst costs one update.
            let mut next = Some(first);
            let mut handled = 0;
            while let Some(msg) = next {
                if matches!(msg, Msg::Stop) {
                    self.tried_at = 0;
                    self.back_up();
                    self.copy_elsewhere(true);
                    if let Some(s) = self.second.take() {
                        s.copier.finish(Duration::from_secs(5));
                    }
                    return;
                }
                *doing = known_as(&msg);
                if doing.as_ref().is_some_and(|m| self.set_aside.contains(m)) {
                    self.leave_out(&msg);
                } else {
                    #[cfg(test)]
                    if matches!(&msg, Msg::Link(Incoming::Text(_, text)) if text.contains("crash-for-a-test")) {
                        panic!("a test asked for this");
                    }
                    self.handle(msg);
                }
                *doing = None;
                handled += 1;
                next = if handled < 200 { inbox.try_recv().ok() } else { None };
            }
            self.note_given();
            self.tell_rooms();
            self.check_links();
            self.leave_state();
            self.feed_live();
            self.tell_watchers();
            self.back_up();
            self.copy_elsewhere(false);
        }
    }

    /// Say which score has to be typed in, because its message is not being read.
    fn leave_out(&mut self, msg: &Msg) {
        let Msg::Link(Incoming::Text(_, text)) = msg else { return };
        let state = self.history.state();
        let place = match serde_json::from_str(text) {
            Ok(FromScorer::Push { game, .. }) => {
                state.game(game).and_then(|g| Some(format!("{}, round {}", state.room(g.room?)?.name, g.round)))
            }
            _ => None,
        };
        self.note(match place {
            Some(place) => format!("Director cannot read the score from {place}. Enter it by hand."),
            None => "Director cannot read what one room is sending. Check that its score arrives.".into(),
        });
    }

    pub(crate) fn handle(&mut self, msg: Msg) {
        match msg {
            Msg::Link(Incoming::Open(conn)) => {
                self.talking.insert(conn.id, Talking { conn, device: None, allowed: false, heard: now(), told: None, told_staff: None });
            }
            Msg::Link(Incoming::Asked(conn, _)) if !self.hosting() => conn.close(),
            Msg::Link(Incoming::Asked(conn, code)) => {
                let on = self.post.as_ref().is_some_and(|p| p.on);
                let room = self.codes.room(&code).filter(|r| on && self.is_place(*r));
                self.asks.open(conn, code, room, now());
            }
            Msg::Link(Incoming::Codes { codes, taken }) => self.settle_codes(&codes, &taken),
            Msg::Link(Incoming::Moved { term }) => self.moved(term),
            Msg::Link(Incoming::Heir(conn)) => {
                self.heirs.insert(conn.id, conn);
            }
            Msg::Link(Incoming::Closed(id)) => {
                self.talking.remove(&id);
                self.stop_showing(id);
                self.asks.close(id);
                self.heirs.remove(&id);
                self.heir.take_if(|h| h.conn.id == id);
            }
            Msg::Link(Incoming::Text(id, text)) if self.heirs.contains_key(&id) => self.hear_heir(id, &text),
            Msg::Link(Incoming::Text(id, text)) => match self.asks.hear(id, &text, now()) {
                None => self.hear(id, &text),
                Some(Some(new)) => {
                    // If it could not be saved, the device asks again the way a scanned one does.
                    let _ = self.let_in(new);
                    self.asks.done(id);
                }
                Some(None) => {}
            },
            Msg::Do { id, command, sent, reply } => {
                let _ = reply.send(self.act(&id, &command, sent));
            }
            Msg::Undo { id, seq, by, reply } => {
                let _ = reply.send(self.undo(&id, seq, by));
            }
            Msg::Export { kind, division, reply } => {
                let t = self.history.state().named_field(division);
                let _ = reply.send(match kind {
                    Export::Qbj => view::qbj(&t),
                    Export::Yft => view::yft(&t),
                });
            }
            Msg::Sheet { game, reply } => {
                let _ = reply.send(qb_engine::sheet::sheet(self.history.state(), game));
            }
            Msg::TryFormat { division, shape, reply } => {
                let _ = reply.send(qb_engine::view::try_format(self.history.state(), division, &shape));
            }
            Msg::Device { id, allow, reply } => {
                let _ = reply.send(self.decide_device(&id, allow));
            }
            Msg::Watch { watcher, watch, device, out } => {
                self.watching.insert(watcher, Watching { watch, device, out: Out::Window(out), last: String::new() });
            }
            Msg::Unwatch { watcher } => {
                self.watching.remove(&watcher);
            }
            Msg::TypedRooms { reply } => {
                let rooms = self.history.state().rooms.iter().filter(|_| self.hosting());
                let staff = self.hosting().then(|| ("Check-in and other jobs".to_string(), STAFF));
                let rooms = rooms.map(|r| (r.name.clone(), r.id)).chain(staff);
                let _ = reply.send(rooms.map(|(name, id)| (name, self.card(id, "typed").encode())).collect());
            }
            Msg::UseMailbox { on, reply } => {
                let _ = reply.send(self.use_mailbox(on));
            }
            Msg::Mailbox { own, status } => {
                if let Some(p) = &mut self.post {
                    p.status[usize::from(own)] = status;
                }
            }
            Msg::OwnMailbox { own, reply } => {
                let _ = reply.send(self.own_mailbox(own));
            }
            Msg::UseLive { saved, reply } => {
                let _ = reply.send(self.save_live(saved));
            }
            Msg::ShowLive { on, reply } => {
                let _ = reply.send(match self.page.as_ref().and_then(|p| p.saved.clone()) {
                    Some(s) => self.save_live(live::Saved { on, ..s }),
                    None if on => self.hosted_live(),
                    None => Ok(()),
                });
            }
            Msg::HostedLive { reply } => {
                let _ = reply.send(self.hosted_live());
            }
            Msg::LiveShows { change, reply } => {
                let _ = reply.send(match self.page.as_ref().and_then(|p| p.saved.clone()) {
                    Some(mut s) => match s.shows.change(change, self.history.state(), now()) {
                        Ok(()) => self.save_live(s),
                        Err(why) => Err(Refusal::new(why)),
                    },
                    None => Err(Refusal::new("Turn on QBSheet Live first.")),
                });
            }
            Msg::KeepScore { room, way, reply } => {
                let mut ways = self.ways.clone();
                ways.set(room, way);
                let _ = reply.send(self.keep_ways(ways));
            }
            Msg::Connect { how, reply } => {
                let _ = reply.send(self.connect(how));
            }
            Msg::Settled { settled, reply } => {
                let _ = reply.send(self.keep_ways(Ways { settled, ..self.ways.clone() }));
            }
            Msg::GaveLinks { rooms, reply } => {
                for (room, at) in rooms {
                    self.links.give(room, at);
                }
                let _ = reply.send(self.keep_links());
            }
            Msg::Import { file, reply } => {
                let _ = reply.send(self.import(file));
            }
            Msg::AnswerCall { room, coming, reply } => {
                let _ = reply.send(self.answer_call(room, coming, None));
            }
            Msg::Tell { text, room, reply } => {
                let _ = reply.send(self.tell(&text, room));
            }
            Msg::TakeBack { at, reply } => {
                let mut left = self.messages.clone();
                let _ = reply.send(if left.take_back(at) { self.keep_messages(left) } else { Ok(()) });
            }
            Msg::Elsewhere { place, reply } => {
                let _ = reply.send(match &mut self.second {
                    Some(s) => {
                        (s.due, s.tried_at, s.copied_at, s.trouble) = (place.is_some(), 0, None, None);
                        s.place = place;
                        // Make a fresh copy to send there, rather than wait for the next change.
                        (self.changed, self.tried_at) = (true, 0);
                        Ok(())
                    }
                    None => Err(Refusal::new("Director could not start making copies. Close it and open it again.")),
                });
            }
            Msg::Copied(Copied { to, at, result }) => {
                // The director may have chosen somewhere else since.
                if let Some(s) = self.second.as_mut().filter(|s| s.place.as_ref() == Some(&to)) {
                    match result {
                        Ok(()) => (s.copied_at, s.trouble) = (s.copied_at.max(Some(at)), None),
                        Err(why) => (s.due, s.trouble) = (true, Some(why)),
                    }
                }
            }
            Msg::SendTo { to, reply } => {
                let saved = self.store.set_fact("send-to", &serde_json::to_vec(&to).unwrap_or_default());
                if saved.is_ok() {
                    self.send = to;
                    self.changed = true;
                }
                let _ = reply.send(saved.map_err(broken));
            }
            Msg::Live(news) => {
                if let Some(p) = &mut self.page {
                    match news {
                        live::News::Status(status) => p.status = status,
                        live::News::Old(old) => p.old = old,
                    }
                }
            }
            Msg::Staff { change, reply } => {
                let _ = reply.send(self.change_staffing(change));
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
            Msg::RunHere { after, reply } => {
                let _ = reply.send(self.take_over(after));
            }
            Msg::HowToAsk { reply } => {
                let _ = reply.send(self.how_to_ask());
            }
            Msg::AnswerHeir { yes, reply } => {
                let _ = reply.send(self.answer_heir(yes));
            }
            Msg::Tick => {
                let late: Vec<u64> =
                    self.talking.iter().filter(|(_, t)| now() - t.heard > t.conn.quiet).map(|(id, _)| *id).collect();
                for id in late {
                    if let Some(t) = self.talking.remove(&id) {
                        t.conn.close();
                    }
                    self.stop_showing(id);
                }
                self.drop_unused_codes();
                self.asks.tick(now());
                let connected = (self.talking.values().filter(|t| t.allowed).count() + self.directing.len()) as u32;
                self.connected.store(connected, Ordering::Relaxed);
                let live = self.updates_live();
                self.on_live.store(live, Ordering::Relaxed);
                self.awake.tick(connected > 0, live);
                self.ticks += 1;
                if self.ticks.is_multiple_of(5) {
                    self.reach.card.addresses = qb_link::address::local();
                }
            }
            Msg::Stop => {}
        }
    }

    // ---- The director ----

    pub(crate) fn act(&mut self, id: &str, command: &Command, sent: Sent) -> Answer {
        self.running()?;
        if self.store.has_command(id).map_err(broken)? {
            return Ok(());
        }
        let Some(record) = self.history.prepare(command, Actor::Director, now())? else { return Ok(()) };
        let device = sent.by.as_ref().map(|b| b.device.as_str());
        if let Some(newer) = sent.seen.and_then(|seen| self.history.changed_since(seen, device, command)) {
            let what = match (newer.actor, &newer.by) {
                (Actor::Room, _) => format!("This happened after it was on your screen: {}.", newer.label),
                (_, Some(by)) => format!("{} did this after it was on your screen: {}.", by.name, newer.label),
                _ => format!("Somebody at the director’s computer did this after it was on your screen: {}.", newer.label),
            };
            return Err(Refusal::too_old(what, self.history.last_seq()));
        }
        self.save(Recorded { by: sent.by, ..record }, Some(id))
    }

    /// `seq` is what the button said it would take back. Another change since then is not that one.
    pub(crate) fn undo(&mut self, id: &str, seq: u64, by: Option<MadeBy>) -> Answer {
        self.running()?;
        if self.store.has_command(id).map_err(broken)? {
            return Ok(());
        }
        match self.history.undoable() {
            Some(latest) if latest.seq != seq => {
                return Err(Refusal::new(format!("Nothing was undone. The latest change is now “{}”.", latest.label)));
            }
            _ => {}
        }
        let record = self.history.prepare_undo(now())?;
        self.save(Recorded { by, ..record }, Some(id))
    }

    /// `who` is on the way, if that is not somebody at this computer.
    pub(crate) fn answer_call(&mut self, room: RoomId, coming: bool, who: Option<String>) -> Answer {
        let mut calls = self.calls.clone();
        if coming {
            calls.iter_mut().filter(|c| c.room == room).for_each(|c| (c.coming, c.who) = (true, who.clone()));
        } else {
            calls.retain(|c| c.room != room);
        }
        self.keep_calls(calls)
    }

    fn undo_view(&self, device: Option<&str>) -> Option<UndoView> {
        let r = self.history.undoable()?;
        Some(UndoView {
            seq: r.seq,
            label: r.label.clone(),
            mine: r.by.as_ref().map(|b| b.device.as_str()) == device,
            by: r.by.as_ref().map(|b| b.name.clone()),
        })
    }

    pub(crate) fn save(&mut self, record: Recorded, command: Option<&str>) -> Answer {
        self.store.add_event(&record, command).map_err(broken)?;
        let desk = self.history.state().desk.clone();
        self.history.commit(record);
        self.changed = true;
        self.mark_desk(&desk);
        Ok(())
    }

    pub(crate) fn decide_device(&mut self, id: &str, allow: bool) -> Answer {
        let mut asks = std::mem::take(&mut self.asks);
        let decided = asks.decide(id, allow, |room| self.card(room, "card"), now());
        self.asks = asks;
        if let Some(there) = decided {
            return if there { Ok(()) } else { Err(Refusal::new("That device stopped asking.")) };
        }
        let Some(at) = self.devices.iter().position(|d| d.id == id) else {
            return Err(Refusal::new("That device is gone."));
        };
        // Not being let into a room is no reason to send somebody away who helps here.
        let back = !allow && !self.devices[at].allowed && self.devices[at].room != STAFF && self.is_staff(id);
        if allow || back {
            self.devices[at].allowed = true;
            if back {
                self.devices[at].room = STAFF;
            }
            self.store.save_device(&self.devices[at]).map_err(broken)?;
            let (staff, name) = (self.devices[at].room == STAFF, self.claimed.get(id).cloned());
            self.sign_in(id, staff, name.as_deref());
        } else {
            self.sign_out(id);
            self.store.forget_device(id).map_err(broken)?;
            self.devices.remove(at);
        }
        self.changed = true;
        self.left_behind.remove(id);
        if let Some(post) = &mut self.post {
            post.decided += 1;
        }
        let conns: Vec<u64> = self.talking.iter().filter(|(_, t)| t.device.as_deref() == Some(id)).map(|(c, _)| *c).collect();
        for c in conns {
            if allow {
                self.welcome(c, vec![]);
            } else if let Some(t) = self.talking.get_mut(&c) {
                (t.device, t.allowed) = (None, false);
                say(&t.conn, &FromDirector::No { why: Refused::NotAllowed, v: None });
            }
        }
        Ok(())
    }

    /// A device that typed a code. The director compared the numbers, so this is really from it.
    fn let_in(&mut self, LetIn { room, name, who, me }: LetIn) -> Answer {
        let known = self.devices.iter().position(|d| d.id == me.device);
        let device = match known {
            Some(at) if me.key.as_deref() == Some(&self.devices[at].key) => Device { room, allowed: true, ..self.devices[at].clone() },
            // It only says that it is a device we know.
            Some(_) => return Ok(()),
            None if !(8..=64).contains(&me.device.len()) => return Ok(()),
            // It gets its key when it says hello.
            None => Device { id: clip(&me.device, 64), name, room, key: qb_link::join::hex(&random::<16>()), allowed: true },
        };
        self.store.save_device(&device).map_err(broken)?;
        self.changed = true;
        self.devices.retain(|d| d.id != device.id);
        let id = device.id.clone();
        self.devices.push(device);
        self.sign_in(&id, room == STAFF, who.as_deref());
        Ok(())
    }

    fn settle_codes(&mut self, codes: &[String], taken: &[String]) {
        let (changed, wrong) = self.codes.settle(codes, taken);
        if changed {
            let _ = self.store.set_fact("codes", &serde_json::to_vec(&self.codes).unwrap_or_default());
        }
        for room in wrong {
            if room == STAFF {
                self.note("The staff code to type at qbsheet.com/join has changed. Print the staff cards again.".into());
                continue;
            }
            let name = self.history.state().room(room).map_or(String::new(), |r| r.name.clone());
            self.note(format!("{name} has a new code to type at qbsheet.com/join. Print its desk card again."));
        }
    }

    fn keep_ways(&mut self, ways: Ways) -> Answer {
        self.store.set_fact("ways", &serde_json::to_vec(&ways).unwrap_or_default()).map_err(broken)?;
        self.ways = ways;
        self.changed = true;
        Ok(())
    }

    fn connect(&mut self, how: Connect) -> Answer {
        // Links leave the mailbox on, for a room that can connect after all.
        let on = how != Connect::Wifi;
        if self.post.as_ref().map_or(how == Connect::Automatic, |p| p.on != on) {
            self.use_mailbox(on)?;
        }
        self.keep_ways(Ways { links: how == Connect::Links, ..self.ways.clone() })
    }

    fn use_mailbox(&mut self, on: bool) -> Answer {
        let Some(post) = &mut self.post else {
            return Err(Refusal::new("This Director was started without internet connections."));
        };
        self.store.set_fact("mailbox", if on { b"on" } else { b"off" }).map_err(broken)?;
        post.on = on;
        post.turn += 1;
        self.changed = true;
        if !on {
            self.asks.end_all();
        }
        Ok(())
    }

    fn own_mailbox(&mut self, own: Option<Own>) -> Answer {
        let Some(post) = &mut self.post else {
            return Err(Refusal::new("This Director was started without internet connections."));
        };
        let text = serde_json::to_vec(&own).unwrap_or_default();
        self.store.set_fact("mailbox-own", &text).map_err(broken)?;
        post.own = own;
        self.use_mailbox(true)
    }

    fn hosted_live(&mut self) -> Answer {
        let page = self.page.as_ref().and_then(|p| p.url.as_deref()).map(live::Saved::hosted);
        match page {
            Some(page) => self.save_live(page),
            None => Err(Refusal::new("This Director was started without QBSheet’s copy of Live. Use your own.")),
        }
    }

    fn save_live(&mut self, mut saved: live::Saved) -> Answer {
        let Some(page) = &mut self.page else { return Err(Refusal::new("QBSheet Live is not available here.")) };
        if let Some(old) = page.saved.clone() {
            saved = saved.after(old);
        }
        self.store.set_fact("live", &serde_json::to_vec(&saved).unwrap_or_default()).map_err(broken)?;
        // Until the new copy says otherwise.
        page.old &= page.saved.as_ref().is_some_and(|was| was.publication == saved.publication);
        page.saved = Some(saved);
        self.changed = true;
        Ok(())
    }

    // ---- Rooms ----

    fn hear(&mut self, id: u64, text: &str) {
        let here = self.hosting();
        let Some(t) = self.talking.get_mut(&id) else { return };
        t.heard = now();
        if let Some(d) = &t.device {
            self.heard.insert(d.clone(), t.heard);
        }
        match serde_json::from_str(text) {
            Ok(FromScorer::Ping) => say(&t.conn, &FromDirector::Pong),
            Ok(FromScorer::Hello { v, oldest, device, name, room, secret, key, logs, who, term }) => {
                if !fits(v, oldest) {
                    say(&t.conn, &FromDirector::No { why: Refused::Version, v: Some(VERSION) });
                    // Only a device that belongs here is worth telling the director about.
                    let ours = self.devices.iter().any(|d| d.id == device && key.as_deref() == Some(&d.key));
                    if ours || self.has_card(room, secret.as_deref()) {
                        self.misfits.insert(room, (now(), v > VERSION));
                    }
                    return;
                }
                // Above this, a number is nonsense: a browser cannot count that far.
                let newer = term.filter(|t| *t > self.host.term && *t < 1 << 52);
                if newer.is_some() || !here {
                    say(&t.conn, &FromDirector::No { why: Refused::Moved, v: None });
                    // Only a device that was let in is believed.
                    let ours = self.devices.iter().any(|d| d.id == device && key.as_deref() == Some(&d.key))
                        || self.access.knows(&device, key.as_deref());
                    if let Some(newer) = newer.filter(|_| ours) {
                        self.moved(newer);
                    }
                    return;
                }
                if room >= DIRECTING {
                    return self.hello_directing(id, room, &device, &name, secret.as_deref(), key.as_deref());
                }
                if let Some(who) = who.map(|w| clip(w.trim(), 60)).filter(|w| !w.is_empty()) {
                    // Anyone can say hello, so do not let names pile up.
                    if self.claimed.len() >= 1000 {
                        self.claimed.retain(|id, _| self.devices.iter().any(|d| d.id == *id));
                    }
                    if self.claimed.len() < 1000 {
                        self.claimed.insert(clip(&device, 64), who);
                    }
                }
                self.hello(id, device, name, room, secret, key, logs);
            }
            Ok(FromScorer::Push { log, game, entries }) => {
                let Some(device) = t.device.clone().filter(|_| t.allowed) else {
                    // Only a parcel from the mailbox sends scores without being let in. Show the director who.
                    self.left_behind.extend(t.device.clone());
                    return;
                };
                let conn = t.conn.clone();
                if let Some(answer) = self.push(&device, log, game, entries) {
                    say(&conn, &answer);
                }
            }
            Ok(FromScorer::Copy { game }) => {
                if let Some(device) = t.device.clone().filter(|_| t.allowed) {
                    let conn = t.conn.clone();
                    let entries = if self.may_score(&device, game) { self.last_heard(game) } else { vec![] };
                    say(&conn, &FromDirector::Copy { game, entries });
                }
            }
            Ok(FromScorer::Hand { text }) => {
                if t.allowed {
                    let conn = t.conn.clone();
                    say(&conn, &self.import_handed(text));
                }
            }
            Ok(FromScorer::Call { reason, packet, ruling, game, at }) => {
                let Some(room) = self.caller(id) else { return };
                let mut calls = self.calls.clone();
                // Sent again after a lost connection, it is still the same call.
                if calls.iter().any(|c| c.room == room && c.at == at) {
                    return;
                }
                calls.retain(|c| c.room != room);
                calls.push(LiveCall { room, reason: clip(&reason, 200), packet, game, at, coming: false, who: None, ruling });
                calls.sort_by_key(|c| c.at);
                let _ = self.keep_calls(calls);
            }
            Ok(FromScorer::CallOff) => {
                let Some(room) = self.caller(id) else { return };
                let calls = self.calls.iter().filter(|c| c.room != room).cloned().collect();
                let _ = self.keep_calls(calls);
            }
            Ok(FromScorer::Act { id: act_id, at, act }) => {
                if let Some(device) = t.device.clone().filter(|_| t.allowed) {
                    let conn = t.conn.clone();
                    if let Some(answer) = self.act_staff(&device, act_id, at, &act) {
                        // What it shows comes first. Otherwise the device would show the old state for a moment.
                        let live = self.live();
                        self.tell_staff(&live);
                        say(&conn, &answer);
                    }
                }
            }
            Ok(FromScorer::Go { room }) => {
                let Some(device) = t.device.clone().filter(|_| t.allowed) else { return };
                let conn = t.conn.clone();
                if self.is_staff(&device) && self.history.state().room(room).is_some() {
                    // With another device there already, the director is asked, as for a second scan.
                    let taken = self.devices.iter().any(|d| d.room == room && d.allowed && d.id != device);
                    say(&conn, &FromDirector::Card { card: self.card(room, if taken { "typed" } else { "card" }).encode() });
                }
            }
            Ok(FromScorer::Seen { at }) => {
                let Some(room) = self.caller(id) else { return };
                let mut read = self.messages.clone();
                if read.seen(at, room) {
                    let _ = self.keep_messages(read);
                }
            }
            Ok(FromScorer::Ask { id: ask, route, body }) => self.asked(id, ask, &route, body),
            Ok(FromScorer::WasDone { id: ask }) => self.was_it_done(id, ask),
            Ok(FromScorer::Look { view, what }) => self.look(id, view, what),
            Ok(FromScorer::SendPages) => self.send_pages(id),
            Ok(FromScorer::Unknown) => {}
            Err(_) => t.conn.close(),
        }
    }

    /// Whether this is what one of a room's two cards says.
    fn has_card(&self, room: RoomId, secret: Option<&str>) -> bool {
        self.history.state().room(room).is_some()
            && ["card", "typed"].iter().any(|kind| secret == Some(&qb_link::join::hex(&self.room_secret(room, kind))))
    }

    fn tell(&mut self, text: &str, room: Option<RoomId>) -> Answer {
        let text = messages::tidy(text).map_err(Refusal::new)?;
        if room.is_some_and(|r| self.history.state().room(r).is_none()) {
            return Err(Refusal::new("That room is gone."));
        }
        let mut all = self.messages.clone();
        all.send(&text, room, now());
        self.keep_messages(all)
    }
    fn keep_messages(&mut self, messages: Messages) -> Answer {
        self.store.set_fact("messages", &serde_json::to_vec(&messages).unwrap_or_default()).map_err(broken)?;
        self.messages = messages;
        self.changed = true;
        Ok(())
    }

    /// The room a device that was let in is in.
    fn caller(&self, conn: u64) -> Option<RoomId> {
        let device = self.talking.get(&conn).filter(|t| t.allowed)?.device.as_ref()?;
        self.devices.iter().find(|d| d.id == *device).map(|d| d.room).filter(|r| *r != STAFF)
    }
    pub(crate) fn keep_calls(&mut self, calls: Vec<LiveCall>) -> Answer {
        self.store.set_fact("calls", &serde_json::to_vec(&calls).unwrap_or_default()).map_err(broken)?;
        self.calls = calls;
        self.changed = true;
        Ok(())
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
        let typed = card("typed");
        // Staff the director let in once come back from a room without being asked about again.
        let scanned = card("card") || (typed && room == STAFF && known.is_some() && self.is_staff(&device));
        if room == STAFF && secret.is_some() && !(scanned || typed) {
            // There is a new staff code.
            let Some(t) = self.talking.get(&id) else { return };
            return say(&t.conn, &FromDirector::No { why: Refused::NotAllowed, v: None });
        }
        let real_room = self.is_place(room);
        // Any number of people can help.
        let taken = room != STAFF && self.devices.iter().any(|d| d.room == room && d.allowed && d.id != device);
        let let_in = self.devices.iter().any(|d| d.id == device && d.room == room && d.allowed);
        let name = clip(&name, 40);

        let entry = match known {
            // Back again, in the same room.
            Some(at) if self.devices[at].room == room || !(scanned || typed) => {
                // It was waiting for the device before it, which has gone since.
                let allowed = self.devices[at].allowed || (self.devices[at].room == room && scanned && !taken);
                Some(Device { name, allowed, ..self.devices[at].clone() })
            }
            // A device that is already in moves to another room.
            Some(at) if real_room => Some(Device { room, allowed: scanned && !taken, name, ..self.devices[at].clone() }),
            None if real_room && (scanned || typed) && (8..=64).contains(&device.len()) => Some(Device {
                id: clip(&device, 64),
                name,
                room,
                key: qb_link::join::hex(&random::<16>()),
                // It may have been let in while it was away, before it could be given its key.
                allowed: (scanned && !taken) || let_in,
            }),
            _ => None,
        };
        let Some(t) = self.talking.get_mut(&id) else { return };
        let Some(entry) = entry else { return say(&t.conn, &FromDirector::No { why: Refused::NotAllowed, v: None }) };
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
        let (allowed, place, device) = (entry.allowed, entry.room, entry.id.clone());
        self.misfits.remove(&place);
        self.devices.retain(|d| d.id != entry.id);
        self.devices.push(entry);
        if allowed {
            if place == STAFF {
                let name = self.claimed.get(&device).cloned();
                self.sign_in(&device, true, name.as_deref());
            }
            self.welcome(id, logs);
        } else {
            say(&self.talking[&id].conn, &FromDirector::Wait);
        }
    }

    fn welcome(&mut self, id: u64, asked: Vec<Head>) {
        self.note_given();
        let Some(device) = self.talking.get(&id).and_then(|t| t.device.as_ref()).and_then(|d| self.devices.iter().find(|x| x.id == *d))
        else {
            return;
        };
        let room = rooms::state(self.history.state(), &self.live(), &self.send, device.room);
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
            at: now(),
            host: self.own_host(),
            term: self.term(),
        };
        let own = self.own_host();
        if let Some(t) = self.talking.get_mut(&id) {
            t.allowed = true;
            t.told = Some((room, own));
            t.told_staff = None;
            say(&t.conn, &hello);
        }
    }

    /// Store what is new, count a final if there is one, and only then acknowledge.
    fn push(&mut self, device: &str, id: String, game: u32, offered: Vec<WireEntry>) -> Option<FromDirector> {
        if !(8..=64).contains(&id.len()) {
            return None;
        }
        let log = self.store.log(&id).ok()?.unwrap_or(Log { id: id.clone(), device: device.into(), game });
        if log.device != device {
            return Some(FromDirector::Fork { log: id, seq: 1 });
        }
        let by = if self.may_score(device, log.game) { By::Room } else { By::Outside };
        match self.take(&log, &offered, by) {
            Taken::Upto { seq, hash } => Some(FromDirector::Ack { log: id, seq, hash }),
            Taken::Fork(seq) => Some(FromDirector::Fork { log: id, seq }),
            Taken::Broken => None,
            // Not saved, so not acknowledged. The room keeps it and tries again.
            Taken::NotSaved(why) => {
                self.note(why);
                None
            }
        }
    }

    /// Store what a device's log adds and do what it says, however it got here.
    pub(crate) fn take(&mut self, log: &Log, offered: &[WireEntry], by: By) -> Taken {
        let head = match self.store.head(&log.id) {
            Ok(head) => head,
            Err(e) => return Taken::NotSaved(e.to_string()),
        };
        let new = match judge(&log.id, head.clone(), |seq| self.store.hash_at(&log.id, seq).ok().flatten(), offered) {
            Verdict::Take(new) => new,
            Verdict::Fork(seq) => return Taken::Fork(seq),
            Verdict::Broken => return Taken::Broken,
        };
        let entries: Vec<Entry> = new.into_iter().map(|e| Entry { seq: e.seq, hash: e.hash, body: e.body }).collect();
        if !entries.is_empty() {
            // Work on a copy, so that nothing is counted unless it is also saved.
            let mut after: Option<History> = None;
            let mut changes: Vec<Recorded> = vec![];
            let played = match self.store.entries(&log.id) {
                Ok(played) => played,
                Err(e) => return Taken::NotSaved(e.to_string()),
            };
            let began = played.iter().chain(&entries).flat_map(|e| ops(&e.body)).find_map(begin);
            let teams = began.as_ref().map(|b| b.0);
            let at = began.map_or(0, |b| b.2);
            let outside = matches!(by, By::Outside);
            // Resending an abandoned attempt must not make it the game again.
            let chosen = !outside && match self.scoring.get(&log.game) {
                Some((best, current)) => *current == log.id || at > *best || (head.is_none() && at == *best),
                None => true,
            };
            for op in entries.iter().flat_map(|e| ops(&e.body)) {
                let command = match op {
                    Op::Begin { teams, rules, .. } if chosen => {
                        Command::RecordBegun { game: log.game, teams, rules: rooms::engine_rules(&rules) }
                    }
                    Op::Summary { points, question } => {
                        if chosen {
                            self.games.insert(log.game, LiveGame { points, question });
                        }
                        continue;
                    }
                    Op::Roster { team, players } => {
                        let state = self.history.state();
                        let playing = || state.game(log.game).and_then(|g| state.sides(g)).is_some_and(|s| s.contains(&team));
                        match by {
                            By::File => Command::RecordPlayers { team, players },
                            By::Room if playing() => Command::RecordPlayers { team, players },
                            _ => continue,
                        }
                    }
                    Op::Final { points, tossups, protest, protests, qbj } => {
                        let protests = rooms::engine_protests(protests);
                        let (game, log, qbj) = (log.game, log.id.clone(), Some(qbj));
                        let state = self.history.state();
                        let same_teams = state.game(game).and_then(|g| state.sides(g)).is_some_and(|s| teams.is_none_or(|t| t == s));
                        // A game off the schedule already waits for the director, as an extra score.
                        if outside && same_teams {
                            Command::RecordImport { game, log, points, tossups, protest, protests, qbj, why: HoldReason::OtherRoom }
                        } else {
                            Command::RecordFinal { game, log, teams, points, tossups, protest, protests, qbj }
                        }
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
            if let Err(e) = self.store.add_entries(log, &entries, &changes) {
                return Taken::NotSaved(e.to_string());
            }
            if let Some(after) = after {
                self.history = after;
            }
            if chosen {
                self.scoring.insert(log.game, (at, log.id.clone()));
            }
            let marked = if outside { self.outside.insert(log.id.clone()) } else { self.outside.remove(&log.id) };
            if marked {
                if let Err(e) = self.store.set_fact("outside", &serde_json::to_vec(&self.outside).unwrap_or_default()) {
                    self.note(e.to_string());
                }
            }
            self.changed = true;
        }
        let (seq, hash) = entries.last().map(|e| (e.seq, e.hash.clone())).or(head).unwrap_or_default();
        Taken::Upto { seq, hash }
    }

    pub(crate) fn note(&mut self, text: String) {
        if !self.notices.contains(&text) {
            self.notices.push(text);
        }
    }

    // ---- Telling people ----

    pub(crate) fn live(&self) -> Live {
        let online = |id: &str| self.talking.values().any(|t| t.device.as_deref() == Some(id));
        Live {
            calls: self.calls.iter().filter(|c| self.history.state().room(c.room).is_some()).cloned().collect(),
            began: self.history.began(),
            games: self.games.clone(),
            devices: self
                .devices
                .iter()
                .filter(|d| d.allowed || online(&d.id) || self.left_behind.contains(&d.id))
                .map(|d| LiveDevice {
                    id: d.id.clone(),
                    name: d.name.clone(),
                    room: d.room,
                    connected: online(&d.id),
                    last_heard: self.heard.get(&d.id).copied(),
                    waiting: !d.allowed,
                    number: None,
                    who: self.holder(&d.id),
                })
                .chain(self.asks.devices())
                .collect(),
            messages: self.messages.fresh(now()),
            notices: (self.notices.iter().cloned())
                .chain(self.misfit(true))
                .chain(self.misfit(false))
                .chain(self.old_links())
                .chain(self.awake.trouble())
                .chain(self.second_trouble())
                .collect(),
        }
    }

    /// Rooms that were turned away because one of the two programs is out of date.
    fn misfit(&self, director_is_old: bool) -> Option<String> {
        let lately = |(at, old): &(i64, bool)| *old == director_is_old && now() - at < MISFIT_MS;
        let state = self.history.state();
        let rooms: Vec<&str> =
            self.misfits.iter().filter(|(_, m)| lately(m)).filter_map(|(r, _)| state.room(*r)).map(|r| r.name.as_str()).collect();
        let (last, rest) = rooms.split_last()?;
        let (who, are) = if rest.is_empty() { (last.to_string(), "is") } else { (format!("{} and {last}", rest.join(", ")), "are") };
        Some(if director_is_old {
            format!("{who} cannot connect, because this Director is out of date. Install the newest version, then open this tournament again. Until then, use Scan a result after each game.")
        } else {
            format!("{who} {are} using an old version of QBSheet and cannot connect. Reload the page there.")
        })
    }

    /// Before the first round a missing stick can wait. The line at the bottom of Run says it either way.
    fn second_trouble(&self) -> Option<String> {
        let trouble = self.second.as_ref().filter(|s| s.place.is_some())?.trouble.clone()?;
        (!self.history.state().started.is_empty()).then_some(trouble)
    }

    /// Rooms that only have an old link to go by. One with a device connected hears about changes itself.
    fn old_links(&self) -> Option<String> {
        let hears = |room| self.talking.values().any(|t| t.allowed && self.devices.iter().any(|d| d.room == room && Some(&d.id) == t.device.as_ref()));
        let old: Vec<&str> =
            self.history.state().open_rooms().filter(|r| self.links.stale(r.id) && !hears(r.id)).map(|r| r.name.as_str()).collect();
        let (last, rest) = old.split_last()?;
        Some(if rest.is_empty() {
            format!("{last} needs a new link. Its games changed after you copied the last one. Copy it under Setup, Rooms.")
        } else {
            format!("{} and {last} need new links. Their games changed after you copied the last ones. Copy them under Setup, Rooms.", rest.join(", "))
        })
    }

    fn tell_rooms(&mut self) {
        let live = self.live();
        let own = self.own_host();
        self.tell_staff(&live);
        let term = self.term();
        for t in self.talking.values_mut().filter(|t| t.allowed) {
            let Some(d) = self.devices.iter().find(|d| Some(&d.id) == t.device.as_ref()) else { continue };
            let news = (rooms::state(self.history.state(), &live, &self.send, d.room), own.clone());
            if t.told.as_ref() != Some(&news) {
                say(&t.conn, &FromDirector::Room { room: news.0.clone(), at: now(), host: own.clone(), term });
                t.told = Some(news);
            }
        }
    }

    fn tell_staff(&mut self, live: &Live) {
        let there = |d: &str| self.devices.iter().any(|x| x.id == d && x.room == STAFF);
        let devices: Vec<(u64, String)> = self
            .talking
            .iter()
            .filter(|(_, t)| t.allowed)
            .filter_map(|(id, t)| Some((*id, t.device.clone().filter(|d| there(d))?)))
            .collect();
        if devices.is_empty() {
            return;
        }
        let all = self.staff_state();
        for (id, device) in devices {
            let news = self.staff_for(&device, all.clone(), live);
            if let Some(t) = self.talking.get_mut(&id).filter(|t| t.told_staff.as_ref() != Some(&news)) {
                say(&t.conn, &FromDirector::Staff { staff: news.clone(), at: now() });
                t.told_staff = Some(news);
            }
        }
    }

    /// This computer's number, as rooms are told it.
    pub(crate) fn term(&self) -> Option<u64> {
        (self.host.term > 0).then_some(self.host.term)
    }

    /// See whether what the links say has changed. Only looks at rooms somebody has a link for, or could copy
    /// one for now.
    fn check_links(&mut self) {
        let rooms = if self.watching.values().any(|w| w.watch.screen == Screen::Rooms) {
            self.history.state().rooms.iter().map(|r| r.id).collect()
        } else {
            self.links.out()
        };
        if rooms.is_empty() {
            return;
        }
        let (live, before) = (self.live(), self.links.clone());
        for room in rooms {
            let state = rooms::state(self.history.state(), &live, &self.send, room);
            self.links.see(room, room_link::digest(&state), now());
        }
        if self.links != before {
            let _ = self.keep_links();
        }
    }
    fn keep_links(&mut self) -> Answer {
        self.store.set_fact("links", &serde_json::to_vec(&self.links).unwrap_or_default()).map_err(broken)?;
        self.changed = true;
        Ok(())
    }
    fn copy_link(&self, live: &Live, room: RoomId) -> Option<RoomCopyLink> {
        let v = self.links.now(room)?;
        let copy = RoomCopy {
            v: room_link::VERSION,
            tournament: qb_link::join::hex(&self.reach.card.identity),
            room_id: room,
            version: v.number,
            at: v.at,
            room: room_link::for_link(rooms::state(self.history.state(), live, &self.send, room)),
        };
        Some(RoomCopyLink {
            link: format!("{}#r={}", self.reach.scorer_url, room_link::encode(&copy)),
            version: v.number,
            at: v.at,
            given: self.links.given(room),
        })
    }

    /// Leave each room's state in the mailbox, for a device that connects while Director is away.
    fn leave_state(&mut self) {
        let Some(mut post) = self.post.take() else { return };
        // Staff first, so that a huge tournament cannot leave them without a code.
        let ids = || [STAFF].into_iter().chain(self.history.state().rooms.iter().map(|r| r.id));
        if post.on && self.codes.cover(ids()) {
            let _ = self.store.set_fact("codes", &serde_json::to_vec(&self.codes).unwrap_or_default());
        }
        let codes = self.codes.list(ids().take(MAX_CODES));
        let (term, standby) = (self.host.term, !self.hosting());
        if post.on {
            let (t, live) = (self.history.state(), self.live());
            let before = std::mem::take(&mut post.left);
            for room in ids() {
                let state = (rooms::state(t, &live, &self.send, room), (room == STAFF).then(|| self.staff_state()));
                let kept = before.get(&room).filter(|(s, _)| *s == state).cloned();
                let left = kept.unwrap_or_else(|| {
                    let text = serde_json::to_string(&Left { at: now(), room: state.0.clone(), staff: state.1.clone(), term: self.term() }).unwrap_or_default();
                    let slot = |kind, state| Slot { seal: Seal::new(&self.room_secret(room, kind)), state };
                    // A typed address hands out its card before the director has let the device in.
                    (state, [slot("card", Some(Arc::from(text))), slot("typed", None)])
                });
                post.left.insert(room, left);
            }
        } else {
            post.left.clear();
        }
        let near = self.codes.of(STAFF).filter(|_| self.staffing.jobs.near);
        let same = |a: &Slot, b: &Slot| a.seal.slot == b.seal.slot && a.state == b.state;
        let mut now: Vec<Slot> = post.left.values().flat_map(|(_, s)| s.clone()).collect();
        now.extend(self.access.slots());
        let own = post.own.as_ref().map(Own::place);
        for (slots, place) in post.slots.iter().zip([Some(slots_place(&post.slots[0])), own]) {
            let rooms = place.as_ref().filter(|_| post.on).map(|_| now.clone());
            // Nobody types a code at the director's own copy.
            let hosted = place.as_ref().is_some_and(|p| p.secret.is_none());
            let codes = if post.on && hosted { codes.clone() } else { vec![] };
            let near = near.clone().filter(|_| !codes.is_empty());
            slots.send_if_modified(|was| {
                let unchanged = match (&was.rooms, &rooms) {
                    (Some(a), Some(b)) => a.len() == b.len() && a.iter().zip(b).all(|(a, b)| same(a, b)),
                    (None, None) => true,
                    _ => false,
                };
                let same_host = was.term == term && was.standby == standby;
                if unchanged && same_host && was.codes == codes && was.near == near && was.turn == post.turn && was.decided == post.decided {
                    return false;
                }
                let place = place.unwrap_or_else(|| was.place.clone());
                *was = Slots { rooms, codes, near, place, turn: post.turn, decided: post.decided, term, standby };
                true
            });
        }
        self.post = Some(post);
    }

    /// Whether a page depends on this computer: it is on, takes this tournament, and still has results to come.
    fn updates_live(&self) -> bool {
        let Some(page) = &self.page else { return false };
        let on = page.saved.as_ref().is_some_and(|s| s.on && !s.shows.is_over(self.history.state()));
        on && self.hosting() && !matches!(page.status, LiveStatus::Refused | LiveStatus::Removed)
    }

    /// Never waits, and never fails. See [`live`].
    fn feed_live(&mut self) {
        let Some(page) = &self.page else { return };
        // Only the computer that runs the tournament publishes it, or two would take turns.
        let saved = page.saved.as_ref().filter(|_| self.hosting());
        let to = saved.filter(|s| s.on).map(live::Saved::place);
        let replaced = saved.map(|s| s.replaced.clone()).unwrap_or_default();
        let hide = saved.filter(|s| !s.on).map(live::Saved::place);
        let same = |was: &Feed| was.replaced == replaced && was.hide == hide;
        if to.is_none() && page.feed.borrow().to.is_none() && same(&page.feed.borrow()) {
            return;
        }
        let shows = saved.map(|s| s.shows.clone()).unwrap_or_default();
        let public = live::public(self.history.state(), &self.live(), &shows);
        page.feed.send_if_modified(|was| {
            let changed = was.to != to || !same(was) || *was.public != public;
            if changed {
                *was = Feed { to, public: Arc::new(public), replaced: replaced.clone(), hide: hide.clone() };
            }
            changed
        });
    }

    /// The copy of the mailbox that devices try first, if the director has one.
    pub(crate) fn own_host(&self) -> Option<String> {
        self.post.as_ref()?.own.as_ref().map(|o| host(&o.origin).to_string())
    }

    fn live_view(&self) -> LiveView {
        let page = self.page.as_ref();
        let saved = page.and_then(|p| p.saved.as_ref());
        LiveView {
            status: page.filter(|_| saved.is_some_and(|s| s.on)).map_or(LiveStatus::Off, |p| p.status),
            host: saved.map(|s| host(&s.origin).to_string()),
            link: saved.map(live::link),
            hosted: saved.is_some_and(|s| s.hosted),
            ahead: saved.is_some_and(|s| s.shows.ahead),
            players: saved.is_some_and(|s| s.shows.players),
            over: saved.is_some_and(|s| s.shows.is_over(self.history.state())),
            notes: saved.map(|s| s.shows.notes.iter().rev().cloned().collect()).unwrap_or_default(),
            old: page.is_some_and(|p| p.old),
        }
    }

    pub(crate) fn tell_watchers(&mut self) {
        let live = self.live();
        let seq = self.history.last_seq();
        let copied = (self.copied_at > 0).then_some(self.copied_at);
        let second = self.second.as_ref().and_then(|s| {
            Some(SecondPlace { name: s.place.as_ref()?.name.clone(), at: s.copied_at, trouble: s.trouble.clone() })
        });
        let host = self.host_view();
        let t = self.history.state();
        let mut made: Vec<((Watch, Option<String>), String)> = vec![];
        for w in self.watching.values() {
            let looking = (w.watch.clone(), w.device.clone());
            if made.iter().any(|(k, _)| *k == looking) {
                continue;
            }
            let undo = self.undo_view(w.device.as_deref());
            let view = match w.watch.screen {
                Screen::Setup => serde_json::to_value(view::setup(t)),
                Screen::Run => serde_json::to_value(view::run(t, &live, w.watch.round)),
                Screen::Desk => {
                    let mut page = self.desk_page(&live);
                    if w.device.is_some() {
                        // Letting somebody else direct stays with this computer.
                        page.sign_in.directors.iter_mut().for_each(|d| d.link = None);
                    }
                    serde_json::to_value(page)
                }
                Screen::Reports => serde_json::to_value(view::division_reports(t)),
                Screen::Rooms => serde_json::to_value(self.rooms_view(&live)),
            };
            let frame = serde_json::json!({ "screen": w.watch.screen, "seq": seq, "undo": undo, "copied": copied, "second": second, "host": host, "view": view.unwrap_or_default() });
            made.push((looking, frame.to_string()));
        }
        for w in self.watching.values_mut() {
            if let Some((_, text)) = made.iter().find(|((watch, device), _)| *watch == w.watch && *device == w.device) {
                if *text == w.last {
                    continue;
                }
                match &mut w.out {
                    Out::Window(out) => {
                        let _ = out.send(text.clone());
                    }
                    Out::Away { conn, view, sent, seq: shown } => {
                        let soonest = if *shown == seq { AWAY_SCORES_MS } else { AWAY_MS };
                        if crate::now() - *sent < soonest {
                            continue;
                        }
                        (*sent, *shown) = (crate::now(), seq);
                        say(conn, &FromDirector::Shown { view: *view, z: squeeze(text) });
                    }
                }
                w.last = text.clone();
            }
        }
    }

    fn rooms_view(&self, live: &Live) -> RoomsView {
        let t = self.history.state();
        RoomsView {
            name: t.name.clone(),
            address: self.reach.card.addresses.first().map(|a| format!("{a}:{}", self.reach.lan_port)),
            mailbox: self.post.as_ref().map(|p| match p.status {
                _ if !p.on => MailboxStatus::Off,
                [MailboxStatus::On, _] | [_, MailboxStatus::On] => MailboxStatus::On,
                [hosted, _] => hosted,
            }),
            own_mailbox: self.post.as_ref().and_then(|p| {
                let host = host(&p.own.as_ref()?.origin).to_string();
                Some(OwnMailbox { host, status: p.status[1] })
            }),
            live: self.live_view(),
            send: self.send.clone(),
            way: self.ways.all,
            connect: match &self.post {
                _ if self.ways.links => Connect::Links,
                Some(p) if p.on => Connect::Automatic,
                _ => Connect::Wifi,
            },
            settled: self.ways.settled,
            joining: live.devices.iter().filter(|d| d.waiting).map(|d| view::joining(t, d)).collect(),
            rooms: t
                .rooms
                .iter()
                .map(|r| RoomCard {
                    id: r.id,
                    name: r.name.clone(),
                    closed: r.closed,
                    way: self.ways.of(r.id),
                    paper: (self.ways.of(r.id) == Way::Paper).then(|| rooms::state(t, live, &self.send, r.id)),
                    code: self.code_of(r.id),
                    copy: if self.ways.of(r.id) == Way::Qbsheet { self.copy_link(live, r.id) } else { None },
                    link: self.link(r.id),
                    devices: live
                        .devices
                        .iter()
                        .filter(|d| d.room == r.id)
                        .map(|d| RoomDevice {
                            id: d.id.clone(),
                            name: d.who.as_ref().map_or(d.name.clone(), |w| format!("{w}, {}", d.name)),
                            connected: d.connected,
                            last_heard: d.last_heard.filter(|_| !d.connected),
                            waiting: d.waiting,
                            number: d.number.clone(),
                        })
                        .collect(),
                })
                .collect(),
        }
    }

    fn is_place(&self, room: RoomId) -> bool {
        room == STAFF || self.history.state().room(room).is_some()
    }
    /// What the QR code for a room, or for staff, holds.
    pub(crate) fn link(&self, room: RoomId) -> String {
        format!("{}#j={}", self.reach.scorer_url, self.card(room, "card").encode())
    }
    pub(crate) fn code_of(&self, room: RoomId) -> Option<String> {
        self.codes.of(room).filter(|_| self.post.as_ref().is_some_and(|p| p.on))
    }
    pub(crate) fn new_staff_code(&mut self) -> Result<(), StoreError> {
        self.codes.forget(STAFF);
        // What was left for staff is sealed with the old code, and what it says may not have changed.
        if let Some(post) = &mut self.post {
            post.left.remove(&STAFF);
        }
        self.store.set_fact("codes", &serde_json::to_vec(&self.codes).unwrap_or_default())
    }

    fn room_secret(&self, room: RoomId, kind: &str) -> [u8; 16] {
        use sha2::{Digest, Sha256};
        let mut h = Sha256::new();
        h.update(&self.secret);
        if room == STAFF {
            h.update(format!("staff-{}/", self.staffing.turn));
        }
        h.update(format!("{kind}/{room}"));
        h.finalize()[..16].try_into().expect("a digest is longer than 16 bytes")
    }
    fn card(&self, room: RoomId, kind: &str) -> Card {
        self.card_with(room, self.room_secret(room, kind))
    }
    pub(crate) fn card_with(&self, room: RoomId, secret: [u8; 16]) -> Card {
        let host = self.own_host().unwrap_or_default();
        Card { room, host, secret, ..self.reach.card.clone() }
    }

    /// Keep one copy as each round finishes, and one that is never far behind.
    fn back_up(&mut self) {
        let Some(dir) = self.backups.clone() else { return };
        let done: Vec<u32> = finished_rounds(&self.history).difference(&self.backed_up).copied().collect();
        for round in done {
            self.backed_up.insert(round);
            let name = format!("After round {round}.qbst");
            if self.keep(&dir, &name) {
                self.send_elsewhere(dir.join(name), now());
            }
        }
        if self.changed && now() - self.tried_at >= BACK_UP_MS {
            self.tried_at = now();
            if self.keep(&dir, "Latest.qbst") {
                (self.changed, self.copied_at) = (false, self.tried_at);
                if let Some(s) = &mut self.second {
                    s.due = true;
                }
            }
        }
    }

    /// Send the latest copy to the second place when it is due. After trouble it is tried again each minute.
    fn copy_elsewhere(&mut self, closing: bool) {
        let Some(dir) = self.backups.clone().filter(|_| self.hosting()) else { return };
        let Some(s) = &mut self.second else { return };
        let wait = if s.trouble.is_some() { BACK_UP_MS } else { ELSEWHERE_MS };
        if self.copied_at == 0 || !s.due || !closing && now() - s.tried_at < wait {
            return;
        }
        (s.due, s.tried_at) = (false, now());
        let at = self.copied_at;
        self.send_elsewhere(dir.join("Latest.qbst"), at);
    }

    fn send_elsewhere(&self, from: PathBuf, at: i64) {
        // The second place may be shared with the computer that runs the tournament.
        let Some(s) = self.second.as_ref().filter(|_| self.hosting()) else { return };
        if let Some(to) = s.place.clone() {
            s.copier.copy(Job { from, to, folder: s.folder.clone(), at });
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

/// Who is playing, by which rules, and when the attempt began.
fn begin(op: Op) -> Option<([u32; 2], RoomRules, u64)> {
    match op {
        Op::Begin { teams, rules, at } => Some((teams, rules, at)),
        _ => None,
    }
}

/// Text from a device, fit to store and show.
pub(crate) fn clip(s: &str, n: usize) -> String {
    s.chars().filter(|c| !c.is_control()).take(n).collect()
}

pub(crate) fn ops(body: &str) -> Vec<Op> {
    // One op this version cannot read must not hide the others.
    let list: Vec<serde_json::Value> = serde_json::from_str(body).unwrap_or_default();
    list.into_iter().filter_map(|v| serde_json::from_value(v).ok()).collect()
}

pub(crate) fn say(conn: &Conn, message: &FromDirector) {
    if let Ok(text) = serde_json::to_string(message) {
        conn.send(text);
    }
}

pub(crate) fn broken(e: StoreError) -> Refusal {
    Refusal::new(e.to_string())
}
