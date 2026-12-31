//! The local API the Director window uses. Loopback only, and every request carries a token.

use std::collections::{HashMap, HashSet};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant};

use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::body::Bytes;
use axum::extract::{self, DefaultBodyLimit, Query, Request, State};
use axum::http::{header, StatusCode};
use axum::middleware::{from_fn_with_state, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use qb_engine::{Command, Refusal};
use qb_link::proto::SendTo;
use serde::{Deserialize, Serialize};
use tokio::sync::mpsc::{unbounded_channel, UnboundedSender};
use tokio::sync::{oneshot, Mutex, Notify};

use crate::core::{Answer, Crashed, Msg, Own, Sent, Watch};
use crate::elsewhere::{self, FoundPlace};
use crate::form::{self, FormCheck};
use crate::host;
use crate::import::{ImportFile, Imported};
use crate::live;
use crate::rooms::{Connect, Way};
use crate::session::{Options, Session};
use crate::templates::Template;
use crate::web::{ask, host, origin};

pub struct Hub {
    /// Where tournaments are kept.
    pub dir: PathBuf,
    pub token: String,
    pub options: Options,
    pub session: Mutex<Option<Session>>,
    pub quit: Notify,
    /// Held while the file of templates is being changed.
    templates: Mutex<()>,
    /// This hub's address, once it has one.
    pub url: OnceLock<String>,
    watchers: AtomicU64,
    /// Where this program's errors are written, when whoever started it keeps them.
    pub log: OnceLock<PathBuf>,
    mishaps: std::sync::Mutex<Mishaps>,
}

/// After this many crashes close together, opening it again is not going to help.
const MOST_CRASHES: usize = 5;
const CRASHES_WITHIN: Duration = Duration::from_secs(120);

/// The times the open tournament has crashed, and the messages that did it.
#[derive(Default)]
struct Mishaps {
    file: PathBuf,
    at: Vec<Instant>,
    seen: HashMap<String, u32>,
    set_aside: HashSet<String>,
}

impl Mishaps {
    /// Notes one. A message that has done it twice is set aside. False when it has happened too often to be
    /// worth opening again.
    fn note(&mut self, file: &Path, message: Option<String>, now: Instant) -> bool {
        if self.file != file {
            *self = Mishaps { file: file.into(), ..Mishaps::default() };
        }
        self.at.retain(|at| now.duration_since(*at) < CRASHES_WITHIN);
        self.at.push(now);
        if let Some(message) = message {
            let times = self.seen.entry(message.clone()).or_default();
            *times += 1;
            if *times >= 2 {
                self.set_aside.insert(message);
            }
        }
        self.at.len() < MOST_CRASHES
    }

    fn set_aside(&self, file: &Path) -> HashSet<String> {
        if self.file == file { self.set_aside.clone() } else { HashSet::new() }
    }
}

impl Hub {
    pub fn new(dir: PathBuf, token: String, options: Options) -> Arc<Hub> {
        Arc::new(Hub { dir, token, options, session: Mutex::new(None), quit: Notify::new(), templates: Mutex::new(()), url: OnceLock::new(), watchers: AtomicU64::new(1), log: OnceLock::new(), mishaps: Default::default() })
    }

    pub async fn open(self: &Arc<Self>, path: PathBuf) -> Result<(), String> {
        let mut held = self.session.lock().await;
        // One that has crashed is not open, though it has not been cleared away yet.
        if held.as_ref().is_some_and(|s| s.path == path && !s.core.is_closed()) {
            return Ok(());
        }
        if let Some(old) = held.take() {
            old.close().await;
        }
        let set_aside = self.mishaps.lock().unwrap().set_aside(&path);
        let opened = Session::open_without(&path, &self.options, set_aside).await.map(|mut s| {
            self.mind(&path, s.crashed.take());
            *held = Some(s);
        });
        self.leave_card(held.as_ref());
        opened
    }

    /// Open the tournament again each time its thread crashes.
    fn mind(self: &Arc<Self>, path: &Path, crashed: Option<oneshot::Receiver<Crashed>>) {
        let Some(mut crashed) = crashed else { return };
        let (hub, path) = (self.clone(), path.to_path_buf());
        tokio::spawn(async move {
            // This ends without a crash when the tournament is closed.
            while let Ok(crash) = crashed.await {
                match hub.mend(&path, crash).await {
                    Some(next) => crashed = next,
                    None => break,
                }
            }
        });
    }

    async fn mend(&self, path: &Path, crash: Crashed) -> Option<oneshot::Receiver<Crashed>> {
        let mut held = self.session.lock().await;
        let dead = held.take_if(|s| s.path == path && s.core.is_closed())?;
        dead.close().await;
        let (again, set_aside) = {
            let mut mishaps = self.mishaps.lock().unwrap();
            (mishaps.note(path, crash.message, Instant::now()), mishaps.set_aside(path))
        };
        let mut next = None;
        if !again {
            eprintln!("The tournament crashed too often to keep opening it.");
        } else {
            match Session::open_without(path, &self.options, set_aside).await {
                Ok(mut s) => {
                    eprintln!("The tournament is open again after a crash.");
                    next = s.crashed.take();
                    *held = Some(s);
                }
                Err(why) => eprintln!("The tournament could not be opened again. {why}"),
            }
        }
        self.leave_card(held.as_ref());
        next
    }

    pub fn card(&self) -> PathBuf {
        self.dir.join(".hub.json")
    }

    /// Lets a window that was closed or crashed find the hub that is still running. If the hub itself
    /// crashed, the card says which tournament to open again.
    pub fn leave_card(&self, open: Option<&Session>) {
        let Some(url) = self.url.get() else { return };
        let file = open.and_then(|s| Some(s.path.file_stem()?.to_string_lossy().into_owned()));
        let card = serde_json::json!({ "url": url, "token": self.token, "pid": std::process::id(), "file": file });
        if let Err(e) = write_private(&self.card(), &card.to_string()) {
            eprintln!("Could not write to {}: {e}", self.dir.display());
        }
    }

    async fn ask(&self, make: impl FnOnce(oneshot::Sender<Answer>) -> Msg) -> Answer {
        let open = self.open_now().await;
        Self::ask_that(open, make).await
    }

    /// The tournament that is open now. Ask it later and another one can never answer for it.
    async fn open_now(&self) -> Option<UnboundedSender<Msg>> {
        self.session.lock().await.as_ref().map(|s| s.core.clone())
    }

    async fn ask_that(open: Option<UnboundedSender<Msg>>, make: impl FnOnce(oneshot::Sender<Answer>) -> Msg) -> Answer {
        let (reply, answer) = oneshot::channel();
        match open {
            Some(core) => {
                let _ = core.send(make(reply));
            }
            None => return Err(Refusal::new("No tournament is open.")),
        }
        answer.await.unwrap_or_else(|_| Err(Refusal::new("The tournament closed before this finished.")))
    }
}

pub fn router(hub: Arc<Hub>, ui: Option<PathBuf>) -> Router {
    let api = Router::new()
        .route("/home", get(home))
        .route("/open", post(open))
        .route("/create", post(create))
        .route("/close", post(close))
        .route("/commands", post(command))
        .route("/undo", post(undo))
        .route("/host/run", post(run_here))
        .route("/host/ask", post(ask_to_take_over))
        .route("/host/answer", post(answer_heir))
        .route("/export/{kind}", get(export))
        .route("/sheet/{game}", get(sheet))
        .route("/format", post(try_format))
        .route("/devices", post(device))
        .route("/mailbox", post(mailbox))
        .route("/mailbox/own", post(own_mailbox))
        .route("/live", post(show_live))
        .route("/ways", post(keep_score))
        .route("/connect", post(connect))
        .route("/settled", post(settled))
        .route("/live/setup", post(set_up_live))
        .route("/live/hosted", post(hosted_live))
        .route("/live/shows", post(live_shows))
        .route("/send-to", post(send_to))
        .route("/form", post(check_form))
        .route("/calls", post(answer_call))
        .route("/staff", post(staff))
        .route("/messages", post(tell))
        .route("/messages/take-back", post(take_back))
        .route("/places", get(places).post(keep_copies))
        .route("/templates", get(templates).post(keep_template))
        .route("/links", post(gave_links))
        // The largest file any known app writes is a whole tournament, at a few megabytes.
        .route("/import", post(import).layer(DefaultBodyLimit::max(32 * 1024 * 1024)))
        .route("/copy", get(copy).post(open_copy).layer(DefaultBodyLimit::max(512 * 1024 * 1024)))
        .route("/watch", get(watch))
        .route("/quit", post(quit))
        .route("/log", get(error_log))
        .layer(from_fn_with_state(hub.clone(), guard))
        .with_state(hub);
    let app = Router::new().nest("/api", api);
    match ui {
        Some(dir) => app.fallback_service(tower_http::services::ServeDir::new(dir)),
        None => app,
    }
}

fn write_private(path: &Path, text: &str) -> std::io::Result<()> {
    use std::io::Write;
    let mut open = std::fs::OpenOptions::new();
    open.write(true).create(true).truncate(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut open, 0o600);
    open.open(path)?.write_all(text.as_bytes())
}

/// The token stops other programs; the host check stops web pages that point a name at this computer.
async fn guard(State(hub): State<Arc<Hub>>, request: Request, next: Next) -> Response {
    let host = request.headers().get(header::HOST).and_then(|h| h.to_str().ok()).unwrap_or("");
    let name = host.rsplit_once(':').map_or(host, |(n, _)| n);
    let bearer = request.headers().get(header::AUTHORIZATION).and_then(|h| h.to_str().ok()).and_then(|h| h.strip_prefix("Bearer "));
    // Browsers cannot set headers on a WebSocket, so that one request carries the token in its address.
    let query = request.uri().query().and_then(|q| q.split('&').find_map(|p| p.strip_prefix("token=")));
    if !matches!(name, "127.0.0.1" | "localhost") || bearer.or(query) != Some(hub.token.as_str()) {
        return StatusCode::FORBIDDEN.into_response();
    }
    next.run(request).await
}

fn answer(a: Answer) -> Response {
    match a {
        Ok(()) => Json(serde_json::json!({ "ok": true })).into_response(),
        Err(no) => (StatusCode::CONFLICT, Json(no)).into_response(),
    }
}

#[derive(Debug, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct Home {
    /// The open tournament's file name, if there is one.
    pub open: Option<String>,
    /// How many devices are connected to it.
    pub connected: u32,
    /// Whether it is updating QBSheet Live.
    pub live: bool,
    pub tournaments: Vec<Saved>,
}

