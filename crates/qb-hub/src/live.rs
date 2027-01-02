//! QBSheet Live: a public page with the schedule, scores and standings.
//!
//! Nothing here may ever affect a tournament. The tournament thread puts the newest public facts in a slot
//! and moves on; it never waits, and whatever was in the slot is simply replaced. Everything slow or
//! breakable happens on a thread of its own, which the rooms' connections do not share either.

use std::collections::{BTreeMap, HashSet};
use std::sync::Arc;
use std::time::{Duration, Instant};

use jiff::{civil::{Date, Time}, tz::TimeZone, Timestamp};
use qb_engine::view::{reports, Live};
use qb_engine::*;
use qb_link::join::hex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use tokio::sync::watch;

use crate::web::{ask, host};

#[cfg(test)]
mod privacy;
mod tables;

/// The copy QBSheet runs for everyone. See `deploy/live`.
pub const URL: &str = "https://live-api.qbsheet.com";
/// The release of the service that this Director came with. See `apps/qblive-backend-cloudflare/src/release.ts`.
const RELEASE: u64 = 4;
/// The characters QBLive allows in a page's id.
const LETTERS: &[u8] = b"0123456789bcdfghjkmnpqrstvwxyz";

/// Changes this close together are sent as one.
const GAP: Duration = Duration::from_secs(10);
/// Every table of a big tournament goes to every phone, so stats are not sent after each result. Scores and standings are.
const STATS_GAP: Duration = Duration::from_secs(60);
const WAITS: [u64; 5] = [5, 15, 30, 60, 120];
/// With nothing to send, how often to see that the page is still there.
const CHECK: Duration = Duration::from_secs(5 * 60);
/// The account's allowance is spent. Asking again soon would only spend more.
const OVER_LIMIT_WAIT: u64 = 300;
/// How long to leave a copy alone that has nowhere to put box scores. The director may bring it up to date.
const AGAIN: Duration = Duration::from_secs(10 * 60);
/// Box scores are sent in parts of about this many bytes, well under what any copy takes.
const BOXES_AT_ONCE: usize = 500_000;

/// Where to publish. Kept in the tournament file.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Saved {
    pub origin: String,
    pub publication: String,
    pub credential: String,
    pub on: bool,
    /// On the copy that QBSheet runs, where Director can start the same page again if the server loses it.
    #[serde(default)]
    pub hosted: bool,
    /// What the director chose to put on it.
    #[serde(default)]
    pub shows: Shows,
    /// Pages set up before this one. They are taken down, so that no old link stays public.
    #[serde(default)]
    pub replaced: Vec<Saved>,
}

/// What the director chose to put on the page. It goes along when the page moves.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Shows {
    /// Rounds before they start.
    pub ahead: bool,
    /// Players' names and stats, shown unless the director turns them off. A page saved without saying keeps them off.
    #[serde(default)]
    pub players: bool,
    /// How many rounds had started when the director said it was over. Starting another opens the page again.
    pub over: Option<usize>,
    /// Oldest first.
    pub notes: Vec<LiveNote>,
}

/// Something the director told everyone who follows the page.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct LiveNote {
    /// When, in milliseconds since 1970. It is also what the note is called.
    pub at: i64,
    pub text: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
#[serde(tag = "set", rename_all = "kebab-case")]
pub enum LiveChange {
    Ahead { on: bool },
    Players { on: bool },
    Over { on: bool },
    Say { text: String },
    TakeBack { at: i64 },
}

/// The oldest note gives way to a new one after this many.
const MAX_NOTES: usize = 50;

impl Default for Shows {
    fn default() -> Shows {
        Shows { ahead: false, players: true, over: None, notes: vec![] }
    }
}

impl Shows {
    pub fn is_over(&self, t: &Tournament) -> bool {
        self.over == Some(t.started.len())
    }

