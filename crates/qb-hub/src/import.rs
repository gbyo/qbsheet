//! Results that arrive in files or as pasted text. Whatever a file is called, what counts is what is in it.
//!
//! A file from a device that joined goes down the same path as one from the network, so importing it and
//! hearing from the device later is the same as hearing from it twice. Anything else waits for the director.

use std::collections::HashMap;

use qb_engine::history::Actor;
use qb_engine::view::{self, Ask};
use qb_engine::{Command, Game, GameId, HoldReason, Outcome, Protest, Source};
use qb_link::join::hex;
use qb_link::proto::{FromDirector, Op, WireEntry};
use qb_link::result::{canonical, file_matches, in_text, sha, Packed, Unreadable, SECTION};
use qb_store::{Entry, Log};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::core::{By, ops, Core, Taken};
use crate::now;

#[derive(Debug, Clone, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct ImportFile {
    pub name: String,
    pub text: String,
    /// The director's answer when a file did not say which game it was.
    pub pick: Option<ImportChoice>,
}

/// A game a file might be, with its scores against the teams they would belong to.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct ImportChoice {
    pub game: GameId,
    /// The file's first team is this game's second.
    pub swapped: bool,
    pub label: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
#[serde(rename_all = "kebab-case")]
pub enum ImportedAs {
    Counted,
    /// It says nothing Director does not already know.
    Had,
    /// It waits for an answer, here or on the Run screen.
    Review,
    /// Saved, but the game is not over.
    Unfinished,
    /// The director has to say which game it is.
    Choose,
    Unread,
}

/// What became of one game in a file.
#[derive(Debug, Clone, Serialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct Imported {
    /// The round and room, or the file's name if it does not lead to a game.
    pub title: String,
    pub score: Option<String>,
    #[serde(rename = "as")]
    pub became: ImportedAs,
    pub text: String,
    pub game: Option<GameId>,
    pub ask: Option<Ask>,
    /// Saying yes to `ask` changes no score and trusts no edited file, so many can be accepted at once.
    pub easy: bool,
    pub choices: Vec<ImportChoice>,
}

impl Imported {
    fn new(title: impl Into<String>, became: ImportedAs, text: impl Into<String>) -> Imported {
        Imported { title: title.into(), score: None, became, text: text.into(), game: None, ask: None, easy: false, choices: vec![] }
    }
    fn at(self, game: GameId, score: String) -> Imported {
        Imported { game: Some(game), score: Some(score), ..self }
    }
}

use ImportedAs::*;

struct Final {
    points: [i32; 2],
    tossups: Option<u32>,
    protest: bool,
    protests: Vec<Protest>,
    qbj: Value,
}

impl Core {
    pub(crate) fn import(&mut self, file: ImportFile) -> Vec<Imported> {
        let ImportFile { name, text, pick } = file;
        let unread = |why: &str| vec![Imported::new(&name, Unread, why)];
        if let Err(no) = self.running() {
            return unread(&no.message);
        }
        let text = text.trim_start_matches('\u{feff}').trim();
        let Ok(value) = serde_json::from_str::<Value>(text) else {
            let copied = in_text(text);
            if !copied.is_empty() {
                return copied.into_iter().map(|(named, p)| self.import_read(&Value::Null, named.unwrap_or(name.clone()), p)).collect();
            }
            return unread(match text.chars().next() {
                None => "This is empty.",
                Some('{') => "Part of this file is missing. Ask for it to be sent again.",
                Some(_) if text.contains("https://drive.google.com/") => {
                    "This has links to files, not the files. Download the folder of uploads from Google Drive and drop it here."
                }
                Some(_) => "There is no QBSheet or QBJ result in this.",
            });
        };
        if let Some(section) = value.get(SECTION) {
            return vec![self.import_read(&value, name, Packed::read(section))];
        }
        let found = matches(&value);
        if found.is_empty() {
            return unread("There is no finished game in this file.");
        }
        let alone = found.len() == 1;
        found.into_iter().map(|m| self.import_match(&name, m, alone, pick.as_ref())).collect()
    }