#[derive(Debug, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct Saved {
    pub name: String,
    /// Milliseconds since 1970.
    pub changed: i64,
}

async fn home(State(hub): State<Arc<Hub>>) -> Json<Home> {
    let mut tournaments: Vec<Saved> = std::fs::read_dir(&hub.dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|f| {
            let path = f.path();
            let changed = f.metadata().ok()?.modified().ok()?.duration_since(std::time::UNIX_EPOCH).ok()?;
            (path.extension()? == "qbst").then(|| Saved {
                name: path.file_stem().unwrap_or_default().to_string_lossy().into(),
                changed: changed.as_millis() as i64,
            })
        })
        .collect();
    tournaments.sort_by_key(|t| std::cmp::Reverse(t.changed));
    let held = hub.session.lock().await;
    let open = held.as_ref().and_then(|s| Some(s.path.file_stem()?.to_string_lossy().into()));
    let connected = held.as_ref().map_or(0, |s| s.connected.load(Ordering::Relaxed));
    let live = held.as_ref().is_some_and(|s| s.on_live.load(Ordering::Relaxed));
    Json(Home { open, connected, live, tournaments })
}

#[derive(Deserialize)]
struct Named {
    name: String,
}

/// A file name that means the same thing on every computer.
fn file_name(name: &str) -> String {
    let clean: String = name.chars().map(|c| if c.is_control() || "/\\:*?\"<>|".contains(c) { ' ' } else { c }).collect();
    clean.split_whitespace().collect::<Vec<_>>().join(" ").trim_matches('.').chars().take(80).collect()
}