    /// Make a change, or say why not.
    pub fn change(&mut self, change: LiveChange, t: &Tournament, now: i64) -> Result<(), String> {
        match change {
            LiveChange::Ahead { on } => self.ahead = on,
            LiveChange::Players { on } => self.players = on,
            LiveChange::Over { on } => self.over = on.then_some(t.started.len()),
            LiveChange::Say { text } => {
                let text = crate::messages::tidy(&text)?;
                let at = self.notes.last().map_or(now, |n| now.max(n.at + 1));
                self.notes.push(LiveNote { at, text });
                let extra = self.notes.len().saturating_sub(MAX_NOTES);
                self.notes.drain(..extra);
            }
            LiveChange::TakeBack { at } => self.notes.retain(|n| n.at != at),
        }
        Ok(())
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
#[serde(rename_all = "kebab-case")]
pub enum LiveStatus {
    Off,
    Connecting,
    On,
    /// It cannot be reached, or is too slow. The page is out of date until it can.
    Behind,
    OverLimit,
    /// It does not accept this tournament any more.
    Refused,
    /// Whoever runs the copy took the page down.
    Removed,
}

/// What the publishing thread says.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum News {
    Status(LiveStatus),
    /// Whether the director's own copy is older than this Director.
    Old(bool),
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct LiveView {
    pub status: LiveStatus,
    /// Where it is, once it has been set up.
    pub host: Option<String>,
    /// The page to share.
    pub link: Option<String>,
    /// On the copy that QBSheet runs, and not the director's own.
    pub hosted: bool,
    /// Rounds show before they start.
    pub ahead: bool,
    /// Players' names and stats show.
    pub players: bool,
    /// The director said the tournament is over, and no round has started since.
    pub over: bool,
    /// Newest first.
    pub notes: Vec<LiveNote>,
    /// The director's own copy is older than this Director.
    pub old: bool,
}

/// The most of a team's players that QBLive takes.
const MAX_PLAYERS: usize = 32;
/// How many replaced pages are remembered.
const MAX_REPLACED: usize = 8;

/// The page a credential publishes to. Must match `publicationIdFor` in apps/qblive-backend-cloudflare/src/ids.ts.
///
/// Made from the credential, so nobody else can take the address, even on a server that has lost everything.
fn publication_for(credential: &str) -> String {
    let hash = Sha256::digest(format!("qbsheet live v1/{credential}"));
    hash.iter().take(20).map(|b| LETTERS[usize::from(*b) % LETTERS.len()] as char).collect()
}

impl Saved {
    /// A new page. It is started when it is first published, so this needs no internet.
    pub fn hosted(origin: &str) -> Saved {
        let credential = hex(&crate::random::<32>());
        let publication = publication_for(&credential);
        Saved { origin: origin.into(), publication, credential, on: true, hosted: true, shows: Shows::default(), replaced: vec![] }
    }

    /// Only where it is. What it shows is in [`Public`], and changing that is not a new page.
    pub fn place(&self) -> Saved {
        Saved { shows: Shows::default(), ..self.clone() }
    }

    /// Remember the page this one takes over from.
    pub fn after(mut self, old: Saved) -> Saved {
        if old.publication == self.publication {
            self.replaced = old.replaced;
            return self;
        }
        self.shows = old.shows.clone();
        self.replaced = old.replaced.clone();
        self.replaced.push(Saved { replaced: vec![], on: false, ..old.place() });
        let extra = self.replaced.len().saturating_sub(MAX_REPLACED);
        self.replaced.drain(..extra);
        self
    }
}

/// The newest facts, and where they go. `to` is `None` while Live is off.
#[derive(Debug, Clone, Default)]
pub struct Feed {
    pub to: Option<Saved>,
    pub public: Arc<Public>,
    /// Pages to take down, whether Live is on or off.
    pub replaced: Vec<Saved>,
    /// The page of a Live that is turned off. It stays here until it is turned on again.
    pub hide: Option<Saved>,
}

/// Everything a public page is made from.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Public {
    facts: Tournament,
    /// Worked out from the whole tournament: the order can turn on rules and box scores that stay private.
    standings: Vec<Value>,
    /// Games being played, with their scores so far.
    playing: Vec<Value>,
    /// When the first round started, in milliseconds since 1970, in case nobody gave a date.
    began: Option<i64>,
    /// Show rounds before they start.
    ahead: bool,
    statistics: Vec<Value>,
    /// The box score of each finished game that has one, by the game's id.
    boxes: BTreeMap<String, Value>,
    /// Everyone with stats, and their team. Empty unless the director shows players.
    players: Vec<(TeamId, String)>,
    over: bool,
    notes: Vec<LiveNote>,
}

pub fn public(t: &Tournament, live: &Live, shows: &Shows) -> Public {
    let facts = facts(t);
    // A stage nobody has started may still have secret brackets. Two divisions can call theirs the same.
    let begun = |id: StageId| t.stage(id).is_some_and(|s| (s.rounds.0..=s.rounds.1).any(|round| shown(&facts, round)));
    let (mut standings, mut statistics, mut boxes, mut players) = (vec![], vec![], BTreeMap::new(), vec![]);
    for division in t.fields() {
        let report = reports(&t.field(division));
        let named = division.and_then(|d| t.division(d));
        standings.extend(tables::of_division(tables::standings(&report, &begun), named));
        statistics.extend(tables::of_division(tables::stats(&report, shows.players, shows.is_over(t)), named));
        boxes.extend(tables::boxes(&report, shows.players));
        if shows.players {
            players.extend(report.players.iter().map(|p| (p.team, p.name.clone())));
        }
    }
    let playing = playing(&facts, live);
    Public {
        standings,
        playing,
        began: live.began.values().min().copied(),
        ahead: shows.ahead,
        statistics,
        boxes,
        players,
        over: shows.is_over(t),
        notes: shows.notes.clone(),
        facts,
    }
}

fn playing(t: &Tournament, live: &Live) -> Vec<Value> {
    let games = t.games.iter().filter(|g| shown(t, g.round) && !t.results.contains_key(&g.id) && !t.is_off(g));
    games
        .filter_map(|g| {
            let (now, sides) = (live.games.get(&g.id)?, t.sides(g)?);
            let teams = sides.map(|id| format!("team-{id}"));
            let scores: Vec<Value> = teams.iter().zip(now.points).map(|(team, score)| json!({ "teamId": team, "score": score })).collect();
            Some(json!({
                "gameId": format!("game-{}", g.id), "roundId": format!("round-{}", g.round), "teamIds": teams,
                "roomId": g.room.map(|r| format!("room-{r}")), "scores": scores, "tossupsRead": now.question,
            }))
        })
        .collect()
}

/// Rounds appear once the director starts them.
fn shown(t: &Tournament, round: u32) -> bool {
    t.started.contains(&round) || t.games.iter().any(|g| g.round == round && t.results.contains_key(&g.id))
}

/// A copy with only what a public page may use. It is built from named parts, so something added to a
/// tournament later stays private until someone decides otherwise.
fn facts(t: &Tournament) -> Tournament {
    let team = |x: &Team| Team { id: x.id, name: x.name.clone(), school: x.school.clone(), players: vec![], dropped: x.dropped, tags: vec![], division: x.division };
    let result = |r: &GameResult| GameResult { points: r.points, outcome: r.outcome, source: Source::Director, tossups: None, qbj: None };
    let division = |d: &Division| Division { id: d.id, name: d.name.clone(), ..Division::default() };
    Tournament {
        name: t.name.clone(),
        divisions: t.divisions.iter().map(division).collect(),
        teams: t.teams.iter().map(team).collect(),
        rooms: t.rooms.clone(),
        stages: t.stages.clone(),
        games: t.games.clone(),
        started: t.started.clone(),
        results: t.results.iter().map(|(id, r)| (*id, result(r))).collect(),
        ties: t.ties.clone(),
        breaks: t.breaks.clone(),
        rules: t.rules.clone(),
        times: t.times.clone(),
        details: Details { date: t.details.date.clone(), place: t.details.place.clone(), ..Details::default() },
        ..Tournament::default()
    }
}

pub fn link(s: &Saved) -> String {
    let origin = s.origin.replace(':', "%3A").replace('/', "%2F");
    format!("https://live.qbsheet.com/t/{}?b={origin}&v=1", s.publication)
}

/// Publish for as long as the other end of `feed` exists.
pub fn start(feed: watch::Receiver<Feed>, tell: impl Fn(News) + Send + 'static) -> std::io::Result<()> {
    let run = move || {
        let Ok(runtime) = tokio::runtime::Builder::new_current_thread().enable_all().build() else { return };
        runtime.block_on(serve(feed, tell));
        // A name lookup may still be stuck. Nobody waits for it.
        runtime.shutdown_background();
    };
    std::thread::Builder::new().name("live".into()).spawn(run).map(drop)
}

async fn serve(mut feed: watch::Receiver<Feed>, tell: impl Fn(News)) {
    let status = |s| tell(News::Status(s));
    let mut sent: Option<Feed> = None;
    let mut page = Page::default();
    // The page has to be sent again though nothing changed.
    let mut again = false;
    let mut failures = 0;
    let mut taking_down = HashSet::new();
    loop {
        let now = feed.borrow_and_update().clone();
        for old in &now.replaced {
            if taking_down.insert(old.publication.clone()) {
                // On its own, so that a copy that is gone cannot hold up the page that is wanted now.
                tokio::spawn(take_down(old.clone()));
            }
        }
        let Some(to) = now.to.clone() else {
            status(LiveStatus::Off);
            failures = 0;
            sent = None;
            // Hiding the page takes it away, on QBSheet's copy by deleting it. All of it goes again when it is back.
            page.forget();
            // Asked until the page says it is hidden. Being off is saved, so this goes on after a restart.
            if let Some(old) = &now.hide {
                tokio::select! {
                    () = take_down(old.clone()) => {}
                    () = changed(feed.clone(), None) => {}
                }
            }
            if feed.changed().await.is_err() {
                return;
            }
            continue;
        };
        let same_place = sent.as_ref().is_some_and(|s| s.to.as_ref() == Some(&to));
        if same_place && !again && !page.owed_stats && sent.as_ref().is_some_and(|s| s.public == now.public) {
            match tokio::time::timeout(CHECK, feed.changed()).await {
                Ok(Ok(())) => {}
                Ok(Err(_)) => return,
                Err(_) => again = !is_there(&to, page.revision).await,
            }
            continue;
        }
        if std::mem::take(&mut again) {
            page.forget();
        }
        if !same_place && failures == 0 {
            status(LiveStatus::Connecting);
        }
        if page.id != to.publication {
            page = Page { id: to.publication.clone(), ..Page::default() };
        }
        let said = tokio::select! {
            said = publish(&to, &now.public, &mut page) => said,
            // The director's switch works at once, however slow the page is.
            () = changed(feed.clone(), Some(&to)) => {
                if feed.has_changed().is_err() {
                    return;
                }
                failures = 0;
                continue;
            }
        };
        status(said);
        let wait = match said {
            LiveStatus::On => {
                failures = 0;
                sent = Some(now);
                if !page.checked {
                    page.checked = true;
                    tell(News::Old(!to.hosted && is_old(&to).await));
                }
                GAP
            }
            _ => {
                let wait = if said == LiveStatus::OverLimit { OVER_LIMIT_WAIT } else { WAITS[failures.min(WAITS.len() - 1)] };
                failures += 1;
                Duration::from_secs(wait)
            }
        };
        // New scores wait their turn. A new setting does not.
        let _ = tokio::time::timeout(wait, feed.wait_for(|f| f.to.as_ref() != Some(&to))).await;
        if feed.has_changed().is_err() {
            return;
        }
    }
}

/// Unpublish a page nobody should see any more, however long it takes to reach.
async fn take_down(old: Saved) {
    for wait in WAITS.iter().chain(std::iter::repeat(&OVER_LIMIT_WAIT)) {
        // Refused or not found means there is nothing of ours left there to hide.
        if let Some((200 | 401 | 403 | 404, _)) = manage(&old, "POST", "/unpublish", "{}".into()).await {
            return;
        }
        tokio::time::sleep(Duration::from_secs(*wait)).await;
    }
}

/// Until Live has somewhere else to go than `to`, or the tournament closes.
async fn changed(mut feed: watch::Receiver<Feed>, to: Option<&Saved>) {
    let _ = feed.wait_for(|f| f.to.as_ref() != to).await;
}

async fn manage(to: &Saved, method: &str, action: &str, body: String) -> Option<(u16, String)> {
    let url = format!("{}/qblive/v1/manage/tournaments/{}{action}", to.origin, to.publication);
    let bearer = format!("Bearer {}", to.credential);
    ask(method, &url, &[("authorization", &bearer), ("content-type", "application/json")], body).await
}

/// What a page has now, as far as Director knows.
#[derive(Default)]
struct Page {
    id: String,
    revision: u64,
    /// `None` until all of it has been sent, and after any doubt about what arrived.
    sections: Option<Map<String, Value>>,
    /// It says that the tournament is over.
    over: bool,
    /// Its release was asked for.
    checked: bool,
    /// The box scores it has, by the game's id, each with its version. `None` after any doubt.
    boxes: Option<BTreeMap<String, String>>,
    /// When it last turned out to have nowhere to put them.
    no_boxes: Option<Instant>,
    /// When it last turned out to take fewer tables than this Director has.
    few_tables: Option<Instant>,
    /// When it last got stats.
    stats_at: Option<Instant>,
    /// It has older stats than Director, and gets the new ones once `STATS_GAP` has passed.
    owed_stats: bool,
}

impl Page {
    /// Send all of it again.
    fn forget(&mut self) {
        self.sections = None;
        self.boxes = None;
    }
}

/// Send what changed since the last time, or everything when that is not known.
async fn publish(to: &Saved, t: &Public, page: &mut Page) -> LiveStatus {
    let mut now = sections(t, &to.publication, &TimeZone::system());
    let few = page.few_tables.is_some_and(|at| at.elapsed() < AGAIN);
    fit(&mut now, if few { tables::MAX_TABLES_BEFORE } else { tables::MAX_TABLES });
    // Starting a page, putting right a wrong count and leaving out tables can all be needed before it is accepted.
    for _ in 0..5 {
        // Box scores go first, so that a phone can open one as soon as it hears of it.
        let Some((code, answer)) = send_boxes(to, &t.boxes, page).await else { return LiveStatus::Behind };
        match code {
            200 => {}
            404 if to.hosted => {
                page.forget();
                match begin(to).await {
                    Ok(()) => continue,
                    Err(why) => return why,
                }
            }
            // A copy from before release 3 does not take them. The scores must go on all the same.
            400 | 404 | 405 | 413 => page.no_boxes = Some(Instant::now()),
            _ => return refusal(to, code, &answer),
        }
        let next = page.revision + 1;
        let mut changed = page.sections.as_ref().map(|was| changes(was, &now));
        let same_end = page.over == t.over;
        page.owed_stats = false;
        if let Some(changed) = changed.as_mut().filter(|c| same_end && !t.over && stats_can_wait(c, page)) {
            changed.remove("statistics");
            page.owed_stats = true;
        }
        let answer = match changed {
            Some(changed) if changed.is_empty() && same_end => return LiveStatus::On,
            // A page that is over accepts nothing less than all of it.
            Some(changed) if same_end && !t.over => {
                let body = json!({ "baseRevision": page.revision, "revision": next, "generatedAt": timestamp(crate::now()), "sections": changed });
                send(to, "POST", "/sections", &body).await
            }
            _ => send(to, "PUT", "/snapshot", &snapshot(now.clone(), &to.publication, next, t.over)).await,
        };
        let Some((code, answer)) = answer else { return LiveStatus::Behind };
        match code {
            200 => {
                page.revision = next;
                let mut has = now;
                match page.sections.take().and_then(|mut was| was.remove("statistics")).filter(|_| page.owed_stats) {
                    Some(old) => _ = has.insert("statistics".into(), old),
                    None => page.stats_at = Some(Instant::now()),
                }
                page.sections = Some(has);
                page.over = t.over;
                return LiveStatus::On;
            }
            // The counts differ. The server's is ahead if Director was restarted or an answer was lost: carry on from
            // there. It is behind if the server was put back from a backup: phones have seen ours, so it does not go down.
            // It may also have been turned off, and have deleted everything.
            409 => {
                page.revision = answer["currentRevision"].as_u64().unwrap_or(next).max(page.revision);
                page.forget();
            }
            // Not started yet, or the server lost it. The count goes on, so that phones notice the difference.
            404 if to.hosted => {
                page.forget();
                if let Err(why) = begin(to).await {
                    return why;
                }
            }
            // A copy from before release 4 refuses all of it for having too many tables.
            400 if ["standings", "statistics"].iter().any(|s| now[*s].as_array().is_some_and(|x| x.len() > tables::MAX_TABLES_BEFORE)) => {
                page.few_tables = Some(Instant::now());
                fit(&mut now, tables::MAX_TABLES_BEFORE);
                // The box scores were taken before this, and are not sent again.
                page.sections = None;
            }
            _ => {
                if !matches!(code, 401 | 403 | 404 | 429) {
                    page.forget();
                }
                return refusal(to, code, &answer);
            }
        }
    }
    LiveStatus::Behind
}

fn fit(sections: &mut Map<String, Value>, most: usize) {
    for name in ["standings", "statistics"] {
        if let Some(tables) = sections.get_mut(name).and_then(Value::as_array_mut) {
            tables::fit(tables, most);
        }
    }
}

/// What it means that a page did not take something.
fn refusal(to: &Saved, code: u16, answer: &Value) -> LiveStatus {
    match code {
        429 if !to.hosted => LiveStatus::OverLimit,
        403 if answer["error"] == "removed" => LiveStatus::Removed,
        401 | 403 | 404 => LiveStatus::Refused,
        _ => LiveStatus::Behind,
    }
}

async fn send(to: &Saved, method: &str, action: &str, body: &Value) -> Option<(u16, Value)> {
    let (code, answer) = manage(to, method, action, body.to_string()).await?;
    Some((code, serde_json::from_str(&answer).unwrap_or_default()))
}

/// Send the box scores that a page does not have yet, and take off those it should not have any more.
///
/// What arrived is remembered part by part. QBSheet's copy takes only so many requests a minute, so a long
/// day's box scores have to carry on from where they were stopped.
async fn send_boxes(to: &Saved, boxes: &BTreeMap<String, Value>, page: &mut Page) -> Option<(u16, Value)> {
    if page.no_boxes.is_some_and(|at| at.elapsed() < AGAIN) {
        return Some((200, Value::Null));
    }
    let versions: BTreeMap<String, String> = boxes.iter().map(|(id, b)| (id.clone(), version(b))).collect();
    let mut replace = page.boxes.is_none();
    let had = page.boxes.clone().unwrap_or_default();
    let gone = had.keys().filter(|id| !versions.contains_key(*id)).map(|id| (id, &Value::Null));
    let new = boxes.iter().filter(|(id, _)| had.get(*id) != versions.get(*id));
    // Taken from the end, so what is gone goes first and makes room.
    let mut left: Vec<(&String, &Value)> = new.chain(gone).collect();
    while replace || !left.is_empty() {
        let (mut part, mut size) = (Map::new(), 0);
        while size < BOXES_AT_ONCE {
            let Some((id, body)) = left.pop() else { break };
            size += body.to_string().len();
            part.insert(id.clone(), body.clone());
        }
        let ids: Vec<String> = part.keys().cloned().collect();
        // In doubt until it is answered for. A part whose answer is lost is sent again, or taken off.
        if let Some(has) = &mut page.boxes {
            has.extend(ids.iter().map(|id| (id.clone(), String::new())));
        }
        let (code, answer) = send(to, "POST", "/games", &json!({ "replace": replace, "games": part })).await?;
        if code != 200 {
            return Some((code, answer));
        }
        replace = false;
        let has = page.boxes.get_or_insert_with(BTreeMap::new);
        for id in ids {
            match versions.get(&id) {
                Some(version) => _ = has.insert(id, version.clone()),
                None => _ = has.remove(&id),
            }
        }
    }
    page.boxes = Some(versions);
    Some((200, Value::Null))
}

/// Changes whenever a box score does, so that a phone knows when to ask for it again.
fn version(body: &Value) -> String {
    hex(&Sha256::digest(body.to_string())[..6])
}

/// Names that were taken off cannot wait, and neither can the first stats of the day.
fn stats_can_wait(changed: &Map<String, Value>, page: &Page) -> bool {
    let has_some = page.sections.as_ref().and_then(|s| s.get("statistics")?.as_array()).is_some_and(|tables| !tables.is_empty());
    let lately = page.stats_at.is_some_and(|at| at.elapsed() < STATS_GAP);
    changed.contains_key("statistics") && !changed.contains_key("teams") && has_some && lately
}

fn changes(was: &Map<String, Value>, now: &Map<String, Value>) -> Map<String, Value> {
    now.iter().filter(|(name, value)| was.get(*name) != Some(*value)).map(|(name, value)| (name.clone(), value.clone())).collect()
}

/// Start a page on the copy that QBSheet runs. Asking again for the same page changes nothing.
async fn begin(to: &Saved) -> Result<(), LiveStatus> {
    let body = json!({ "publicationId": to.publication, "managementToken": to.credential }).to_string();
    let url = format!("{}/qblive/v1/manage/claim", to.origin);
    match ask("POST", &url, &[("content-type", "application/json")], body).await {
        Some((200, _)) => Ok(()),
        Some((403, answer)) if answer.contains("\"removed\"") => Err(LiveStatus::Removed),
        Some((400 | 401 | 403, _)) => Err(LiveStatus::Refused),
        _ => Err(LiveStatus::Behind),
    }
}

async fn is_there(to: &Saved, revision: u64) -> bool {
    let url = format!("{}/qblive/v1/tournaments/{}/manifest", to.origin, to.publication);
    let Some((200, text)) = ask("GET", &url, &[], String::new()).await else { return false };
    // A server put back from a backup still has the page, as it was some time ago.
    serde_json::from_str::<Value>(&text).is_ok_and(|said| said["revision"].as_u64() == Some(revision))
}

/// Whether a director's own copy is missing changes that this Director knows of. No answer is not a reason to say so.
async fn is_old(to: &Saved) -> bool {
    let Some((200, text)) = ask("GET", &format!("{}/health", to.origin), &[], String::new()).await else { return false };
    let said: Value = serde_json::from_str(&text).unwrap_or_default();
    said["service"] == "qblive" && said["release"].as_u64().unwrap_or(1) < RELEASE
}

/// Become the publisher of a new page on a copy that a director has just deployed.
pub async fn claim(origin: &str, token: &str) -> Result<Saved, String> {
    // A copy from before release 2 ignores this credential and answers with one of its own.
    let brought = hex(&crate::random::<32>());
    let publication = publication_for(&brought);
    let body = json!({ "setupToken": token, "publicationId": publication, "managementToken": brought }).to_string();
    let url = format!("{origin}/qblive/v1/manage/claim");
    let answer = ask("POST", &url, &[("content-type", "application/json")], body).await;
    let Some((code, text)) = answer else {
        return Err(format!("Director could not reach {}. Check the address and your internet.", host(origin)));
    };
    let said: Value = serde_json::from_str(&text).unwrap_or_default();
    match (code, said["managementToken"].as_str()) {
        (200, Some(credential)) => Ok(Saved { origin: origin.into(), publication, credential: credential.into(), on: true, hosted: false, shows: Shows::default(), replaced: vec![] }),
        (401, _) => Err("That is not the setup token you gave Cloudflare.".into()),
        (403, _) if said["error"] == "forbidden" => Err("That copy has no setup token. In Cloudflare, give it a secret named QBLIVE_SETUP_TOKEN.".into()),
        (429, _) => Err("That Cloudflare account has used up its allowance for today.".into()),
        _ => Err("That is not the address of QBSheet Live. Copy the one Cloudflare shows after it deploys.".into()),
    }
}

/// The whole page, as docs/QBLIVE.md describes it.
fn snapshot(sections: Map<String, Value>, publication: &str, revision: u64, over: bool) -> Value {
    let mut page = json!({
        "protocolVersion": 1, "publicationId": publication, "revision": revision, "generatedAt": timestamp(crate::now()), "final": over,
        "capabilities": { "snapshot": true, "events": true, "stream": true, "applePush": false },
    });
    if let Some(page) = page.as_object_mut() {
        page.extend(sections);
    }
    page
}

/// The page's parts. Each is sent again only when it changes.
fn sections(public: &Public, publication: &str, zone: &TimeZone) -> Map<String, Value> {
    let t = &public.facts;
    // Times are in this computer's time zone. Without a date from the director, the day is the one that round 1 started.
    let day: Option<Date> = t.details.date.parse().ok().or_else(|| {
        Some(Timestamp::from_millisecond(public.began?).ok()?.to_zoned(zone.clone()).date())
    });
    let at = |minutes: u32| -> Option<String> {
        let (hour, minute) = (i8::try_from(minutes / 60).ok()?, i8::try_from(minutes % 60).ok()?);
        // Something planned for after midnight has no time rather than a wrong one.
        let when = day?.to_datetime(Time::new(hour, minute, 0, 0).ok()?).to_zoned(zone.clone()).ok()?;
        Some(timestamp(when.timestamp().as_millisecond()))
    };
    let some = |text: &str| Some(text.trim().to_string()).filter(|x| !x.is_empty());
    let games: Vec<(&Game, [TeamId; 2])> =
        t.games.iter().filter(|g| public.ahead || shown(t, g.round)).filter_map(|g| Some((g, t.sides(g)?))).collect();
    let status = if public.over {
        "complete"
    } else if !games.iter().any(|(g, _)| shown(t, g.round)) {
        "upcoming"
    } else if t.games.iter().all(|g| t.is_settled(g)) {
        "complete"
    } else {
        "in-progress"
    };
    let ids = |s: &[TeamId; 2]| s.map(|id| format!("team-{id}"));
    let schedule: Vec<Value> = games
        .iter()
        .map(|(g, sides)| {
            let stage = t.stage(g.stage);
            let group = stage.filter(|s| s.groups.len() > 1).and_then(|s| s.groups.get(g.group));
            let division = stage.and_then(|s| t.division(s.division?));
            // Like the tables, it says which division it is in to a page that knows nothing of them.
            let pool = [division.map(|d| d.name.as_str()), group.map(|x| x.name.as_str())].into_iter().flatten().collect::<Vec<_>>().join(": ");
            let pool_id = group.map(|_| format!("stage-{}-{}", g.stage, g.group)).or_else(|| Some(tables::division_id(division?.id)));
            let state = match () {
                () if t.results.contains_key(&g.id) => "final",
                () if t.is_off(g) => "cancelled",
                () if !shown(t, g.round) => "upcoming",
                () => "live",
            };
            json!({
                "id": format!("game-{}", g.id), "roundId": format!("round-{}", g.round), "roundName": format!("Round {}", g.round),
                "roundNumber": g.round, "sequence": g.round * 2, "phaseId": format!("stage-{}", g.stage), "phaseName": stage.map(|s| &s.name),
                "poolId": pool_id, "poolName": some(&pool),
                "teamIds": ids(sides), "roomId": g.room.map(|r| format!("room-{r}")), "scheduledStart": t.planned_past_midnight(g.round).and_then(at), "state": state,
            })
        })
        .collect();
    let results: Vec<Value> = games
        .iter()
        .filter_map(|(g, sides)| {
            let r = t.results.get(&g.id)?;
            // Live's pages tell who won from the scores, so a forfeit is one to nothing, or level if both did.
            let points = match r.outcome {
                Outcome::Played => r.points,
                Outcome::FirstForfeits => [0, 1],
                Outcome::SecondForfeits => [1, 0],
                Outcome::BothForfeit => [0, 0],
            };
            let scores: Vec<Value> = ids(sides).iter().zip(points).map(|(team, score)| json!({ "teamId": team, "score": score })).collect();
            let outcome = if r.outcome == Outcome::Played { "played" } else { "forfeit" };
            let id = format!("game-{}", g.id);
            let mut result = json!({ "gameId": id, "roundId": format!("round-{}", g.round), "scores": scores, "outcome": outcome, "acceptedAt": null });
            if let Some(body) = public.boxes.get(&id) {
                result["box"] = version(body).into();
            }
            Some(result)
        })
        .collect();
    // A break is over once a later round has started. Rounds take the even places in the day and breaks the odd ones.
    let breaks = t.breaks.iter().filter(|b| public.ahead || shown(t, b.after_round)).filter(|b| !t.started.iter().any(|r| *r > b.after_round));
    let timeline: Vec<Value> = breaks
        .map(|b| {
            let start = t.planned_past_midnight(b.after_round).map(|round| round + t.times.each);
            let end = start.map(|x| x + b.minutes).filter(|_| b.minutes > 0);
            let kind = if b.name.to_lowercase().contains("lunch") { "lunch" } else { "break" };
            json!({
                "id": format!("break-{}", b.after_round), "type": kind, "title": b.name, "description": null, "sequence": b.after_round * 2 + 1,
                "scheduledStart": start.and_then(at), "scheduledEnd": end.and_then(at), "teamIds": [], "roomId": null, "location": null,
            })
        })
        .collect();
    let notes: Vec<Value> = public
        .notes
        .iter()
        .rev()
        .map(|n| {
            json!({
                "id": format!("note-{}", n.at), "title": n.text, "body": "", "severity": "important", "publishedAt": timestamp(n.at),
                "updatedAt": null, "expiresAt": null, "audienceTeamIds": [],
            })
        })
        .collect();
    let team = |x: &Team| {
        let mut team = json!({ "id": format!("team-{}", x.id), "name": x.name, "organization": x.school, "seed": null });
        if let Some(d) = x.division {
            team["divisionId"] = tables::division_id(d).into();
        }
        with_players(team, public)
    };
    let mut page = json!({
        "tournament": {
            "id": publication, "name": t.name, "date": day.map(|d| d.to_string()), "venue": some(&t.details.place), "organizer": null,
            "timeZone": zone.iana_name().unwrap_or("UTC"), "status": status,
        },
        "teams": t.teams.iter().map(team).collect::<Vec<_>>(),
        "rooms": t.rooms.iter().map(|r| json!({ "id": format!("room-{}", r.id), "name": r.name, "building": null, "directions": null })).collect::<Vec<_>>(),
        "schedule": schedule, "results": results, "standings": public.standings, "liveGames": public.playing,
        "timeline": timeline, "statistics": public.statistics, "announcements": notes,
    });
    if !t.divisions.is_empty() {
        page["tournament"]["divisions"] = t.divisions.iter().map(|d| json!({ "id": tables::division_id(d.id), "name": d.name })).collect();
    }
    let Value::Object(sections) = page else { return Map::new() };
    sections
}

/// Stays the same all day, so that a phone can remember whom it follows.
fn player_id(team: TeamId, name: &str) -> String {
    let hash = Sha256::digest(format!("{team}/{}", name.to_lowercase()));
    format!("player-{}", hex(&hash[..8]))
}

/// A team with those of its players who have stats, if the director shows players.
fn with_players(mut team: Value, public: &Public) -> Value {
    if public.players.is_empty() {
        return team;
    }
    let mut names: Vec<(&str, String)> =
        public.players.iter().filter(|(of, _)| team["id"] == format!("team-{of}")).map(|(of, name)| (name.as_str(), player_id(*of, name))).collect();
    names.sort_unstable();
    names.truncate(MAX_PLAYERS);
    let id_of_team = team["id"].clone();
    team["players"] = names.into_iter().map(|(name, id)| json!({ "id": id, "name": name, "teamId": id_of_team })).collect();
    team
}

/// Milliseconds since 1970 as `2026-12-27T15:04:05Z`.
fn timestamp(ms: i64) -> String {
    let (days, second) = (ms.div_euclid(86_400_000), ms.rem_euclid(86_400_000) / 1000);
    // Howard Hinnant's civil_from_days, for days since 1970.
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let (day, month) = (doy - (153 * mp + 2) / 5 + 1, if mp < 10 { mp + 3 } else { mp - 9 });
    let year = yoe + era * 400 + i64::from(month <= 2);
    format!("{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}Z", second / 3600, second / 60 % 60, second % 60)
}

#[cfg(test)]
mod tests {
    use super::*;
    use qb_engine::view::LiveGame;
    use qb_engine::history::{Actor, History};

