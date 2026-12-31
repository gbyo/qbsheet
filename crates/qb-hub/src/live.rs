//! QBSheet Live: a public page with the schedule, scores and standings.
//!
//! Nothing here may ever affect a tournament. The tournament thread puts the newest public facts in a slot
//! and moves on; it never waits, and whatever was in the slot is simply replaced. Everything slow or
//! breakable happens on a thread of its own, which the rooms' connections do not share either.

use std::collections::HashSet;
use std::sync::Arc;
use std::time::Duration;

use qb_engine::view::reports;
use qb_engine::*;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::sync::watch;

use crate::web::{ask, host};

/// Changes this close together are sent as one.
const GAP: Duration = Duration::from_secs(10);
const WAITS: [u64; 5] = [5, 15, 30, 60, 120];
/// The account's allowance is spent. Asking again soon would only spend more.
const OVER_LIMIT_WAIT: u64 = 300;

/// Where to publish. Kept in the tournament file.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Saved {
    pub origin: String,
    pub publication: String,
    pub credential: String,
    pub on: bool,
    /// Pages set up before this one. They are taken down, so that no old link stays public.
    #[serde(default)]
    pub replaced: Vec<Saved>,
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
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct LiveView {
    pub status: LiveStatus,
    /// Where it is, once it has been set up.
    pub host: Option<String>,
    /// The page to share.
    pub link: Option<String>,
}

/// How many replaced pages are remembered.
const MAX_REPLACED: usize = 8;

impl Saved {
    /// Remember the page this one takes over from.
    pub fn after(mut self, old: Saved) -> Saved {
        if old.publication == self.publication {
            self.replaced = old.replaced;
            return self;
        }
        self.replaced = old.replaced.clone();
        self.replaced.push(Saved { replaced: vec![], on: false, ..old });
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
}

pub fn public(t: &Tournament) -> Public {
    let facts = facts(t);
    let standings = tables(t, &|round| shown(&facts, round));
    Public { facts, standings }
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
        ..Tournament::default()
    }
}

pub fn link(s: &Saved) -> String {
    let origin = s.origin.replace(':', "%3A").replace('/', "%2F");
    format!("https://live.qbsheet.com/t/{}?b={origin}&v=1", s.publication)
}

/// Publish for as long as the other end of `feed` exists.
pub fn start(feed: watch::Receiver<Feed>, status: impl Fn(LiveStatus) + Send + 'static) -> std::io::Result<()> {
    let run = move || {
        let Ok(runtime) = tokio::runtime::Builder::new_current_thread().enable_all().build() else { return };
        runtime.block_on(serve(feed, status));
        // A name lookup may still be stuck. Nobody waits for it.
        runtime.shutdown_background();
    };
    std::thread::Builder::new().name("live".into()).spawn(run).map(drop)
}