async fn open(State(hub): State<Arc<Hub>>, Json(Named { name }): Json<Named>) -> Response {
    let path = hub.dir.join(format!("{}.qbst", file_name(&name)));
    if !path.exists() {
        return answer(Err(Refusal::new("That tournament is not in the folder any more.")));
    }
    answer(hub.open(path).await.map_err(Refusal::new))
}

fn free_path(dir: &Path, file: &str) -> PathBuf {
    let _ = std::fs::create_dir_all(dir);
    (1..)
        .map(|n| dir.join(if n == 1 { format!("{file}.qbst") } else { format!("{file} {n}.qbst") }))
        .find(|p| !p.exists())
        .expect("some number is free")
}

/// What has gone wrong, for a bug report.
async fn error_log(State(hub): State<Arc<Hub>>) -> Response {
    match hub.log.get().map(|log| read_log(log)).filter(|text| !text.is_empty()) {
        Some(text) => text.into_response(),
        None => answer(Err(Refusal::new("There is no error log."))),
    }
}

/// The log before the last one, then the newest, keeping the end if together they are very long.
fn read_log(log: &Path) -> String {
    const MOST: u64 = 2 * 1024 * 1024;
    let newest = tail(log, MOST);
    let mut all = tail(&log.with_extension("old.log"), MOST - newest.len() as u64);
    all.extend(newest);
    String::from_utf8_lossy(&all).into_owned()
}

/// The last `most` bytes of a file, or nothing if it cannot be read. The rest of it is not read.
fn tail(file: &Path, most: u64) -> Vec<u8> {
    let read = || -> std::io::Result<Vec<u8>> {
        let mut file = std::fs::File::open(file)?;
        let len = file.metadata()?.len();
        file.seek(SeekFrom::Start(len.saturating_sub(most)))?;
        let mut bytes = Vec::new();
        file.take(most).read_to_end(&mut bytes)?;
        Ok(bytes)
    };
    read().unwrap_or_default()
}

/// The open tournament as one file, for a USB stick.
async fn copy(State(hub): State<Arc<Hub>>) -> Response {
    let (reply, bytes) = oneshot::channel();
    // A sender nobody takes would be waited for forever, so refuse before waiting.
    match hub.session.lock().await.as_ref() {
        Some(s) => {
            let _ = s.core.send(Msg::Copy { reply });
        }
        None => return answer(Err(Refusal::new("No tournament is open."))),
    }
    match bytes.await {
        Ok(Ok(bytes)) => bytes.into_response(),
        Ok(Err(why)) => answer(Err(Refusal::new(why))),
        Err(_) => answer(Err(Refusal::new("The tournament closed before this finished."))),
    }
}