    /// A result one room's device read from another's screen. Only QBSheet's own results come this way, so a
    /// device cannot put anything else in front of the director.
    pub(crate) fn import_handed(&mut self, text: String) -> FromDirector {
        let read = in_text(&text).into_iter().next().map(|(named, p)| (named.unwrap_or("This result".into()), p));
        let Some((name, read)) = read else {
            return FromDirector::Handed { title: "This result".into(), score: None, text: "It could not be read.".into(), kept: false };
        };
        let found = self.import_read(&Value::Null, name, read);
        let text = match found.became {
            Counted => "The director has this result.".into(),
            Had => "The director already has this result.".into(),
            Review => "The director has this result and will check it.".into(),
            Unfinished => "The director has this game so far. It is not finished.".into(),
            Choose | Unread => found.text,
        };
        FromDirector::Handed { title: found.title, score: found.score, text, kept: !matches!(found.became, Choose | Unread) }
    }

    fn import_read(&mut self, file: &Value, name: String, read: Result<Packed, Unreadable>) -> Imported {
        match read {
            Ok(p) => self.import_packed(file, &p),
            Err(Unreadable::Newer) => Imported::new(name, Unread, "A newer version of QBSheet made this. Update Director to read it."),
            Err(Unreadable::Damaged { room, round }) => {
                let title = match (&room, round) {
                    (Some(room), Some(round)) => format!("Round {round}, {room}"),
                    _ => name,
                };
                let from = room.unwrap_or("the room".into());
                Imported::new(title, Unread, format!("Part of this result is missing or changed. Ask {from} to send it again."))
            }
        }
    }

