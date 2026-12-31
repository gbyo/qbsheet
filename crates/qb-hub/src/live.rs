//! QBSheet Live: a public page with the schedule, scores and standings.
//!
//! Nothing here may ever affect a tournament. The tournament thread puts the newest public facts in a slot
//! and moves on; it never waits, and whatever was in the slot is simply replaced. Everything slow or
//! breakable happens on a thread of its own, which the rooms' connections do not share either.

use std::collections::HashSet;
use std::sync::Arc;
use std::time::Duration;

use jiff::{civil::{Date, Time}, tz::TimeZone, Timestamp};
use qb_engine::view::{reports, Live, PlayerReport};
use qb_engine::*;
use qb_link::join::hex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use tokio::sync::watch;

use crate::web::{ask, host};

/// The copy QBSheet runs for everyone. See `deploy/live`.
pub const URL: &str = "https://live-api.qbsheet.com";
/// The release of the service that this Director came with. See `apps/qblive-backend-cloudflare/src/release.ts`.
const RELEASE: u64 = 2;
/// The characters QBLive allows in a page's id.
const LETTERS: &[u8] = b"0123456789bcdfghjkmnpqrstvwxyz";

/// Changes this close together are sent as one.
const GAP: Duration = Duration::from_secs(10);
const WAITS: [u64; 5] = [5, 15, 30, 60, 120];
/// With nothing to send, how often to see that the page is still there.
const CHECK: Duration = Duration::from_secs(5 * 60);
/// The account's allowance is spent. Asking again soon would only spend more.
const OVER_LIMIT_WAIT: u64 = 300;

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
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Shows {
    /// Rounds before they start.
    pub ahead: bool,
    /// Players' names and stats.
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

/// The most that QBLive takes.
const MAX_PLAYERS: usize = 32;
const MAX_ROWS: usize = 2048;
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
    /// Empty unless the director shows players.
    players: Vec<PlayerReport>,
    /// Every tossup value in use, for the players' table.
    values: Vec<i32>,
    over: bool,
    notes: Vec<LiveNote>,
}