/// Add a copy from another computer to this one's tournaments, and open it.
async fn open_copy(State(hub): State<Arc<Hub>>, Query(Named { name }): Query<Named>, bytes: Bytes) -> Response {
    if !bytes.starts_with(b"SQLite format 3\0") {
        return answer(Err(Refusal::new("This file is not a Director tournament.")));
    }
    let file = file_name(name.trim_end_matches(".qbst"));
    let path = free_path(&hub.dir, if file.is_empty() { "Tournament" } else { &file });
    if let Err(e) = std::fs::write(&path, &bytes) {
        return answer(Err(Refusal::new(format!("The copy could not be saved. {e}"))));
    }
    if let Err(e) = hub.open(path.clone()).await {
        let _ = std::fs::remove_file(path);
        return answer(Err(Refusal::new(e)));
    }
    answer(hub.ask(|reply| Msg::Restored { reply }).await)
}

async fn create(State(hub): State<Arc<Hub>>, Json(Named { name }): Json<Named>) -> Response {
    let file = file_name(&name);
    if file.is_empty() {
        return answer(Err(Refusal::new("Give the tournament a name.")));
    }
    let path = free_path(&hub.dir, &file);
    if let Err(e) = hub.open(path).await {
        return answer(Err(Refusal::new(e)));
    }
    let id = qb_link::join::hex(&crate::random::<16>());
    answer(hub.ask(|reply| Msg::Do { id, command: Command::Rename { name }, sent: Sent::default(), reply }).await)
}

async fn close(State(hub): State<Arc<Hub>>) -> Response {
    let mut held = hub.session.lock().await;
    if let Some(s) = held.take() {
        s.close().await;
    }
    hub.leave_card(None);
    drop(held);
    answer(Ok(()))
}

async fn quit(State(hub): State<Arc<Hub>>) -> Response {
    hub.quit.notify_one();
    answer(Ok(()))
}

#[derive(Deserialize)]
pub(crate) struct Asked {
    /// Made by the caller, so sending the same request twice does it once.
    id: String,
    pub(crate) command: Command,
    /// See [`Sent::seen`].
    #[serde(default)]
    pub(crate) seen: Option<u64>,
}

/// Some commands say what a room did, and nobody directing may say that for it.
pub(crate) fn from_a_window(command: &Command) -> Answer {
    match command {
        Command::RecordBegun { .. } | Command::RecordFinal { .. } | Command::RecordImport { .. } | Command::RecordPlayers { .. } => {
            Err(Refusal::new("Only a room can send that."))
        }
        Command::SkipNumbers => Err(Refusal::new("Only opening a copy does that.")),
        _ => Ok(()),
    }
}

async fn command(State(hub): State<Arc<Hub>>, Json(Asked { id, command, seen }): Json<Asked>) -> Response {
    if let Err(no) = from_a_window(&command) {
        return answer(Err(no));
    }
    answer(hub.ask(|reply| Msg::Do { id, command, sent: Sent { by: None, seen }, reply }).await)
}

#[derive(Deserialize)]
pub(crate) struct Undoing {
    id: String,
    /// The change to take back.
    pub(crate) seq: u64,
}

async fn undo(State(hub): State<Arc<Hub>>, Json(Undoing { id, seq }): Json<Undoing>) -> Response {
    answer(hub.ask(|reply| Msg::Undo { id, seq, by: None, reply }).await)
}

async fn run_here(State(hub): State<Arc<Hub>>) -> Response {
    answer(hub.ask(|reply| Msg::RunHere { after: 0, reply }).await)
}

/// Ask the computer that runs the tournament to hand it over, and wait for what its director says.
async fn ask_to_take_over(State(hub): State<Arc<Hub>>) -> Response {
    let open = hub.open_now().await;
    let Some(core) = &open else { return answer(Err(Refusal::new("No tournament is open."))) };
    let (reply, how) = oneshot::channel();
    let _ = core.send(Msg::HowToAsk { reply });
    let Ok(Some(knock)) = how.await else {
        return answer(Err(Refusal::new("This Director was started without internet connections. Press Run it here.")));
    };
    match host::ask(knock).await {
        Ok(after) => answer(Hub::ask_that(open, |reply| Msg::RunHere { after, reply }).await),
        Err(why) => answer(Err(Refusal::new(why))),
    }
}

#[derive(Deserialize)]
struct Answered {
    yes: bool,
}

async fn answer_heir(State(hub): State<Arc<Hub>>, Json(Answered { yes }): Json<Answered>) -> Response {
    answer(hub.ask(|reply| Msg::AnswerHeir { yes, reply }).await)
}

#[derive(Deserialize)]
struct Of {
    division: Option<u32>,
}

async fn export(
    State(hub): State<Arc<Hub>>,
    extract::Path(kind): extract::Path<crate::core::Export>,
    Query(Of { division }): Query<Of>,
) -> Response {
    let (reply, file) = oneshot::channel();
    match hub.session.lock().await.as_ref() {
        Some(s) => {
            let _ = s.core.send(Msg::Export { kind, division, reply });
        }
        None => return answer(Err(Refusal::new("No tournament is open."))),
    }
    match file.await {
        Ok(file) => Json(file).into_response(),
        Err(_) => answer(Err(Refusal::new("The tournament closed before this finished."))),
    }
}