    /// A game scored in QBSheet, with its whole log.
    fn import_packed(&mut self, file: &Value, p: &Packed) -> Imported {
        let as_filed = format!("Round {}, {}", p.round, p.room);
        if p.tournament != hex(&self.reach.card.identity) {
            return Imported::new(as_filed, Unread, format!("This is from another tournament, {}.", p.tournament_name));
        }
        // Its teams may have been renamed since, but not both of them and into each other's rivals.
        let scheduled = self.names(p.game).filter(|n| n.iter().any(|n| p.teams.iter().any(|t| same(n, t))));
        let names = scheduled.clone().unwrap_or_else(|| p.teams.clone());
        let title = if scheduled.is_some() { self.title(p.game) } else { as_filed.clone() };
        let head = p.head();
        let all: Vec<Op> = p.entries.iter().flat_map(|e| ops(e)).collect();
        let last = all.iter().rev().find_map(|op| match op {
            Op::Final { points, tossups, protest, protests, qbj } => {
                let protests = crate::rooms::engine_protests(protests.clone());
                Some(Final { points: *points, tossups: *tossups, protest: *protest, protests, qbj: qbj.clone() })
            }
            _ => None,
        });
        let reached = all.iter().rev().find_map(|op| match op {
            Op::Summary { points, question } => Some((*points, *question)),
            _ => None,
        });
        let score = last.as_ref().map(|f| f.points).or(reached.map(|r| r.0)).map_or(String::new(), |p| line(&names, p));
        let done = |x: Imported| x.at(p.game, score.clone());

        let device = self.devices.iter().find(|d| d.id == p.device && d.allowed && p.signed_with(&d.key)).map(|d| d.id.clone());
        let whole = file_matches(file, p);
        let known = self.store.hash_at(&p.log, head.seq).ok().flatten() == Some(head.hash.clone());
        // What a log that did not come straight from its device is stored as, so it can never pass for one that did.
        let copy = |kind: &str| sha(&format!("{kind}\n{}\n{}", p.log, head.hash))[..32].to_string();

        if let Some(device) = device.filter(|_| whole).or(known.then(|| p.device.clone())) {
            let before = self.history.state();
            let was = before.results.get(before.placed.get(&p.log).unwrap_or(&p.game)).map(|r| (r.points, r.source.clone()));
            let mut log = Log { id: p.log.clone(), device, game: p.game };
            let mine = self.store.log(&p.log).ok().flatten().is_none_or(|l| l.device == log.device);
            // A connected room can hand over what another device signed, so the signer is who counts.
            let by = if self.may_score(&log.device, log.game) { By::File } else { By::Outside };
            let mut taken = if mine { self.take(&log, &p.wire(), by) } else { Taken::Fork(1) };
            if matches!(taken, Taken::Fork(_)) {
                // Director has a different version of this log. Keep both, as when a device says so itself.
                log.id = copy("fork");
                taken = self.take(&log, &p.wire_as(&log.id), by);
            }
            match taken {
                Taken::Upto { .. } => {}
                Taken::NotSaved(why) => return done(Imported::new(title, Unread, why)),
                Taken::Fork(_) | Taken::Broken => return done(Imported::new(title, Unread, "This file contradicts itself.")),
            }
            let t = self.history.state();
            if let Some(stray) = t.strays.iter().find(|s| s.log == log.id) {
                return done(Imported { ask: Some(view::ask_stray(t, stray)), ..Imported::new(title, Review, "") });
            }
            if let Some(waiting) = self.waiting(&log.id) {
                return Imported { title, score: Some(score.clone()), ..waiting };
            }
            let Some(last) = last else {
                let after = reached.map_or(0, |r| r.1);
                let text = format!("Not finished: saved after tossup {after}. Another device in the room can carry on from there.");
                return done(Imported::new(title, if known { Had } else { Unfinished }, text));
            };
            let now = t.results.get(t.placed.get(&log.id).unwrap_or(&p.game));
            let own = Source::Room { log: log.id };
            let counted = now.is_some_and(|r| r.source == own || r.points == last.points);
            return done(match was {
                _ if known && counted => Imported::new(title, Had, "This result is already counted."),
                _ if known => Imported::new(title, Had, "You already decided on this result."),
                Some((points, source)) if source == own && points != last.points => {
                    Imported::new(title, Counted, format!("Corrected by the room. It was {}.", line(&names, points)))
                }
                _ if now.is_some_and(|r| r.source != own) => Imported::new(title, Had, "The same score is already counted."),
                _ => Imported::new(title, Counted, "Counted."),
            });
        }

        if scheduled.is_none() {
            let text = format!("{} against {} is not on the schedule any more.", p.teams[0], p.teams[1]);
            return Imported::new(as_filed, Unread, text);
        }
        let Some(last) = last else {
            let text = "This game is not finished, and Director cannot tell which device made it. Nothing was used.";
            return done(Imported::new(title, Unread, text));
        };
        let why = if whole { HoldReason::Unknown } else { HoldReason::Altered };
        let id = copy("import");
        done(self.hold(p.game, title, last, why, &id, p.wire_as(&id)))
    }

    /// A game from any program that writes QBJ.
    fn import_match(&mut self, file: &str, mut m: Match, alone: bool, pick: Option<&ImportChoice>) -> Imported {
        let teams = format!("{} against {}", m.teams[0], m.teams[1]);
        let titled = if alone { file.to_string() } else { format!("{file}: {teams}") };
        let Some(points) = m.points else {
            return Imported::new(titled, Unread, format!("{teams} has no score in this file. If it was a forfeit, set it on the Run screen."));
        };
        m.round = m.round.or_else(|| round_in(file));
        let (game, swapped) = match pick {
            Some(p) if alone && self.names(p.game).is_some() => (p.game, p.swapped),
            _ => match self.find(&m)[..] {
                [one] => one,
                ref several => {
                    let choices = if alone { self.choices(&m, points, several) } else { vec![] };
                    let text = match (several.is_empty(), m.round) {
                        (false, _) => format!("{teams} is on the schedule more than once, and the file does not say which round it is."),
                        (true, Some(round)) => format!("{teams} is not on the schedule in round {round}."),
                        (true, None) => format!("{teams} is not on the schedule."),
                    };
                    let became = if choices.is_empty() { Unread } else { Choose };
                    return Imported { choices, ..Imported::new(titled, became, text) };
                }
            },
        };
        let mut last = Final { points, tossups: m.tossups, protest: false, protests: vec![], qbj: m.qbj };
        if swapped {
            last.points.reverse();
            if let Some(teams) = last.qbj.get_mut("match_teams").and_then(Value::as_array_mut) {
                teams.reverse();
            }
        }
        let names = self.names(game).unwrap_or_default();
        let score = line(&names, last.points);
        // The same game from two files is one result, however each file is laid out.
        let id = sha(&format!("app\n{game}\n{}", canonical(&last.qbj)))[..32].to_string();
        self.hold(game, self.title(game), last, HoldReason::OtherApp, &id, vec![]).at(game, score)
    }