    #[test]
    fn a_forfeit_is_won_by_the_team_that_turned_up() {
        let mut h = History::default();
        let mut go = |command: Command| {
            let record = h.prepare(&command, Actor::Director, 0).unwrap().unwrap();
            h.commit(record);
            h.state().clone()
        };
        go(Command::AddTeams { text: "East\nWest".into(), division: None, force: false });
        go(Command::SetRoomCount { count: 1 });
        go(Command::ChoosePlan { division: None, shape: qb_engine::plan::Shape::RoundRobin { legs: 1, last_game: false }, force: false });
        let t = go(Command::StartRound { round: 1 });
        let game = t.games[0].id;
        let t = go(Command::EnterResult { game, points: [0, 0], outcome: Outcome::FirstForfeits, sheet: None, settles: false, force: false });
        let scores = sections(&public(&t, &Live::default(), &Shows::default()), "p", &TimeZone::UTC)["results"][0]["scores"].clone();
        assert_eq!((&scores[0]["score"], &scores[1]["score"]), (&json!(0), &json!(1)));
    }

    #[test]
    fn a_page_turned_off_is_asked_again_until_it_is_hidden() {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let origin = format!("http://{}", listener.local_addr().unwrap());
        let old = Saved { origin, publication: "p".into(), credential: "c".into(), on: false, hosted: false, shows: Shows::default(), replaced: vec![] };
        let (feed, to_serve) = watch::channel(Feed { hide: Some(old), ..Feed::default() });
        start(to_serve, |_| {}).unwrap();
        let (heard, said) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            for (stream, answer) in listener.incoming().zip(["503 Busy", "200 OK"]) {
                let mut stream = stream.unwrap();
                let mut request = [0; 2048];
                let read = stream.read(&mut request).unwrap();
                write!(stream, "HTTP/1.1 {answer}\r\ncontent-length: 0\r\nconnection: close\r\n\r\n").unwrap();
                heard.send(String::from_utf8_lossy(&request[..read]).into_owned()).unwrap();
            }
        });
        for _ in 0..2 {
            let request = said.recv_timeout(Duration::from_secs(20)).unwrap();
            assert!(request.starts_with("POST /qblive/v1/manage/tournaments/p/unpublish"), "{request}");
        }
        drop(feed);
    }

    /// A server that gives each request the next answer, and says what it was asked.
    fn server(answers: Vec<(&'static str, &'static str)>) -> (String, std::sync::mpsc::Receiver<String>) {
        use std::io::{BufRead, BufReader, Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let origin = format!("http://{}", listener.local_addr().unwrap());
        let (heard, said) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            for (stream, (status, answer)) in listener.incoming().zip(answers) {
                let mut stream = BufReader::new(stream.unwrap());
                let mut asked = String::new();
                stream.read_line(&mut asked).unwrap();
                let mut length = 0u64;
                loop {
                    let mut line = String::new();
                    stream.read_line(&mut line).unwrap();
                    if line.trim().is_empty() {
                        break;
                    }
                    if let Some(n) = line.to_ascii_lowercase().strip_prefix("content-length:") {
                        length = n.trim().parse().unwrap();
                    }
                }
                (&mut stream).take(length).read_to_string(&mut asked).unwrap();
                write!(stream.get_mut(), "HTTP/1.1 {status}\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{answer}", answer.len()).unwrap();
                let _ = heard.send(asked);
            }
        });
        (origin, said)
    }

    fn page_at(origin: String) -> Saved {
        Saved { origin, publication: "p".into(), credential: "c".into(), on: true, hosted: true, shows: Shows::default(), replaced: vec![] }
    }

    #[test]
    fn a_page_turned_on_again_is_sent_again() {
        let (origin, said) = server(vec![("200 OK", ""); 5]);
        let to = page_at(origin);
        let on = Feed { to: Some(to.clone()), ..Feed::default() };
        let (feed, to_serve) = watch::channel(on.clone());
        let (sent, published) = std::sync::mpsc::channel();
        start(to_serve, move |news| {
            if news == News::Status(LiveStatus::On) {
                let _ = sent.send(());
            }
        })
        .unwrap();
        let next = || said.recv_timeout(Duration::from_secs(20)).unwrap();
        // The box scores go first, and hiding the page deletes them too.
        assert!(next().starts_with("POST /qblive/v1/manage/tournaments/p/games"));
        assert!(next().starts_with("PUT /qblive/v1/manage/tournaments/p/snapshot"));
        published.recv_timeout(Duration::from_secs(20)).unwrap();
        feed.send_replace(Feed { hide: Some(to), ..Feed::default() });
        assert!(next().starts_with("POST /qblive/v1/manage/tournaments/p/unpublish"));
        // Nothing in the tournament has changed.
        feed.send_replace(on);
        assert!(next().starts_with("POST /qblive/v1/manage/tournaments/p/games"));
        assert!(next().starts_with("PUT /qblive/v1/manage/tournaments/p/snapshot"));
    }

    #[test]
    fn a_server_put_back_from_a_backup_is_brought_up_to_date() {
        let (origin, said) = server(vec![
            ("200 OK", r#"{"revision":2}"#),
            ("200 OK", ""),
            ("409 Conflict", r#"{"currentRevision":2}"#),
            ("200 OK", ""),
            ("200 OK", ""),
        ]);
        let to = page_at(origin);
        let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        let mut page = Page { id: "p".into(), revision: 5, sections: Some(Map::new()), ..Page::default() };
        assert!(!runtime.block_on(is_there(&to, page.revision)));
        assert_eq!(runtime.block_on(publish(&to, &Public::default(), &mut page)), LiveStatus::On);
        let asked: Vec<String> = said.iter().take(5).collect();
        assert!(asked[3].starts_with("POST /qblive/v1/manage/tournaments/p/games"), "{asked:?}");
        assert!(asked[4].starts_with("PUT /qblive/v1/manage/tournaments/p/snapshot"), "{asked:?}");
        // Above what phones have already seen, not only above what the server has.
        assert_eq!(page.revision, 6);
    }

    #[test]
    fn box_scores_carry_on_from_where_they_were_stopped() {
        let (origin, said) = server(vec![("200 OK", ""), ("429 Too Many Requests", ""), ("200 OK", ""), ("200 OK", "")]);
        let to = page_at(origin);
        // Each is too big to go with the other.
        let long = |id: &str| (id.to_owned(), json!("x".repeat(BOXES_AT_ONCE)));
        let public = Public { boxes: [long("game-1"), long("game-2")].into(), ..Public::default() };
        let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        let mut page = Page { id: "p".into(), ..Page::default() };
        assert_eq!(runtime.block_on(publish(&to, &public, &mut page)), LiveStatus::Behind);
        assert_eq!(runtime.block_on(publish(&to, &public, &mut page)), LiveStatus::On);
        let asked: Vec<String> = said.iter().take(4).collect();
        // The part that arrived is not sent again, and the page is not emptied a second time.
        assert!(asked[2].contains(r#""replace":false"#) && asked[2].contains("game-1") && !asked[2].contains("game-2"));
        assert!(asked[3].starts_with("PUT /qblive/v1/manage/tournaments/p/snapshot"));
    }

    #[test]
    fn a_round_after_midnight_has_no_time() {
        let (mut t, live) = morning();
        t.times.start = Some(23 * 60 + 50);
        let page = sections(&public(&t, &live, &Shows { ahead: true, ..Shows::default() }), "p", &TimeZone::UTC);
        let starts = |round: &str| {
            let games = page["schedule"].as_array().unwrap().iter().filter(|g| g["roundId"] == round);
            games.map(|g| g["scheduledStart"].clone()).collect::<Vec<_>>()
        };
        assert_eq!(starts("round-1"), [json!("2026-07-04T23:50:00Z"), json!("2026-07-04T23:50:00Z")]);
        assert_eq!(starts("round-2"), [Value::Null, Value::Null]);
        assert_eq!(page["timeline"][0]["scheduledStart"], Value::Null);
    }

    #[test]
    fn standings_follow_rules_the_page_is_not_given() {
        let mut h = History::default();
        let mut go = |command: Command| {
            let record = h.prepare(&command, Actor::Director, 0).unwrap().unwrap();
            h.commit(record);
            h.state().clone()
        };
        go(Command::AddTeams { text: "A\nB\nC\nD".into(), division: None, force: false });
        go(Command::SetRoomCount { count: 2 });
        go(Command::ChoosePlan { division: None, shape: qb_engine::plan::Shape::RoundRobin { legs: 1, last_game: false }, force: false });
        go(Command::SetTieOrder { order: vec![TieStep::PointsAllowed] });
        let t = go(Command::StartRound { round: 1 });
        // Both winners have one win. The one that scored less gave up less.
        let [first, second] = [t.games[0].id, t.games[1].id];
        go(Command::EnterResult { game: first, points: [400, 300], outcome: Outcome::Played, sheet: None, settles: false, force: false });
        let t = go(Command::EnterResult { game: second, points: [200, 10], outcome: Outcome::Played, sheet: None, settles: false, force: false });
        let page = sections(&public(&t, &Live::default(), &Shows::default()), "p", &TimeZone::UTC);
        let top = &page["standings"][0]["rows"][0]["teamId"];
        assert_eq!(top, &json!(format!("team-{}", t.sides(&t.games[1]).unwrap()[0])));
    }

    /// Four teams, one round started and one game under way in it.
    fn morning() -> (Tournament, Live) {
        let mut h = History::default();
        let mut go = |command: Command| {
            let record = h.prepare(&command, Actor::Director, 0).unwrap().unwrap();
            h.commit(record);
            h.state().clone()
        };
        go(Command::AddTeams { text: "A\nB\nC\nD".into(), division: None, force: false });
        go(Command::SetRoomCount { count: 2 });
        go(Command::ChoosePlan { division: None, shape: qb_engine::plan::Shape::RoundRobin { legs: 1, last_game: false }, force: false });
        let mut t = go(Command::StartRound { round: 1 });
        t.breaks = vec![Break { after_round: 1, name: "Lunch".into(), minutes: 45 }];
        t.times = Times { start: Some(9 * 60), each: 30, ..Times::default() };
        t.details = Details { date: "2026-07-04".into(), place: " Greenwood High ".into(), question_set: "Secret set".into() };
        let games = [(t.games[0].id, LiveGame { points: [45, -5], question: 6 })].into();
        (t, Live { games, ..Live::default() })
    }

    #[test]
    fn a_page_has_scores_so_far_and_the_day() {
        let (t, live) = morning();
        let zone = TimeZone::fixed(jiff::tz::offset(-4));
        let page = sections(&public(&t, &live, &Shows::default()), "p", &zone);
        assert_eq!(page["liveGames"][0]["scores"][1]["score"], json!(-5));
        assert_eq!(page["liveGames"][0]["tossupsRead"], json!(6));
        assert_eq!(page["liveGames"].as_array().unwrap().len(), 1);
        assert_eq!((&page["tournament"]["date"], &page["tournament"]["venue"]), (&json!("2026-07-04"), &json!("Greenwood High")));
        assert_eq!(page["schedule"][0]["scheduledStart"], json!("2026-07-04T13:00:00Z"));
        let lunch = &page["timeline"][0];
        assert_eq!((&lunch["type"], &lunch["scheduledStart"], &lunch["scheduledEnd"]), (&json!("lunch"), &json!("2026-07-04T13:30:00Z"), &json!("2026-07-04T14:15:00Z")));
        assert!(!json!(page).to_string().contains("Secret set"));
    }

    #[test]
    fn later_rounds_show_only_if_the_director_wants() {
        let (t, live) = morning();
        let rounds = |ahead| {
            let page = sections(&public(&t, &live, &Shows { ahead, ..Shows::default() }), "p", &TimeZone::UTC);
            let states = page["schedule"].as_array().unwrap().iter().map(|g| g["state"].as_str().unwrap().to_string());
            states.collect::<Vec<_>>()
        };
        assert_eq!(rounds(false), ["live", "live"]);
        assert_eq!(rounds(true).iter().filter(|s| *s == "upcoming").count(), 4);
    }

    /// The morning, with the first game finished and a box score from its room.
    fn first_result() -> Tournament {
        let (mut t, _) = morning();
        let side = |who: &str, right: u32, bonus: i32| {
            json!({ "bonuses_heard": right, "bonus_points": bonus, "match_players": [{
                "player": { "name": who }, "tossups_heard": 20,
                "answer_counts": [{ "number": right, "answer": { "value": 10 } }],
            }] })
        };
        let qbj = json!({ "tossups_read": 20, "match_teams": [side("Dana Cruz", 8, 130), side("Lee Park", 5, 60)], "notes": "Fire drill" });
        t.teams[0].players = vec![Player { name: "Dana Cruz".into(), grade: "Sophomore".into(), ..Player::default() }];
        t.results.insert(t.games[0].id, GameResult { points: [210, 110], outcome: Outcome::Played, source: Source::Director, tossups: Some(20), qbj: Some(qbj) });
        t
    }

    fn labels(table: &Value) -> Vec<&str> {
        table["columns"].as_array().unwrap().iter().map(|c| c["label"].as_str().unwrap()).collect()
    }

    /// Every row of every table has as many cells as the table has columns, or a page refuses all of it.
    fn check_tables(tables: &Value) {
        for table in tables.as_array().unwrap() {
            for row in table["rows"].as_array().unwrap() {
                assert_eq!(row["cells"].as_array().unwrap().len(), table["columns"].as_array().unwrap().len(), "{table}");
            }
        }
    }

    #[test]
    fn every_stat_is_shown_but_players_only_if_the_director_wants() {
        let t = first_result();
        let of = |players| public(&t, &Live::default(), &Shows { players, ..Shows::default() });
        let (shown, hidden) = (of(true), of(false));
        let page = |public: &Public| json!([sections(public, "p", &TimeZone::UTC), public.boxes]).to_string();
        for private in ["Dana", "Lee Park", "players", "Sophomore", "Fire drill", "Secret set"] {
            assert!(!page(&hidden).contains(private), "{private}");
        }
        for private in ["Sophomore", "Fire drill", "Secret set"] {
            assert!(!page(&shown).contains(private), "{private}");
        }
        let titles = |p: &Public| p.statistics.iter().map(|x| x["title"].as_str().unwrap().to_string()).collect::<Vec<_>>();
        assert!(titles(&hidden).starts_with(&["Teams".into(), "Rounds".into()]), "{:?}", titles(&hidden));
        assert!(titles(&shown).starts_with(&["Teams".into(), "Players".into(), "Rounds".into(), "Most points by a player".into()]), "{:?}", titles(&shown));
        for short in ["W–L", "PPG", "PAPG", "Mrg", "10", "TUH", "PP20TUH", "BHrd", "BPts", "PPB"] {
            assert!(labels(&hidden.statistics[0]).contains(&short), "{short}");
        }
        assert!(labels(&hidden.standings[0]).contains(&"PPB"));
        let row = &shown.statistics[1]["rows"][0];
        assert_eq!((&row["cells"][1]["value"], &row["cells"][3]["display"]), (&json!("Dana Cruz"), &json!("1")));
        let sections = sections(&shown, "p", &TimeZone::UTC);
        assert_eq!(row["playerId"], sections["teams"].as_array().unwrap().iter().find(|x| x["id"] == row["teamId"]).unwrap()["players"][0]["id"]);
        [&sections["standings"], &sections["statistics"]].into_iter().for_each(check_tables);
    }

    #[test]
    fn a_result_says_which_box_score_goes_with_it() {
        let t = first_result();
        let of = |t: &Tournament, players| {
            let public = public(t, &Live::default(), &Shows { players, ..Shows::default() });
            let result = sections(&public, "p", &TimeZone::UTC)["results"][0].clone();
            (result, public.boxes)
        };
        let ((result, boxes), (named, with_names)) = (of(&t, false), of(&t, true));
        let id = result["gameId"].as_str().unwrap();
        assert_eq!(result["box"], json!(version(&boxes[id])));
        assert_ne!(result["box"], named["box"], "taking the names off has to reach a phone that has them");
        assert_eq!(boxes[id]["tables"].as_array().unwrap().len(), 1);
        assert_eq!(with_names[id]["tables"].as_array().unwrap().len(), 3);
        check_tables(&with_names[id]["tables"]);
        let mut typed = t.clone();
        typed.results.values_mut().for_each(|r| r.qbj = None);
        let (result, boxes) = of(&typed, true);
        assert!(result.get("box").is_none() && boxes.is_empty());
    }

    /// A copy that answers each request in turn, and says what it was asked.
    pub(super) fn copy_that_answers(answers: &'static [&'static str]) -> (Saved, std::sync::mpsc::Receiver<String>) {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let origin = format!("http://{}", listener.local_addr().unwrap());
        let (heard, said) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            for (stream, answer) in listener.incoming().zip(answers) {
                let mut stream = stream.unwrap();
                let (mut request, mut part) = (vec![], [0; 4096]);
                loop {
                    let read = stream.read(&mut part).unwrap();
                    request.extend_from_slice(&part[..read]);
                    let Some(end) = request.windows(4).position(|w| w == b"\r\n\r\n") else { continue };
                    let head = String::from_utf8_lossy(&request[..end]).to_lowercase();
                    let length: usize = head.lines().find_map(|l| l.strip_prefix("content-length:")?.trim().parse().ok()).unwrap_or(0);
                    if read == 0 || request.len() >= end + 4 + length {
                        break;
                    }
                }
                write!(stream, "HTTP/1.1 {answer}\r\ncontent-length: 2\r\nconnection: close\r\n\r\n{{}}").unwrap();
                heard.send(String::from_utf8_lossy(&request).into_owned()).unwrap();
            }
        });
        let to = Saved { origin, publication: "p".into(), credential: "c".into(), on: true, hosted: false, shows: Shows::default(), replaced: vec![] };
        (to, said)
    }

    #[test]
    fn box_scores_go_first_and_only_once() {
        let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        let (to, said) = copy_that_answers(&["200 OK"; 4]);
        let t = first_result();
        let mut page = Page::default();
        let of = |players| public(&t, &Live::default(), &Shows { players, ..Shows::default() });
        assert_eq!(runtime.block_on(publish(&to, &of(true), &mut page)), LiveStatus::On);
        assert_eq!(runtime.block_on(publish(&to, &of(true), &mut page)), LiveStatus::On);
        assert_eq!(runtime.block_on(publish(&to, &of(false), &mut page)), LiveStatus::On);
        let asked: Vec<String> = (0..4).map(|_| said.recv_timeout(Duration::from_secs(20)).unwrap()).collect();
        assert!(asked[0].contains("/p/games ") && asked[0].contains("\"replace\":true") && asked[0].contains("Dana"), "{}", asked[0]);
        assert!(asked[1].contains("PUT ") && asked[1].contains("/p/snapshot "), "{}", asked[1]);
        assert!(asked[2].contains("/p/games ") && asked[2].contains("\"replace\":false") && !asked[2].contains("Dana"), "{}", asked[2]);
        assert!(asked[3].contains("/p/sections "), "{}", asked[3]);
    }

    #[test]
    fn stats_wait_but_scores_do_not() {
        let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        let (to, said) = copy_that_answers(&["200 OK"; 5]);
        let mut t = first_result();
        let mut page = Page::default();
        let of = |t: &Tournament| public(t, &Live::default(), &Shows::default());
        assert_eq!(runtime.block_on(publish(&to, &of(&t), &mut page)), LiveStatus::On);
        t.results.insert(t.games[1].id, GameResult { points: [90, 80], outcome: Outcome::Played, source: Source::Director, tossups: None, qbj: None });
        assert_eq!(runtime.block_on(publish(&to, &of(&t), &mut page)), LiveStatus::On);
        assert!(page.owed_stats);
        assert_eq!(runtime.block_on(publish(&to, &of(&t), &mut page)), LiveStatus::On, "nothing is sent while it waits");
        assert!(page.owed_stats);
        page.stats_at = None;
        assert_eq!(runtime.block_on(publish(&to, &of(&t), &mut page)), LiveStatus::On);
        assert!(!page.owed_stats);
        let asked: Vec<String> = (0..4).map(|_| said.recv_timeout(Duration::from_secs(20)).unwrap()).collect();
        assert!(asked[2].contains("\"results\"") && asked[2].contains("\"standings\"") && !asked[2].contains("\"statistics\""), "{}", asked[2]);
        assert!(asked[3].contains("\"statistics\"") && !asked[3].contains("\"results\""), "{}", asked[3]);
    }

    #[test]
    fn an_older_copy_still_gets_the_scores() {
        let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        let (to, said) = copy_that_answers(&["404 Not Found", "200 OK"]);
        let mut page = Page::default();
        let public = public(&first_result(), &Live::default(), &Shows::default());
        assert_eq!(runtime.block_on(publish(&to, &public, &mut page)), LiveStatus::On);
        assert_eq!(runtime.block_on(publish(&to, &public, &mut page)), LiveStatus::On, "it is not asked again so soon");
        assert!(said.recv_timeout(Duration::from_secs(20)).unwrap().contains("/p/games "));
        assert!(said.recv_timeout(Duration::from_secs(20)).unwrap().contains("/p/snapshot "));
    }

    /// Varsity and JV each play in two pools, and then in brackets. JV is larger, so its brackets start later:
    /// they have been chosen here, and Varsity is playing its own.
    pub(super) fn two_divisions() -> Tournament {
        use qb_engine::view::{run, NextStep};
        let mut h = History::default();
        let go = |h: &mut History, command: Command| {
            let record = h.prepare(&command, Actor::Director, 0).unwrap_or_else(|e| panic!("{command:?}: {}", e.message)).unwrap();
            h.commit(record);
        };
        let names = |of: &str, n: u32| (1..=n).map(|i| format!("{of} {i:02}")).collect::<Vec<_>>().join("\n");
        go(&mut h, Command::AddTeams { text: format!("{}\n{}", names("Varsity", 8), names("JV", 12)), division: None, force: false });
        go(&mut h, Command::SetRoomCount { count: 10 });
        let teams = h.state().teams.clone();
        let wanted = |name: &str| {
            let teams = teams.iter().filter(|x| x.name.starts_with(name)).map(|x| x.id).collect();
            WantedDivision { id: None, name: name.into(), teams }
        };
        go(&mut h, Command::SetDivisions { divisions: vec![wanted("Varsity"), wanted("JV")], force: false });
        let ids = [0, 1].map(|i| h.state().divisions[i].id);
        for id in ids {
            let shape = qb_engine::plan::Shape::Pools { pools: 2, per_tier: 2 };
            go(&mut h, Command::ChoosePlan { division: Some(id), shape, force: false });
        }
        let ends = ids.map(|id| h.state().stages.iter().find(|s| s.division == Some(id)).unwrap().rounds.1);
        assert!(ends[0] < ends[1], "the test needs one to start its brackets first");
        let settle = |h: &mut History| {
            while let Some(step) = run(h.state(), &Live::default(), None).decisions.first().map(|d| d.step.clone()) {
                let answer = match step {
                    NextStep::SettleTie { stage, group, teams, .. } => Command::BreakTie { stage, group, order: teams.iter().map(|x| x.team).collect() },
                    NextStep::ConfirmBrackets { stage, groups, .. } => {
                        Command::ConfirmBrackets { stage, groups: groups.iter().map(|g| g.seats.iter().map(|s| s.team).collect()).collect() }
                    }
                    NextStep::StartRound { .. } => break,
                };
                go(h, answer);
            }
        };
        for round in 1..=ends[1] {
            settle(&mut h);
            go(&mut h, Command::StartRound { round });
            for g in h.state().games.clone().iter().filter(|g| g.round == round) {
                let [a, b] = h.state().sides(g).unwrap();
                let points = if a < b { [300, 200] } else { [200, 300] };
                go(&mut h, Command::EnterResult { game: g.id, points, outcome: Outcome::Played, sheet: None, settles: false, force: false });
            }
        }
        settle(&mut h);
        h.state().clone()
    }

    #[test]
    fn a_page_tells_divisions_apart() {
        let t = two_divisions();
        let page = sections(&public(&t, &Live::default(), &Shows::default()), "p", &TimeZone::UTC);
        let [varsity, jv] = [0, 1].map(|i| page["tournament"]["divisions"][i]["id"].clone());
        assert_eq!(page["tournament"]["divisions"][1]["name"], "JV");
        let team = |name: &str| page["teams"].as_array().unwrap().iter().find(|x| x["name"] == name).unwrap()["divisionId"].clone();
        assert_eq!((team("Varsity 01"), team("JV 01")), (varsity.clone(), jv.clone()));

        // Both have a stage called Playoffs, with its teams chosen. Only the one that has started shows.
        assert!(t.stages.iter().filter(|s| s.name == "Playoffs").all(|s| s.groups.iter().all(|g| g.teams.is_some())));
        let standings = page["standings"].as_array().unwrap();
        let labels = |of: &Value| {
            let own = standings.iter().filter(|x| x["divisionId"] == *of);
            own.map(|x| x["scopeLabel"].as_str().unwrap().to_string()).collect::<Vec<_>>()
        };
        assert!(labels(&varsity).iter().any(|x| x.starts_with("Varsity: Playoffs")), "{:?}", labels(&varsity));
        assert!(labels(&jv).iter().all(|x| x.starts_with("JV: Prelims")), "{:?}", labels(&jv));

        // Nothing is taken for the other's: neither a table, nor the games it covers.
        let all: Vec<&Value> = ["standings", "statistics"].iter().flat_map(|s| page[*s].as_array().unwrap()).collect();
        let ids: HashSet<&str> = all.iter().map(|x| x["id"].as_str().unwrap()).collect();
        assert_eq!(ids.len(), all.len());
        assert!(all.iter().all(|x| x["scope"].as_str().unwrap().starts_with(&format!("{}/", x["divisionId"].as_str().unwrap()))));
        let game = page["schedule"].as_array().unwrap().iter().find(|g| g["teamIds"][0] == page["teams"][8]["id"]).unwrap();
        assert!(game["poolName"].as_str().unwrap().starts_with("JV: "), "{game}");
        assert!(!json!(page).to_string().contains("Packet"));
    }

    #[test]
    fn a_page_without_divisions_never_mentions_them() {
        let page = sections(&public(&first_result(), &Live::default(), &Shows::default()), "p", &TimeZone::UTC);
        assert!(!json!(page).to_string().contains("division"));
    }

    #[test]
    fn records_of_part_of_the_day_go_first() {
        let named = |ids: &[&str]| ids.iter().map(|id| json!({ "id": id })).collect::<Vec<_>>();
        let mut tables = named(&["a/teams-overall", "a/bests-overall-0", "a/teams-phase:0", "a/bests-phase:0-0", "b/teams-overall", "b/bests-phase:0-0", "b/awards-teams-0"]);
        tables::fit(&mut tables, 5);
        assert_eq!(tables, named(&["a/teams-overall", "a/bests-overall-0", "a/teams-phase:0", "b/teams-overall", "b/awards-teams-0"]));
        tables::fit(&mut tables, 3);
        assert_eq!(tables, named(&["a/teams-overall", "b/teams-overall", "b/awards-teams-0"]));
    }

    #[test]
    fn an_older_copy_gets_fewer_tables() {
        let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        let (to, said) = copy_that_answers(&["200 OK", "400 Bad Request", "200 OK", "200 OK"]);
        let mut page = Page::default();
        let mut public = public(&first_result(), &Live::default(), &Shows::default());
        public.statistics = (0..80).map(|i| json!({ "id": format!("bests-phase:0-{i}") })).collect();
        assert_eq!(runtime.block_on(publish(&to, &public, &mut page)), LiveStatus::On);
        let asked: Vec<String> = (0..3).map(|_| said.recv_timeout(Duration::from_secs(20)).unwrap()).collect();
        assert_eq!([&asked[1], &asked[2]].map(|x| x.matches("bests-phase").count()), [80, 64]);
        // It remembers, so the next score is not refused first.
        public.over = true;
        assert_eq!(runtime.block_on(publish(&to, &public, &mut page)), LiveStatus::On);
        assert_eq!(said.recv_timeout(Duration::from_secs(20)).unwrap().matches("bests-phase").count(), 64);
    }

    #[test]
    fn awards_wait_until_the_results_are_final() {
        let t = first_result();
        let titles = |shows: Shows| {
            let page = public(&t, &Live::default(), &shows);
            let awards = page.statistics.iter().filter(|x| x["scope"] == "awards");
            awards.map(|x| x["title"].as_str().unwrap().to_string()).collect::<Vec<_>>()
        };
        let over = Some(t.started.len());
        assert!(titles(Shows::default()).is_empty());
        assert_eq!(titles(Shows { over, ..Shows::default() }), ["Top teams", "Top scorers"]);
        assert_eq!(titles(Shows { over, players: false, ..Shows::default() }), ["Top teams"]);
    }

    #[test]
    fn player_names_show_unless_the_director_turns_them_off() {
        assert!(Shows::default().players);
        assert!(!serde_json::from_str::<Shows>("{}").unwrap().players, "a page saved before this keeps names off");
    }

    #[test]
    fn another_round_opens_a_page_that_was_over() {
        let (mut t, _) = morning();
        let mut shows = Shows::default();
        shows.change(LiveChange::Over { on: true }, &t, 0).unwrap();
        assert!(public(&t, &Live::default(), &shows).over);
        t.started.push(2);
        assert!(!public(&t, &Live::default(), &shows).over);
    }

    #[test]
    fn notes_are_newest_first_and_can_be_taken_back() {
        let (t, live) = morning();
        let mut shows = Shows::default();
        for text in ["  Lunch is \n ready ", "Round 5 is late"] {
            shows.change(LiveChange::Say { text: text.into() }, &t, 1_000).unwrap();
        }
        assert!(shows.change(LiveChange::Say { text: " ".into() }, &t, 0).is_err());
        let titles = |shows: &Shows| {
            let page = sections(&public(&t, &live, shows), "p", &TimeZone::UTC);
            page["announcements"].as_array().unwrap().iter().map(|a| a["title"].as_str().unwrap().to_string()).collect::<Vec<_>>()
        };
        assert_eq!(titles(&shows), ["Round 5 is late", "Lunch is ready"]);
        shows.change(LiveChange::TakeBack { at: 1_000 }, &t, 0).unwrap();
        assert_eq!(titles(&shows), ["Round 5 is late"]);
    }

    #[test]
    fn a_new_score_sends_only_the_games() {
        let (t, mut live) = morning();
        let was = sections(&public(&t, &live, &Shows { ahead: true, ..Shows::default() }), "p", &TimeZone::UTC);
        live.games.get_mut(&t.games[0].id).unwrap().points = [55, -5];
        let now = sections(&public(&t, &live, &Shows { ahead: true, ..Shows::default() }), "p", &TimeZone::UTC);
        assert_eq!(changes(&was, &now).keys().collect::<Vec<_>>(), ["liveGames"]);
        assert!(changes(&now, &now).is_empty());
    }

    #[test]
    fn a_page_belongs_to_its_credential() {
        // The same as in apps/qblive-backend-cloudflare/test/hosted/hosted.test.ts.
        assert_eq!(publication_for(&"ab".repeat(32)), "zt76bcjmj4vvr3cyrcbn");
    }

    #[test]
    fn writes_the_time() {
        assert_eq!(timestamp(0), "1970-01-01T00:00:00Z");
        assert_eq!(timestamp(951_782_400_000), "2000-02-29T00:00:00Z");
        assert_eq!(timestamp(1_798_383_845_999), "2026-12-27T15:04:05Z");
    }
}