async fn sheet(State(hub): State<Arc<Hub>>, extract::Path(game): extract::Path<u32>) -> Response {
    let (reply, found) = oneshot::channel();
    if let Some(s) = hub.session.lock().await.as_ref() {
        let _ = s.core.send(Msg::Sheet { game, reply });
    }
    match found.await {
        Ok(Some(sheet)) => Json(sheet).into_response(),
        _ => answer(Err(Refusal::new("That game is no longer on the schedule."))),
    }
}

#[derive(Deserialize)]
pub(crate) struct Trying {
    pub(crate) division: Option<u32>,
    pub(crate) shape: qb_engine::plan::Shape,
}

async fn try_format(State(hub): State<Arc<Hub>>, Json(Trying { division, shape }): Json<Trying>) -> Response {
    let (reply, found) = oneshot::channel();
    if let Some(s) = hub.session.lock().await.as_ref() {
        let _ = s.core.send(Msg::TryFormat { division, shape, reply });
    }
    match found.await {
        Ok(Ok(offer)) => Json(offer).into_response(),
        Ok(Err(why)) => answer(Err(Refusal::new(why))),
        Err(_) => answer(Err(Refusal::new("No tournament is open."))),
    }
}

#[derive(Deserialize)]
pub(crate) struct DeviceChoice {
    pub(crate) device: String,
    pub(crate) allow: bool,
}

async fn device(State(hub): State<Arc<Hub>>, Json(c): Json<DeviceChoice>) -> Response {
    answer(hub.ask(|reply| Msg::Device { id: c.device, allow: c.allow, reply }).await)
}

#[derive(Deserialize)]
pub(crate) struct Switch {
    pub(crate) on: bool,
}

async fn mailbox(State(hub): State<Arc<Hub>>, Json(Switch { on }): Json<Switch>) -> Response {
    answer(hub.ask(|reply| Msg::UseMailbox { on, reply }).await)
}

/// A service in the director's own Cloudflare account.
#[derive(Deserialize)]
struct Deployed {
    address: String,
    secret: String,
}

async fn own_mailbox(State(hub): State<Arc<Hub>>, Json(asked): Json<Option<Deployed>>) -> Response {
    let Some(Deployed { address, secret }) = asked else {
        return answer(hub.ask(|reply| Msg::OwnMailbox { own: None, reply }).await);
    };
    // The check takes a while, and the answer belongs to the tournament that asked.
    let open = hub.open_now().await;
    let own = match check(&address, secret.trim()).await {
        Ok(origin) => Own { origin, secret: secret.trim().into() },
        Err(why) => return answer(Err(Refusal::new(why))),
    };
    answer(Hub::ask_that(open, |reply| Msg::OwnMailbox { own: Some(own), reply }).await)
}

const NOT_AN_ADDRESS: &str = "That is not a web address. Copy the one Cloudflare shows after it deploys. It usually ends in workers.dev.";

/// Try a mailbox before anything relies on it.
async fn check(address: &str, secret: &str) -> Result<String, String> {
    let origin = origin(address).ok_or(NOT_AN_ADDRESS)?;
    match ask("GET", &format!("{origin}/check"), &[("x-setup-secret", secret)], String::new()).await {
        Some((200, text)) if text.starts_with("QBSheet mailbox") => Ok(origin),
        Some((403, text)) if text == "Wrong secret" => Err("That is not the setup secret you gave Cloudflare.".into()),
        Some((429, _)) => Err("That Cloudflare account has used up its allowance for today.".into()),
        Some(_) => Err("QBSheet’s connection service is not at that address. Copy the one Cloudflare shows after it deploys.".into()),
        None => Err(format!("Director could not reach {}. Check the address and your internet.", host(&origin))),
    }
}

#[derive(Deserialize)]
pub(crate) struct KeepScore {
    /// `None` for every room.
    pub(crate) room: Option<u32>,
    pub(crate) way: Way,
}

async fn keep_score(State(hub): State<Arc<Hub>>, Json(KeepScore { room, way }): Json<KeepScore>) -> Response {
    answer(hub.ask(|reply| Msg::KeepScore { room, way, reply }).await)
}

/// Send one file at a time, so a large one does not hold up the rest.
async fn import(State(hub): State<Arc<Hub>>, Json(file): Json<ImportFile>) -> Response {
    let (reply, answer) = oneshot::channel::<Vec<Imported>>();
    let sent = hub.session.lock().await.as_ref().is_some_and(|s| s.core.send(Msg::Import { file, reply }).is_ok());
    match answer.await {
        Ok(found) if sent => Json(found).into_response(),
        _ => self::answer(Err(Refusal::new("No tournament is open."))),
    }
}

#[derive(Deserialize)]
pub(crate) struct CallAnswer {
    pub(crate) room: u32,
    pub(crate) coming: bool,
}