    /// Put a result to the director, unless it has been before.
    fn hold(&mut self, game: GameId, title: String, last: Final, why: HoldReason, id: &str, log: Vec<WireEntry>) -> Imported {
        if self.store.log(id).ok().flatten().is_some() {
            let text = match self.history.state().results.get(&game) {
                Some(r) if r.points == last.points => "This result is already counted.",
                _ => "You already decided on this result.",
            };
            return match self.waiting(id) {
                Some(waiting) => Imported { title, ..waiting },
                None => Imported::new(title, Had, text),
            };
        }
        let Final { points, tossups, protest, protests, qbj } = last;
        let command = Command::RecordImport { game, log: id.into(), points, tossups, protest, protests, qbj: Some(qbj), why };
        let record = match self.history.prepare(&command, Actor::Room, now()) {
            Ok(Some(record)) => record,
            Ok(None) => return Imported::new(title, Had, "Director already has this score."),
            Err(no) => return Imported::new(title, Unread, no.message),
        };
        let entries: Vec<Entry> = log.into_iter().map(|e| Entry { seq: e.seq, hash: e.hash, body: e.body }).collect();
        // No device's name goes on it, so nothing carries on from it or takes it for a room's own.
        let log = Log { id: id.into(), device: String::new(), game };
        if let Err(e) = self.store.add_entries(&log, &entries, &[record.clone()]) {
            return Imported::new(title, Unread, e.to_string());
        }
        self.history.commit(record);
        self.changed = true;
        let waiting = self.waiting(id).unwrap_or_else(|| Imported::new("", Review, ""));
        Imported { title, ..waiting }
    }

    /// The question still open about one log, if there is one.
    fn waiting(&self, log: &str) -> Option<Imported> {
        let t = self.history.state();
        let held = t.held.iter().find(|h| matches!(&h.result.source, Source::Room { log: l } if l == log))?;
        let current = t.results.get(&held.game);
        let ask = view::ask_about(held, current, &self.names(held.game)?)?;
        let easy = !matches!(held.reason, HoldReason::Altered | HoldReason::OtherRoom) && current.is_none_or(|r| r.agrees_with(&held.result) && !r.changes_stats(&held.result));
        Some(Imported { game: Some(held.game), ask: Some(ask), easy, ..Imported::new("", Review, "") })
    }

    fn names(&self, game: GameId) -> Option<[String; 2]> {
        let t = self.history.state();
        let sides = t.sides(t.game(game)?)?;
        Some([t.team(sides[0])?.name.clone(), t.team(sides[1])?.name.clone()])
    }

    fn title(&self, game: GameId) -> String {
        let t = self.history.state();
        let Some(g) = t.game(game) else { return String::new() };
        match g.room.and_then(|r| t.room(r)) {
            Some(room) => format!("Round {}, {}", g.round, room.name),
            None => format!("Round {}", g.round),
        }
    }

    /// The games between a match's two teams, in its round if it says one, and whether they are the other way round.
    fn find(&self, m: &Match) -> Vec<(GameId, bool)> {
        let games = &self.history.state().games;
        let fits = |g: &Game| {
            let names = self.names(g.id)?;
            let one_way = same(&names[0], &m.teams[0]) && same(&names[1], &m.teams[1]);
            let other = same(&names[0], &m.teams[1]) && same(&names[1], &m.teams[0]);
            (m.round.is_none_or(|r| r == g.round) && (one_way || other)).then_some((g.id, !one_way))
        };
        games.iter().filter_map(fits).collect()
    }