async fn serve(mut feed: watch::Receiver<Feed>, status: impl Fn(LiveStatus)) {
    let mut sent: Option<Feed> = None;
    let mut revision = 0;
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
        if same_place && sent.as_ref().is_some_and(|s| s.public == now.public) {
            if feed.changed().await.is_err() {
                return;
            }
            continue;
        }
        if !same_place && failures == 0 {
            status(LiveStatus::Connecting);
            revision = 0;
        }
        let said = tokio::select! {
            said = publish(&to, &now.public, &mut revision) => said,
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

async fn publish(to: &Saved, t: &Public, revision: &mut u64) -> LiveStatus {
    for _ in 0..2 {
        let body = snapshot(t, &to.publication, *revision + 1).to_string();
        let Some((code, answer)) = manage(to, "PUT", "/snapshot", body).await else { return LiveStatus::Behind };
        match code {
            200 => {
                *revision += 1;
                return LiveStatus::On;
            }
            // Its count is ahead, because Director was restarted. Carry on from there.
            409 => {
                let current = serde_json::from_str::<Value>(&answer).ok().and_then(|a| a["currentRevision"].as_u64());
                *revision = current.unwrap_or(*revision + 1);
            }
            429 => return LiveStatus::OverLimit,
            401 | 403 | 404 => return LiveStatus::Refused,
            _ => return LiveStatus::Behind,
        }
    }
    LiveStatus::Behind
}

/// Become the publisher of a new page on a copy that a director has just deployed.
pub async fn claim(origin: &str, token: &str) -> Result<Saved, String> {
    // The alphabet that QBLive requires.
    let letters = b"0123456789bcdfghjkmnpqrstvwxyz";
    let publication: String = crate::random::<20>().iter().map(|b| letters[*b as usize % letters.len()] as char).collect();
    let body = json!({ "setupToken": token, "publicationId": publication }).to_string();
    let url = format!("{origin}/qblive/v1/manage/claim");
    let answer = ask("POST", &url, &[("content-type", "application/json")], body).await;
    let Some((code, text)) = answer else {
        return Err(format!("Director could not reach {}. Check the address and your internet.", host(origin)));
    };
    let said: Value = serde_json::from_str(&text).unwrap_or_default();
    match (code, said["managementToken"].as_str()) {
        (200, Some(credential)) => Ok(Saved { origin: origin.into(), publication, credential: credential.into(), on: true, replaced: vec![] }),
        (401, _) => Err("That is not the setup token you gave Cloudflare.".into()),
        (403, _) if said["error"] == "forbidden" => Err("That copy has no setup token. In Cloudflare, give it a secret named QBLIVE_SETUP_TOKEN.".into()),
        (429, _) => Err("That Cloudflare account has used up its allowance for today.".into()),
        _ => Err("That is not the address of QBSheet Live. Copy the one Cloudflare shows after it deploys.".into()),
    }
}

/// The page's contents, as docs/QBLIVE.md describes them.
fn snapshot(public: &Public, publication: &str, revision: u64) -> Value {
    let t = &public.facts;
    let games: Vec<(&Game, [TeamId; 2])> =
        t.games.iter().filter(|g| shown(t, g.round)).filter_map(|g| Some((g, t.sides(g)?))).collect();
    let status = if games.is_empty() {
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
                () => "live",
            };
            json!({
                "id": format!("game-{}", g.id), "roundId": format!("round-{}", g.round), "roundName": format!("Round {}", g.round),
                "roundNumber": g.round, "sequence": g.round, "phaseId": format!("stage-{}", g.stage), "phaseName": stage.map(|s| &s.name),
                "poolId": group.map(|_| format!("stage-{}-{}", g.stage, g.group)), "poolName": group.map(|x| &x.name),
                "teamIds": ids(sides), "roomId": g.room.map(|r| format!("room-{r}")), "scheduledStart": null, "state": state,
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
    json!({
        "protocolVersion": 1, "publicationId": publication, "revision": revision, "generatedAt": timestamp(crate::now()), "final": false,
        "capabilities": { "snapshot": true, "events": true, "stream": true, "applePush": false },
        "tournament": { "id": publication, "name": t.name, "date": null, "venue": null, "organizer": null, "timeZone": "UTC", "status": status },
        "teams": t.teams.iter().map(|x| json!({ "id": format!("team-{}", x.id), "name": x.name, "organization": x.school, "seed": null })).collect::<Vec<_>>(),
        "rooms": t.rooms.iter().map(|r| json!({ "id": format!("room-{}", r.id), "name": r.name, "building": null, "directions": null })).collect::<Vec<_>>(),
        "schedule": schedule, "results": results, "standings": public.standings,
        "timeline": [], "liveGames": [], "statistics": [], "announcements": [],
    })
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
        let scores = snapshot(&public(&t), "p", 1)["results"][0]["scores"].clone();
        assert_eq!((&scores[0]["score"], &scores[1]["score"]), (&json!(0), &json!(1)));
    }

    #[test]
    fn a_page_turned_off_is_asked_again_until_it_is_hidden() {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let origin = format!("http://{}", listener.local_addr().unwrap());
        let old = Saved { origin, publication: "p".into(), credential: "c".into(), on: false, replaced: vec![] };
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
        let page = snapshot(&public(&t), "p", 1);
        let top = &page["standings"][0]["rows"][0]["teamId"];
        assert_eq!(top, &json!(format!("team-{}", t.sides(&t.games[1]).unwrap()[0])));
    }

    #[test]
    fn writes_the_time() {
        assert_eq!(timestamp(0), "1970-01-01T00:00:00Z");
        assert_eq!(timestamp(951_782_400_000), "2000-02-29T00:00:00Z");
        assert_eq!(timestamp(1_798_383_845_999), "2026-12-27T15:04:05Z");
    }
}