async fn staff(State(hub): State<Arc<Hub>>, Json(change): Json<crate::staff::StaffChange>) -> Response {
    answer(hub.ask(|reply| Msg::Staff { change, reply }).await)
}

async fn answer_call(State(hub): State<Arc<Hub>>, Json(CallAnswer { room, coming }): Json<CallAnswer>) -> Response {
    answer(hub.ask(|reply| Msg::AnswerCall { room, coming, reply }).await)
}

#[derive(Deserialize)]
pub(crate) struct Tell {
    pub(crate) text: String,
    /// `None` for every room.
    pub(crate) room: Option<u32>,
}

async fn tell(State(hub): State<Arc<Hub>>, Json(Tell { text, room }): Json<Tell>) -> Response {
    answer(hub.ask(|reply| Msg::Tell { text, room, reply }).await)
}

#[derive(Deserialize)]
pub(crate) struct Told {
    /// When it was sent, which is what it is called.
    pub(crate) at: i64,
}

async fn take_back(State(hub): State<Arc<Hub>>, Json(Told { at }): Json<Told>) -> Response {
    answer(hub.ask(|reply| Msg::TakeBack { at, reply }).await)
}

/// How long a drive has to answer.
const ANSWER: Duration = Duration::from_secs(10);
/// How many may be left waiting on drives that never do, for listing them and for choosing one.
const STUCK: usize = 3;
static LOOKING: AtomicUsize = AtomicUsize::new(0);
static CHOOSING: AtomicUsize = AtomicUsize::new(0);

/// A drive that does not answer must not hold up the window, or keep Director from quitting. A thread that is
/// stuck on one cannot be stopped, so it is not one of the runtime's, which waits for its own as it shuts down.
async fn off_to_the_side<T: Send + 'static>(
    busy: &'static AtomicUsize,
    longest: Duration,
    work: impl FnOnce() -> T + Send + 'static,
) -> Option<T> {
    struct Turn(&'static AtomicUsize);
    impl Drop for Turn {
        fn drop(&mut self) {
            self.0.fetch_sub(1, Ordering::SeqCst);
        }
    }
    let before = busy.fetch_add(1, Ordering::SeqCst);
    let turn = Turn(busy);
    if before >= STUCK {
        return None;
    }
    let (answer, answered) = oneshot::channel();
    let look = move || {
        let found = work();
        drop(turn);
        let _ = answer.send(found);
    };
    std::thread::Builder::new().name("drives".into()).spawn(look).ok()?;
    tokio::time::timeout(longest, answered).await.ok()?.ok()
}

async fn places(State(hub): State<Arc<Hub>>) -> Json<Vec<FoundPlace>> {
    let chosen = elsewhere::read(&hub.dir);
    let look = move || elsewhere::places(chosen.as_ref());
    Json(off_to_the_side(&LOOKING, ANSWER, look).await.unwrap_or_default())
}

#[derive(Deserialize)]
struct KeepCopies {
    /// `None` to keep them only on this computer.
    path: Option<String>,
}

async fn keep_copies(State(hub): State<Arc<Hub>>, Json(KeepCopies { path }): Json<KeepCopies>) -> Response {
    let dir = hub.dir.clone();
    let place = match path {
        Some(path) => match off_to_the_side(&CHOOSING, ANSWER, move || elsewhere::check(&path, &dir)).await {
            Some(Ok(place)) => Some(place),
            Some(Err(why)) => return answer(Err(Refusal::new(why))),
            None => return answer(Err(Refusal::new("That place did not answer. Check that it is connected."))),
        },
        None => None,
    };
    if let Err(why) = elsewhere::keep(&hub.dir, place.as_ref()) {
        return answer(Err(Refusal::new(why)));
    }
    answer(hub.ask(|reply| Msg::Elsewhere { place, reply }).await)
}

async fn templates(State(hub): State<Arc<Hub>>) -> Json<Vec<Template>> {
    Json(crate::templates::read(&hub.dir))
}

#[derive(Deserialize)]
struct KeepTemplate {
    name: String,
    /// `None` to delete it.
    template: Option<Template>,
}

/// Answers with the whole list as it is now.
async fn keep_template(State(hub): State<Arc<Hub>>, Json(KeepTemplate { name, template }): Json<KeepTemplate>) -> Response {
    let _one = hub.templates.lock().await;
    match crate::templates::keep(&hub.dir, &name, template) {
        Ok(all) => Json(all).into_response(),
        Err(why) => answer(Err(Refusal::new(why))),
    }
}

#[derive(Deserialize)]
pub(crate) struct Gave {
    /// Each room, and the `at` of the link that was copied.
    pub(crate) rooms: Vec<(u32, i64)>,
}

async fn gave_links(State(hub): State<Arc<Hub>>, Json(Gave { rooms }): Json<Gave>) -> Response {
    answer(hub.ask(|reply| Msg::GaveLinks { rooms, reply }).await)
}

#[derive(Deserialize)]
struct Connecting {
    how: Connect,
}

async fn connect(State(hub): State<Arc<Hub>>, Json(Connecting { how }): Json<Connecting>) -> Response {
    answer(hub.ask(|reply| Msg::Connect { how, reply }).await)
}

/// The switch says whether the choices are done with.
async fn settled(State(hub): State<Arc<Hub>>, Json(Switch { on }): Json<Switch>) -> Response {
    answer(hub.ask(|reply| Msg::Settled { settled: on, reply }).await)
}

#[derive(Deserialize)]
pub(crate) struct Pasted {
    pub(crate) link: String,
}

/// Look at the form a director means to use, before anyone relies on it.
async fn check_form(Json(Pasted { link }): Json<Pasted>) -> Json<FormCheck> {
    Json(form::check(&link).await)
}

async fn send_to(State(hub): State<Arc<Hub>>, Json(asked): Json<SendTo>) -> Response {
    match checked(asked) {
        Ok(to) => answer(hub.ask(|reply| Msg::SendTo { to, reply }).await),
        Err(why) => answer(Err(Refusal::new(why))),
    }
}

/// Catch the wrong link now, rather than when a room full of people is trying to use it.
pub(crate) fn checked(mut to: SendTo) -> Result<SendTo, &'static str> {
    let real_email = |e: &str| {
        let (name, host) = e.split_once('@').unwrap_or_default();
        !name.is_empty() && host.contains('.') && !host.contains('@') && !e.contains(char::is_whitespace)
    };
    let real_link = |l: &str| l.starts_with("https://") && l.len() > 12 && !l.contains(char::is_whitespace);
    if let Some(form) = &mut to.form {
        form.to = form.to.trim().into();
        if !real_link(&form.to) {
            return Err("Copy the form’s whole link. It starts with https://.");
        }
        let page = form.to.split(['?', '#']).next().unwrap_or_default().trim_end_matches('/');
        if page.contains("docs.google.com/forms") && page.ends_with("/edit") {
            return Err("That link is for editing the form. In Google Forms, copy the link for people who fill it in.");
        }
        form.fill = form.fill.take().filter(form::is_usable);
    }
    if let Some(email) = &mut to.email {
        email.to = email.to.trim().into();
        if !real_email(&email.to) {
            return Err("That is not a full email address.");
        }
    }
    if let Some(folder) = &mut to.folder {
        folder.to = folder.to.trim().into();
        if !real_link(&folder.to) {
            return Err("Copy the folder’s whole link. It starts with https://.");
        }
    }
    to.note = to.note.map(|n| n.trim().chars().take(300).collect::<String>()).filter(|n| !n.is_empty());
    Ok(to)
}