    /// What the file might be, likeliest first: games it fits, or else any in its round that has no score.
    fn choices(&self, m: &Match, points: [i32; 2], fits: &[(GameId, bool)]) -> Vec<ImportChoice> {
        let t = self.history.state();
        let any_round = Match { round: None, teams: m.teams.clone(), points: None, tossups: None, qbj: Value::Null };
        let mut found = if fits.is_empty() { self.find(&any_round) } else { fits.to_vec() };
        if found.is_empty() {
            let open = |g: &&Game| {
                let played = m.round.map_or(t.started.contains(&g.round), |r| r == g.round);
                played && !t.results.get(&g.id).is_some_and(|r| r.outcome == Outcome::Played && r.qbj.is_some())
            };
            for g in t.games.iter().filter(open) {
                let Some(names) = self.names(g.id) else { continue };
                let straight = same(&names[0], &m.teams[0]) || same(&names[1], &m.teams[1]);
                let crossed = same(&names[0], &m.teams[1]) || same(&names[1], &m.teams[0]);
                // One team it knows settles which score is whose. With none, the director has to say.
                let at = if straight || crossed { 0 } else { found.len() };
                if straight || !crossed {
                    found.insert(at, (g.id, false));
                }
                if crossed || !straight {
                    found.insert(if at == 0 { 0 } else { found.len() }, (g.id, true));
                }
            }
        }
        let label = |(game, swapped): (GameId, bool)| {
            let points = if swapped { [points[1], points[0]] } else { points };
            let label = format!("{}: {}", self.title(game), line(&self.names(game)?, points));
            Some(ImportChoice { game, swapped, label })
        };
        found.into_iter().filter_map(label).take(60).collect()
    }
}

fn line(names: &[String; 2], points: [i32; 2]) -> String {
    format!("{} {}, {} {}", names[0], points[0], names[1], points[1]).replace(" -", " −")
}

/// The same team, however its name was typed.
fn same(a: &str, b: &str) -> bool {
    let plain = |s: &str| s.chars().filter(|c| c.is_alphanumeric()).flat_map(char::to_lowercase).collect::<String>();
    a == b || (!plain(a).is_empty() && plain(a) == plain(b))
}

/// The round in a name such as `Round_3_A_B.qbj` or `R03_Room-1_A_vs_B.qbj`.
fn round_in(file: &str) -> Option<u32> {
    let name = file.to_lowercase();
    let after = name.strip_prefix("round").or_else(|| name.strip_prefix('r'))?;
    let digits: String = after.trim_start_matches([' ', '_', '-']).chars().take_while(char::is_ascii_digit).collect();
    digits.parse().ok()
}

/// One match in a QBJ file, whatever program wrote it.
struct Match {
    round: Option<u32>,
    teams: [String; 2],
    /// `None` if it was not played.
    points: Option<[i32; 2]>,
    tossups: Option<u32>,
    /// With names in place of references, because the objects they point to stay behind.
    qbj: Value,
}

fn matches(file: &Value) -> Vec<Match> {
    let mut objects = HashMap::new();
    let mut rounds = HashMap::new();
    let mut found = vec![];
    walk(file, None, &mut objects, &mut rounds, &mut found);
    let read = |(m, round): (&Value, Option<u32>)| {
        let own = m.get("_round").and_then(Value::as_u64).map(|r| r as u32);
        let id = m.get("id").and_then(Value::as_str).unwrap_or("");
        read_match(resolve(m, &objects), own.or(round).or(rounds.get(id).copied()))
    };
    found.into_iter().filter_map(read).collect()
}

