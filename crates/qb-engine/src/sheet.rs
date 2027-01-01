//! A whole scoresheet typed in by the director, or an existing box score opened for changes.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

use crate::boxes::{self, GameBox, PlayerBox};
use crate::desk::Job;
use crate::model::*;
use crate::view::side_names;

/// How many of each answer value.
pub type Counts = Vec<(i32, u32)>;

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct Scoresheet {
    /// Tossups read, with overtime.
    pub tossups: u32,
    pub overtime: u32,
    pub teams: [SheetTeam; 2],
    pub moderator: String,
    pub scorekeeper: String,
    pub notes: String,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct SheetTeam {
    pub players: Vec<SheetPlayer>,
    pub bonus_points: i32,
    pub bounceback_points: i32,
    pub lightning: i32,
    /// Points in each part of the game that is not tossups, in order. They make up `lightning`.
    #[serde(default)]
    pub parts: Vec<i32>,
    /// Bonuses heard, where counting correct tossups does not say.
    #[serde(default)]
    pub bonuses: Option<u32>,
    /// Which of the answers above came in overtime.
    pub overtime: Counts,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct SheetPlayer {
    pub name: String,
    /// Tossups heard. 0 for someone who did not play.
    pub heard: u32,
    pub counts: Counts,
}

/// A game's scoresheet as it is now, ready to be typed into.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct SheetView {
    pub names: [String; 2],
    pub rules: Rules,
    /// Every tossup value, highest first.
    pub values: Vec<i32>,
    pub sheet: Scoresheet,
    /// It has player statistics already.
    pub filled: bool,
    /// It has a record of every question, which is lost if the answers change.
    pub questions: bool,
}

fn worth(counts: &[(i32, u32)]) -> i32 {
    counts.iter().map(|(v, n)| v * *n as i32).sum()
}
fn right(counts: &[(i32, u32)]) -> u32 {
    counts.iter().filter(|(v, _)| *v > 0).map(|(_, n)| n).sum()
}
fn tidy(counts: &[(i32, u32)]) -> BTreeMap<i32, u32> {
    let mut out = BTreeMap::new();
    for (v, n) in counts.iter().filter(|(_, n)| *n > 0) {
        *out.entry(*v).or_default() += n;
    }
    out
}

impl SheetTeam {
    fn right(&self) -> u32 {
        self.players.iter().map(|p| right(&p.counts)).sum()
    }
    /// One for every correct tossup, except in overtime when that has none.
    pub fn bonuses_heard(&self, rules: &Rules) -> u32 {
        if let Some(said) = self.bonuses.filter(|_| rules.bonuses_vary()) {
            return said;
        }
        match (rules.bonuses, rules.overtime_bonuses) {
            (false, _) => 0,
            (true, true) => self.right(),
            (true, false) => self.right().saturating_sub(right(&self.overtime)),
        }
    }
    pub fn points(&self) -> i32 {
        self.players.iter().map(|p| worth(&p.counts)).sum::<i32>() + self.bonus_points + self.bounceback_points + self.extra()
    }
    /// Points from everything that is not a tossup or a bonus.
    fn extra(&self) -> i32 {
        if self.parts.is_empty() { self.lightning } else { self.parts.iter().sum() }
    }
    fn is_empty(&self) -> bool {
        self.players.iter().all(|p| p.heard == 0 && tidy(&p.counts).is_empty())
    }
}

impl Scoresheet {
    /// The first team with a line that was used and has nobody's name on it. Saved, it would be lost.
    pub fn unnamed(&self) -> Option<usize> {
        let lost = |p: &SheetPlayer| p.name.trim().is_empty() && (p.heard > 0 || !tidy(&p.counts).is_empty());
        self.teams.iter().position(|t| t.players.iter().any(lost))
    }

    /// Numbers no scoresheet could hold.
    pub fn is_nonsense(&self) -> bool {
        let team = |t: &SheetTeam| {
            t.players.len() > 100
                || t.players.iter().any(|p| p.heard > 1000 || p.counts.iter().any(|(v, n)| v.abs() > 1000 || *n > 1000))
                || [t.bonus_points, t.bounceback_points, t.lightning].iter().any(|p| p.abs() > 5000)
                || t.parts.iter().any(|p| p.abs() > 5000)
                || t.bonuses.is_some_and(|b| b > 1000)
                || t.overtime.iter().any(|(v, n)| v.abs() > 1000 || *n > 1000)
        };
        self.tossups > 1000 || self.overtime > self.tossups || self.teams.iter().any(team)
    }

    /// What does not add up, in words the director can check against the paper.
    pub fn problems(&self, points: [i32; 2], rules: &Rules, names: &[String; 2]) -> Vec<String> {
        let mut out = vec![];
        for (i, team) in self.teams.iter().enumerate() {
            let name = &names[i];
            if team.is_empty() {
                if !self.teams[1 - i].is_empty() {
                    out.push(format!("{name} has no players."));
                }
                continue;
            }
            for p in &team.players {
                let answers: u32 = p.counts.iter().map(|(_, n)| n).sum();
                if p.heard > self.tossups {
                    out.push(format!("{} heard {} tossups, but {} were read.", p.name, p.heard, self.tossups));
                } else if answers > p.heard {
                    out.push(format!("{} answered {answers} tossups but heard {}.", p.name, p.heard));
                }
            }
            let heard: u32 = team.players.iter().map(|p| p.heard).sum();
            if heard > self.tossups * rules.players {
                out.push(format!("{name} has more than {} players in at once.", rules.players));
            }
            let bonuses = team.bonuses_heard(rules);
            if team.bonus_points > bonuses as i32 * rules.bonus_most() {
                out.push(format!("{name} heard {bonuses} bonuses, which cannot be worth {}.", team.bonus_points));
            } else if rules.bonuses && team.bonus_points % rules.bonus_part.max(1) != 0 {
                out.push(format!("{name}’s bonus points are not a multiple of {}.", rules.bonus_part));
            }
            for ((what, most), got) in rules.figures().iter().zip(&team.parts) {
                if got > most {
                    out.push(format!("{name} cannot score {got} in {what}. The most is {most}."));
                }
            }
            if rules.bonuses_vary() && bonuses > team.right() {
                out.push(format!("{name} heard {bonuses} bonuses but answered {} tossups.", team.right()));
            }
            let all = tidy(&team.players.iter().flat_map(|p| p.counts.clone()).collect::<Vec<_>>());
            if tidy(&team.overtime).iter().any(|(v, n)| all.get(v).is_none_or(|a| a < n)) {
                out.push(format!("{name} has more answers in overtime than in the whole game."));
            }
            if team.points() != points[i] {
                out.push(format!("{name} adds up to {}, not {}.", team.points(), points[i]));
            }
        }
        let right: u32 = self.teams.iter().map(SheetTeam::right).sum();
        if right > self.tossups {
            out.push(format!("{right} tossups were answered correctly, but {} were read.", self.tossups));
        }
        out.iter().map(|p| p.replace('-', "−")).collect()
    }

    /// The same thing as a QBJ match. Anything else the old one said is kept, except the record of each
    /// question once the answers no longer match it.
    pub fn write(&self, points: [i32; 2], rules: &Rules, names: &[String; 2], old: Option<&GameResult>) -> Value {
        let before = old.and_then(|r| r.qbj.as_ref()).and_then(Value::as_object).cloned().unwrap_or_default();
        let mut out = before.clone();
        let sides = before.get("match_teams").and_then(Value::as_array).cloned().unwrap_or_default();
        let counts = |c: &[(i32, u32)]| -> Vec<Value> {
            tidy(c).iter().rev().map(|(v, n)| json!({ "number": n, "answer": { "value": v } })).collect()
        };
        let teams: Vec<Value> = self
            .teams
            .iter()
            .enumerate()
            .map(|(i, team)| {
                let mut side = sides.get(i).and_then(Value::as_object).cloned().unwrap_or_default();
                let players: Vec<Value> = team
                    .players
                    .iter()
                    .filter(|p| p.heard > 0 || !tidy(&p.counts).is_empty())
                    .map(|p| {
                        json!({ "player": { "name": p.name.trim() }, "tossups_heard": p.heard, "answer_counts": counts(&p.counts) })
                    })
                    .collect();
                side.entry("team").or_insert_with(|| json!({ "name": names[i] }));
                side.insert("points".into(), json!(points[i]));
                side.insert("match_players".into(), json!(players));
                let mut set = |key: &str, used: bool, value: i64| {
                    side.remove(key);
                    if used {
                        side.insert(key.into(), json!(value));
                    }
                };
                set("bonuses_heard", rules.bonuses, team.bonuses_heard(rules).into());
                set("bonus_points", rules.bonuses, team.bonus_points.into());
                set("bonus_bounceback_points", rules.bouncebacks, team.bounceback_points.into());
                set("lightning_points", rules.lightning, team.extra().into());
                side.remove("_parts");
                if !team.parts.is_empty() {
                    let figures = rules.figures();
                    let parts: Vec<Value> =
                        figures.iter().zip(&team.parts).map(|((name, _), got)| json!({ "name": name, "points": got })).collect();
                    side.insert("_parts".into(), json!(parts));
                }
                side.remove("YfData");
                if self.overtime > 0 {
                    side.insert("YfData".into(), json!({ "overTimeBuzzes": counts(&team.overtime) }));
                }
                Value::Object(side)
            })
            .collect();
        out.insert("match_teams".into(), json!(teams));
        out.insert("tossups_read".into(), json!(self.tossups));
        out.insert("overtime_tossups_read".into(), json!(self.overtime));
        write_people(&mut out, [("moderator", &self.moderator), ("scorekeeper", &self.scorekeeper), ("notes", &self.notes)]);
        let answers = |of: &Map<String, Value>| {
            let result = GameResult {
                points,
                outcome: Outcome::Played,
                source: Source::Director,
                tossups: None,
                qbj: Some(Value::Object(of.clone())),
            };
            boxes::read(&result).map(|b| b.teams.map(|t| (t.players, t.bonus_points, t.bounceback_points)))
        };
        if answers(&before) != answers(&out) {
            out.remove("match_questions");
        }
        Value::Object(out)
    }
}

fn write_people(out: &mut Map<String, Value>, said: [(&str, &String); 3]) {
    for (key, value) in said {
        match value.trim() {
            "" => out.remove(key),
            said => out.insert(key.into(), json!(said)),
        };
    }
}

pub fn sheet(t: &Tournament, game: GameId) -> Option<SheetView> {
    let g = t.game(game)?;
    let sides = t.sides(g)?;
    let rules = t.begun.get(&game).map_or(&t.rules, |b| &b.rules).clone();
    let result = t.results.get(&game);
    let found = result.and_then(boxes::read);
    let filled = found.is_some();
    let said = |key: &str| {
        result.and_then(|r| r.qbj.as_ref()?.get(key)?.as_str()).unwrap_or_default().to_string()
    };
    let official = |job: Job, key: &str| {
        let given = || t.official(g, job).map_or(String::new(), |p| p.name.clone());
        Some(said(key)).filter(|n| !n.is_empty()).unwrap_or_else(given)
    };
    let questions = found.as_ref().is_some_and(|b| !b.questions.is_empty());
    let read = found.unwrap_or_else(|| GameBox { tossups: result.and_then(|r| r.tossups), ..GameBox::default() });
    let mut values = rules.values();
    values.extend(read.teams.iter().flat_map(|x| &x.players).flat_map(|p| p.counts.keys()));
    values.sort_unstable_by(|a, b| b.cmp(a));
    values.dedup();
    let list = |c: &BTreeMap<i32, u32>| -> Counts { c.iter().rev().map(|(v, n)| (*v, *n)).collect() };
    let team = |i: usize| {
        let (mine, id) = (&read.teams[i], sides[i]);
        let player = |p: &PlayerBox| SheetPlayer { name: p.name.clone(), heard: p.heard, counts: list(&p.counts) };
        let mut players: Vec<SheetPlayer> = mine.players.iter().map(player).collect();
        for p in t.team(id).iter().flat_map(|x| &x.players) {
            if !players.iter().any(|x| x.name.eq_ignore_ascii_case(&p.name)) {
                players.push(SheetPlayer { name: p.name.clone(), ..SheetPlayer::default() });
            }
        }
        SheetTeam {
            players,
            bonus_points: mine.bonus_points,
            bounceback_points: mine.bounceback_points,
            lightning: mine.lightning,
            parts: rules
                .figures()
                .iter()
                .map(|(name, _)| mine.parts.iter().filter(|(n, _)| n.eq_ignore_ascii_case(name)).map(|(_, p)| p).sum())
                .collect(),
            bonuses: rules.bonuses_vary().then_some(mine.bonuses_heard),
            overtime: list(&mine.overtime_counts),
        }
    };
    Some(SheetView {
        names: side_names(t, g),
        values,
        sheet: Scoresheet {
            tossups: read.tossups.unwrap_or(rules.tossups),
            overtime: read.overtime_tossups,
            teams: [team(0), team(1)],
            moderator: official(Job::Moderator, "moderator"),
            scorekeeper: official(Job::Scorekeeper, "scorekeeper"),
            notes: said("notes"),
        },
        filled,
        questions,
        rules,
    })
}