async fn show_live(State(hub): State<Arc<Hub>>, Json(Switch { on }): Json<Switch>) -> Response {
    answer(hub.ask(|reply| Msg::ShowLive { on, reply }).await)
}

async fn hosted_live(State(hub): State<Arc<Hub>>) -> Response {
    answer(hub.ask(|reply| Msg::HostedLive { reply }).await)
}

async fn live_shows(State(hub): State<Arc<Hub>>, Json(change): Json<live::LiveChange>) -> Response {
    answer(hub.ask(|reply| Msg::LiveShows { change, reply }).await)
}

async fn set_up_live(State(hub): State<Arc<Hub>>, Json(Deployed { address, secret }): Json<Deployed>) -> Response {
    let Some(origin) = origin(&address) else { return answer(Err(Refusal::new(NOT_AN_ADDRESS))) };
    // Asked from here, so that the tournament never waits for it.
    let open = hub.open_now().await;
    match live::claim(&origin, secret.trim()).await {
        Ok(saved) => answer(Hub::ask_that(open, |reply| Msg::UseLive { saved, reply }).await),
        Err(why) => answer(Err(Refusal::new(why))),
    }
}

#[derive(Deserialize)]
struct Ignored {}

async fn watch(State(hub): State<Arc<Hub>>, Query(_): Query<Ignored>, up: WebSocketUpgrade) -> Response {
    up.on_upgrade(move |socket| watching(hub, socket))
}