/// Programs nest matches differently: alone, in a list, or deep in a tournament. Look everywhere.
fn walk<'a>(
    v: &'a Value,
    round: Option<u32>,
    objects: &mut HashMap<&'a str, &'a Value>,
    rounds: &mut HashMap<&'a str, u32>,
    found: &mut Vec<(&'a Value, Option<u32>)>,
) {
    match v {
        Value::Array(a) => a.iter().for_each(|x| walk(x, round, objects, rounds, found)),
        Value::Object(o) => {
            if let Some(id) = o.get("id").and_then(Value::as_str) {
                objects.insert(id, v);
            }
            if o.get("match_teams").is_some_and(Value::is_array) {
                o.values().for_each(|x| index(x, objects));
                return found.push((v, round));
            }
            let mut round = round;
            if let Some(Value::Array(matches)) = o.get("matches") {
                let name = o.get("name").and_then(Value::as_str).unwrap_or("");
                let digits: String = name.chars().skip_while(|c| !c.is_ascii_digit()).take_while(char::is_ascii_digit).collect();
                round = digits.parse().ok();
                for id in matches.iter().filter_map(|m| m.get("$ref")?.as_str()) {
                    round.map(|r| rounds.insert(id, r));
                }
            }
            o.values().for_each(|x| walk(x, round, objects, rounds, found));
        }
        _ => {}
    }
}

fn index<'a>(v: &'a Value, objects: &mut HashMap<&'a str, &'a Value>) {
    match v {
        Value::Array(a) => a.iter().for_each(|x| index(x, objects)),
        Value::Object(o) => {
            if let Some(id) = o.get("id").and_then(Value::as_str) {
                objects.insert(id, v);
            }
            o.values().for_each(|x| index(x, objects));
        }
        _ => {}
    }
}

fn resolve(v: &Value, objects: &HashMap<&str, &Value>) -> Value {
    match v {
        Value::Array(a) => a.iter().map(|x| resolve(x, objects)).collect(),
        Value::Object(o) => match o.get("$ref").and_then(Value::as_str) {
            Some(id) => {
                let to = objects.get(id);
                let kept = ["name", "value"].iter().filter_map(|k| Some((k.to_string(), to?.get(k)?.clone())));
                Value::Object(kept.collect())
            }
            None => Value::Object(o.iter().map(|(k, x)| (k.clone(), resolve(x, objects))).collect()),
        },
        other => other.clone(),
    }
}

fn read_match(qbj: Value, round: Option<u32>) -> Option<Match> {
    let teams = qbj.get("match_teams")?.as_array().filter(|t| t.len() == 2)?;
    let name = |i: usize| teams[i].pointer("/team/name").and_then(Value::as_str).map(|n| n.trim().to_string());
    let names = [name(0)?, name(1)?];
    let forfeit = teams.iter().any(|t| t.get("forfeit_loss") == Some(&json!(true)));
    let points = match (score(&teams[0]), score(&teams[1])) {
        (Some(a), Some(b)) if !forfeit => Some([a, b]),
        _ => None,
    };
    let tossups = qbj.get("tossups_read").and_then(Value::as_u64).map(|n| n as u32);
    Some(Match { round, teams: names, points, tossups, qbj })
}

/// The total if the file gives one. MODAQ gives only its parts.
fn score(team: &Value) -> Option<i32> {
    let whole = |v: &Value| v.as_f64().filter(|n| n.fract() == 0.0 && n.abs() < 1e6).map(|n| n as i32);
    if let Some(points) = team.get("points").and_then(whole) {
        return Some(points);
    }
    let players = team.get("match_players")?.as_array()?;
    let mut total = 0i32;
    for c in players.iter().filter_map(|p| p.get("answer_counts")?.as_array()).flatten() {
        let value = c.pointer("/answer/value").or_else(|| c.pointer("/answer_type/value")).and_then(whole)?;
        total = total.checked_add(value.checked_mul(c.get("number").and_then(whole)?)?)?;
    }
    for extra in ["bonus_points", "bonus_bounceback_points", "lightning_points"] {
        total = total.checked_add(team.get(extra).and_then(whole).unwrap_or(0))?;
    }
    Some(total)
}