pub fn public(t: &Tournament, live: &Live, shows: &Shows) -> Public {
    let facts = facts(t);
    let standings = tables(t, &|round| shown(&facts, round));
    let playing = playing(&facts, live);
    let (players, values) = if shows.players {
        let all = reports(t);
        (all.players, all.values)
    } else {
        (vec![], vec![])
    };
    let began = live.began.values().min().copied();
    Public { facts, standings, playing, began, ahead: shows.ahead, players, values, over: shows.is_over(t), notes: shows.notes.clone() }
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
    let team = |x: &Team| Team { id: x.id, name: x.name.clone(), school: x.school.clone(), players: vec![], dropped: x.dropped, tags: vec![] };
    let result = |r: &GameResult| GameResult { points: r.points, outcome: r.outcome, source: Source::Director, tossups: None, qbj: None };
    Tournament {
        name: t.name.clone(),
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
            page.sections = None;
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
        if same_place && !again && sent.as_ref().is_some_and(|s| s.public == now.public) {
            match tokio::time::timeout(CHECK, feed.changed()).await {
                Ok(Ok(())) => {}
                Ok(Err(_)) => return,
                Err(_) => again = !is_there(&to, page.revision).await,
            }
            continue;
        }
        if std::mem::take(&mut again) {
            page.sections = None;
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
}

/// Send what changed since the last time, or everything when that is not known.
async fn publish(to: &Saved, t: &Public, page: &mut Page) -> LiveStatus {
    let now = sections(t, &to.publication, &TimeZone::system());
    // Starting a page and putting right a wrong count can both be needed before it is accepted.
    for _ in 0..4 {
        let next = page.revision + 1;
        let changed = page.sections.as_ref().map(|was| changes(was, &now));
        let same_end = page.over == t.over;
        let answer = match changed {
            Some(changed) if changed.is_empty() && same_end => return LiveStatus::On,
            // A page that is over accepts nothing less than all of it.
            Some(changed) if same_end && !t.over => {
                let body = json!({ "baseRevision": page.revision, "revision": next, "generatedAt": timestamp(crate::now()), "sections": changed });
                manage(to, "POST", "/sections", body.to_string()).await
            }
            _ => manage(to, "PUT", "/snapshot", snapshot(now.clone(), &to.publication, next, t.over).to_string()).await,
        };
        let Some((code, answer)) = answer else { return LiveStatus::Behind };
        let answer: Value = serde_json::from_str(&answer).unwrap_or_default();
        match code {
            200 => {
                page.revision = next;
                page.sections = Some(now);
                page.over = t.over;
                return LiveStatus::On;
            }
            // The counts differ. The server's is ahead if Director was restarted or an answer was lost: carry on from
            // there. It is behind if the server was put back from a backup: phones have seen ours, so it does not go down.
            409 => {
                page.revision = answer["currentRevision"].as_u64().unwrap_or(next).max(page.revision);
                page.sections = None;
            }
            // Not started yet, or the server lost it. The count goes on, so that phones notice the difference.
            404 if to.hosted => {
                page.sections = None;
                if let Err(why) = begin(to).await {
                    return why;
                }
            }
            429 if to.hosted => return LiveStatus::Behind,
            429 => return LiveStatus::OverLimit,
            403 if answer["error"] == "removed" => return LiveStatus::Removed,
            401 | 403 | 404 => return LiveStatus::Refused,
            _ => {
                page.sections = None;
                return LiveStatus::Behind;
            }
        }
    }
    LiveStatus::Behind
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
            let state = match () {
                () if t.results.contains_key(&g.id) => "final",
                () if t.is_off(g) => "cancelled",
                () if !shown(t, g.round) => "upcoming",
                () => "live",
            };
            json!({
                "id": format!("game-{}", g.id), "roundId": format!("round-{}", g.round), "roundName": format!("Round {}", g.round),
                "roundNumber": g.round, "sequence": g.round * 2, "phaseId": format!("stage-{}", g.stage), "phaseName": stage.map(|s| &s.name),
                "poolId": group.map(|_| format!("stage-{}-{}", g.stage, g.group)), "poolName": group.map(|x| &x.name),
                "teamIds": ids(sides), "roomId": g.room.map(|r| format!("room-{r}")), "scheduledStart": t.planned_past_midnight(g.round).and_then(at), "state": state,
            })
        })
        .collect();
    let results: Vec<Value> = games
        .iter()
        .filter_map(|(g, sides)| {
            let r = t.results.get(&g.id)?;
            // Live's pages tell who won from the scores, so a forfeit is one to nothing.
            let points = match r.outcome {
                Outcome::Played => r.points,
                Outcome::FirstForfeits => [0, 1],
                Outcome::SecondForfeits => [1, 0],
            };
            let scores: Vec<Value> = ids(sides).iter().zip(points).map(|(team, score)| json!({ "teamId": team, "score": score })).collect();
            let outcome = if r.outcome == Outcome::Played { "played" } else { "forfeit" };
            Some(json!({ "gameId": format!("game-{}", g.id), "roundId": format!("round-{}", g.round), "scores": scores, "outcome": outcome, "acceptedAt": null }))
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
    let page = json!({
        "tournament": {
            "id": publication, "name": t.name, "date": day.map(|d| d.to_string()), "venue": some(&t.details.place), "organizer": null,
            "timeZone": zone.iana_name().unwrap_or("UTC"), "status": status,
        },
        "teams": t.teams.iter().map(|x| json!({ "id": format!("team-{}", x.id), "name": x.name, "organization": x.school, "seed": null })).map(|team| with_players(team, public)).collect::<Vec<_>>(),
        "rooms": t.rooms.iter().map(|r| json!({ "id": format!("room-{}", r.id), "name": r.name, "building": null, "directions": null })).collect::<Vec<_>>(),
        "schedule": schedule, "results": results, "standings": public.standings, "liveGames": public.playing,
        "timeline": timeline, "statistics": stats(public), "announcements": notes,
    });
    let Value::Object(sections) = page else { return Map::new() };
    sections
}

/// Stays the same all day, so that a phone can remember whom it follows.
fn player_id(p: &PlayerReport) -> String {
    let hash = Sha256::digest(format!("{}/{}", p.team, p.name.to_lowercase()));
    format!("player-{}", hex(&hash[..8]))
}

/// A team with those of its players who have stats, if the director shows players.
fn with_players(mut team: Value, public: &Public) -> Value {
    if public.players.is_empty() {
        return team;
    }
    let of = |p: &&PlayerReport| team["id"] == format!("team-{}", p.team);
    let mut names: Vec<(&str, String)> = public.players.iter().filter(of).map(|p| (p.name.as_str(), player_id(p))).collect();
    names.sort_unstable();
    names.truncate(MAX_PLAYERS);
    let id_of_team = team["id"].clone();
    team["players"] = names.into_iter().map(|(name, id)| json!({ "id": id, "name": name, "teamId": id_of_team })).collect();
    team
}

/// The players' table, best scoring rate first as in Director's reports. No grades, and nothing else about anyone.
fn stats(public: &Public) -> Vec<Value> {
    if public.players.is_empty() {
        return vec![];
    }
    let number = |x: Option<f64>, places: usize| json!({ "value": x, "display": x.map_or("–".into(), |x| format!("{x:.places$}")) });
    let whole = |x: i64| json!({ "value": x, "display": x.to_string() });
    let rows: Vec<Value> = public
        .players
        .iter()
        .take(MAX_ROWS)
        .map(|p| {
            let (id, team) = (player_id(p), format!("team-{}", p.team));
            let games = if p.games.fract() == 0.0 { 0 } else { 1 };
            let mut cells = vec![
                json!({ "value": p.rank, "display": p.rank.to_string() }), json!({ "value": p.name, "display": p.name, "entityId": id }),
                json!({ "value": p.team_name, "display": p.team_name, "entityId": team }), number(Some(p.games), games),
            ];
            cells.extend(p.counts.iter().map(|n| whole(i64::from(*n))));
            cells.extend([whole(i64::from(p.heard)), whole(i64::from(p.points)), number(p.points_per_game, 1), number(p.per_regulation, 1)]);
            json!({ "id": id, "playerId": id, "teamId": team, "cells": cells })
        })
        .collect();
    let column = |id: &str, label: &str, kind: &str, about: &str| {
        let side = if matches!(kind, "team" | "player") { "leading" } else { "trailing" };
        json!({ "id": id, "label": label, "kind": kind, "alignment": side, "description": about })
    };
    let mut columns = vec![
        column("rank", "#", "rank", "Place"), column("player", "Player", "player", "Player"), column("team", "Team", "team", "Team"),
        column("games", "GP", "decimal", "Games played"),
    ];
    columns.extend(public.values.iter().map(|v| column(&format!("value-{v}"), &v.to_string(), "integer", &format!("Answers worth {v}"))));
    let tossups = public.facts.rules.tossups;
    columns.extend([
        column("heard", "TUH", "integer", "Tossups heard"), column("points", "Pts", "integer", "Points"),
        column("ppg", "PPG", "decimal", "Points per game"),
        column("rate", &format!("PP{tossups}TUH"), "decimal", &format!("Points per {tossups} tossups heard")),
    ]);
    vec![json!({ "id": "players", "title": "Players", "scope": "overall", "scopeLabel": "Overall", "columns": columns, "rows": rows })]
}

fn tables(t: &Tournament, shown: &dyn Fn(u32) -> bool) -> Vec<Value> {
    // A stage nobody has started may still have secret brackets. Its table is listed under its name.
    let begun = |name: &str| t.stages.iter().any(|s| s.name == name && (s.rounds.0..=s.rounds.1).any(shown));
    let average = |x: Option<f64>| json!({ "value": x, "display": x.map_or("–".into(), |x| format!("{x:.1}")) });
    let mut made = vec![];
    for (s, stage) in reports(t).stages.iter().enumerate().filter(|(_, s)| begun(&s.name)) {
        for (g, group) in stage.groups.iter().enumerate() {
            let rows: Vec<Value> = group
                .rows
                .iter()
                .map(|row| {
                    let r = &row.line;
                    let id = format!("team-{}", r.team);
                    let record = if r.ties > 0 { format!("{}–{}–{}", r.wins, r.losses, r.ties) } else { format!("{}–{}", r.wins, r.losses) };
                    json!({ "id": id, "teamId": id, "cells": [
                        { "value": row.rank, "display": row.rank.to_string() }, { "value": r.name, "display": r.name, "entityId": id },
                        { "value": record, "display": record }, average(r.points_per_game), average(r.against_per_game),
                    ] })
                })
                .collect();
            let title = if stage.groups.len() > 1 { format!("{}: {}", stage.name, group.name) } else { stage.name.clone() };
            made.push(json!({ "id": format!("standings-{s}-{g}"), "title": title, "scope": format!("pool:{s}-{g}"), "scopeLabel": title, "rows": rows, "columns": [
                { "id": "rank", "label": "#", "kind": "rank", "alignment": "trailing" }, { "id": "team", "label": "Team", "kind": "team", "alignment": "leading" },
                { "id": "record", "label": "W–L", "kind": "record", "alignment": "trailing" },
                { "id": "ppg", "label": "PPG", "kind": "decimal", "precision": 1, "alignment": "trailing", "description": "Points per game" },
                { "id": "papg", "label": "PAPG", "kind": "decimal", "precision": 1, "alignment": "trailing", "description": "Points against per game" },
            ] }));
        }
    }
    made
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
        go(Command::AddTeams { text: "East\nWest".into(), force: false });
        go(Command::SetRoomCount { count: 1 });
        go(Command::ChoosePlan { shape: qb_engine::plan::Shape::RoundRobin { legs: 1, last_game: false }, force: false });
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
        let (origin, said) = server(vec![("200 OK", ""); 3]);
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
        assert!(next().starts_with("PUT /qblive/v1/manage/tournaments/p/snapshot"));
        published.recv_timeout(Duration::from_secs(20)).unwrap();
        feed.send_replace(Feed { hide: Some(to), ..Feed::default() });
        assert!(next().starts_with("POST /qblive/v1/manage/tournaments/p/unpublish"));
        // Nothing in the tournament has changed.
        feed.send_replace(on);
        assert!(next().starts_with("PUT /qblive/v1/manage/tournaments/p/snapshot"));
    }

    #[test]
    fn a_server_put_back_from_a_backup_is_brought_up_to_date() {
        let (origin, said) = server(vec![
            ("200 OK", r#"{"revision":2}"#),
            ("409 Conflict", r#"{"currentRevision":2}"#),
            ("200 OK", ""),
        ]);
        let to = page_at(origin);
        let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        let mut page = Page { id: "p".into(), revision: 5, sections: Some(Map::new()), ..Page::default() };
        assert!(!runtime.block_on(is_there(&to, page.revision)));
        assert_eq!(runtime.block_on(publish(&to, &Public::default(), &mut page)), LiveStatus::On);
        let asked: Vec<String> = said.iter().take(3).collect();
        assert!(asked[2].starts_with("PUT /qblive/v1/manage/tournaments/p/snapshot"), "{asked:?}");
        // Above what phones have already seen, not only above what the server has.
        assert_eq!(page.revision, 6);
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
        go(Command::AddTeams { text: "A\nB\nC\nD".into(), force: false });
        go(Command::SetRoomCount { count: 2 });
        go(Command::ChoosePlan { shape: qb_engine::plan::Shape::RoundRobin { legs: 1, last_game: false }, force: false });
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
        go(Command::AddTeams { text: "A\nB\nC\nD".into(), force: false });
        go(Command::SetRoomCount { count: 2 });
        go(Command::ChoosePlan { shape: qb_engine::plan::Shape::RoundRobin { legs: 1, last_game: false }, force: false });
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

    #[test]
    fn players_show_only_if_the_director_wants() {
        let (t, live) = morning();
        let player = PlayerReport {
            rank: 1, shared: false, name: "Dana Cruz".into(), team: t.teams[0].id, team_name: "A".into(), grade: "Sophomore".into(), tags: vec![],
            games: 1.5, heard: 30, counts: vec![2, 4], points: 70, points_per_game: Some(46.7), per_regulation: Some(46.7), share: Some(0.5),
        };
        let with = |players| Public { players, values: vec![15, 10], ..public(&t, &live, &Shows::default()) };
        let page = |players| json!(sections(&with(players), "p", &TimeZone::UTC));
        let (shown, hidden) = (page(vec![player]), page(vec![]));
        assert!(!hidden.to_string().contains("players"));
        assert_eq!(hidden["statistics"], json!([]));
        let table = &shown["statistics"][0];
        assert_eq!(table["columns"].as_array().unwrap().len(), table["rows"][0]["cells"].as_array().unwrap().len());
        assert_eq!(table["rows"][0]["playerId"], shown["teams"][0]["players"][0]["id"]);
        assert_eq!(table["rows"][0]["cells"][3]["display"], json!("1.5"));
        assert!(shown["teams"][1].get("players").is_none_or(|p| *p == json!([])));
        assert!(!shown.to_string().contains("Sophomore"));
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