/// The window says which screen it is showing; it gets that screen again whenever it changes.
async fn watching(hub: Arc<Hub>, mut socket: WebSocket) {
    let Some(core) = hub.session.lock().await.as_ref().map(|s| s.core.clone()) else { return };
    let watcher = hub.watchers.fetch_add(1, Ordering::Relaxed);
    let (out, mut views) = unbounded_channel::<String>();
    loop {
        tokio::select! {
            view = views.recv() => {
                let Some(text) = view else { break };
                if socket.send(Message::Text(text.into())).await.is_err() {
                    break;
                }
            }
            () = core.closed() => break,
            asked = socket.recv() => match asked {
                Some(Ok(Message::Text(text))) => {
                    if let Ok(watch) = serde_json::from_str::<Watch>(&text) {
                        let _ = core.send(Msg::Watch { watcher, watch, device: None, out: out.clone() });
                    }
                }
                Some(Ok(_)) => {}
                _ => break,
            }
        }
    }
    let _ = core.send(Msg::Unwatch { watcher });
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::session::Ports;
    use qb_link::routes::Incoming;

    /// Somewhere with no internet, on ports nothing else is using.
    async fn opened(file: &Path) -> Arc<Hub> {
        // Another program can hold the port after a free one, so try a few.
        for _ in 0..20 {
            let free = std::net::TcpListener::bind("0.0.0.0:0").unwrap().local_addr().unwrap().port();
            let options = Options { ports: Ports::from(free), scorer_url: "http://x/".into(), scorer_dir: None, ui_dir: None, mailbox_url: None, live_url: None, computer: None };
            let hub = Hub::new(file.parent().unwrap().into(), "token".into(), options);
            if hub.open(file.into()).await.is_ok() {
                return hub;
            }
        }
        panic!("no free ports");
    }

    /// The tournament's thread, once it is one that is running.
    async fn running(hub: &Hub) -> UnboundedSender<Msg> {
        for _ in 0..200 {
            if let Some(core) = hub.open_now().await.filter(|c| !c.is_closed()) {
                return core;
            }
            tokio::time::sleep(Duration::from_millis(25)).await;
        }
        panic!("it was not opened again");
    }

    /// Wait until the thread has answered, so that everything sent before has been read.
    async fn read(core: &UnboundedSender<Msg>) {
        let (reply, answer) = oneshot::channel();
        core.send(Msg::TypedRooms { reply }).unwrap();
        answer.await.expect("the thread is running");
    }

    #[tokio::test]
    async fn a_crash_opens_it_again_and_a_message_that_does_it_twice_is_not_read() {
        let dir = tempfile::tempdir().unwrap();
        let hub = opened(&dir.path().join("Day.qbst")).await;
        let bad = r#"{"t":"push","log":"crash-for-a-test","game":1,"entries":[]}"#;
        for _ in 0..2 {
            let core = running(&hub).await;
            core.send(Msg::Link(Incoming::Text(1, bad.into()))).unwrap();
            core.closed().await;
        }
        let core = running(&hub).await;
        core.send(Msg::Link(Incoming::Text(1, bad.into()))).unwrap();
        read(&core).await;
        assert!(!core.is_closed(), "it was read a third time");
        // Closing is not a crash, so it stays closed.
        hub.session.lock().await.take().unwrap().close().await;
        tokio::time::sleep(Duration::from_millis(100)).await;
        assert!(hub.session.lock().await.is_none());
    }

    #[test]
    fn it_gives_up_on_a_tournament_that_keeps_crashing() {
        let (mut mishaps, start) = (Mishaps::default(), Instant::now());
        let file = Path::new("Day.qbst");
        for _ in 1..MOST_CRASHES {
            assert!(mishaps.note(file, None, start));
        }
        assert!(!mishaps.note(file, None, start), "that was the last one");
        // Long after, or with another tournament, it starts counting again.
        assert!(mishaps.note(file, None, start + CRASHES_WITHIN));
        assert!(mishaps.note(Path::new("Other.qbst"), Some("one".into()), start));
        assert!(mishaps.set_aside(Path::new("Other.qbst")).is_empty(), "once is not enough");
    }

    #[test]
    fn the_log_to_send_has_the_one_before_it_first() {
        let dir = tempfile::tempdir().unwrap();
        let log = dir.path().join("hub.log");
        assert_eq!(read_log(&log), "");
        std::fs::write(dir.path().join("hub.old.log"), "before\n").unwrap();
        std::fs::write(&log, "now\n").unwrap();
        assert_eq!(read_log(&log), "before\nnow\n");

        // Too long together, so the start of the older one goes. Then all of it, and the start of the newest.
        let most = 2 * 1024 * 1024;
        std::fs::write(&log, "n".repeat(most - 3)).unwrap();
        assert_eq!(read_log(&log), format!("re\n{}", "n".repeat(most - 3)));
        std::fs::write(&log, format!("gone{}", "n".repeat(most))).unwrap();
        assert_eq!(read_log(&log), "n".repeat(most));
    }

    #[test]
    fn a_drive_that_never_answers_does_not_keep_director_open() {
        static BUSY: AtomicUsize = AtomicUsize::new(0);
        let runtime = tokio::runtime::Builder::new_current_thread().enable_time().build().unwrap();
        let soon = Duration::from_millis(20);
        let mut drives = vec![];
        for _ in 0..STUCK {
            let (drive, silent) = std::sync::mpsc::channel::<()>();
            drives.push(drive);
            assert_eq!(runtime.block_on(off_to_the_side(&BUSY, soon, move || silent.recv().is_ok())), None);
        }
        // No more are left waiting, however often the dialog asks.
        assert_eq!(runtime.block_on(off_to_the_side(&BUSY, soon, || 1)), None);
        // This returns at once, with every one of them still stuck.
        drop(runtime);
        assert_eq!(BUSY.load(Ordering::SeqCst), STUCK);
    }
}
