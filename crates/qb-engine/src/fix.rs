//! Correcting a player's name everywhere it was written.

use serde_json::{json, Value};

use crate::model::*;

fn same(a: &str, b: &str) -> bool {
    a.trim().to_lowercase() == b.trim().to_lowercase()
}

impl NameFix {
    /// The right name for one a room or an old scoresheet used.
    fn right<'a>(&'a self, team: TeamId, name: &'a str) -> &'a str {
        if self.team == team && same(&self.from, name) { &self.to } else { name }
    }
}

impl Tournament {
    /// What this player is really called.
    pub fn right_name(&self, team: TeamId, name: &str) -> String {
        self.fixes.iter().fold(name.trim().to_string(), |n, f| f.right(team, &n).to_string())
    }

    /// A box score with every wrong name put right.
    pub fn with_right_names(&self, sides: [TeamId; 2], mut result: GameResult) -> GameResult {
        for f in self.fixes.iter().filter(|f| sides.contains(&f.team)) {
            fix(&mut result, sides, f);
        }
        result
    }
}

/// Write the right name in one box score. A player there under both names becomes one.
pub fn fix(result: &mut GameResult, sides: [TeamId; 2], f: &NameFix) {
    let (Some(side), Some(qbj)) = (sides.iter().position(|s| *s == f.team), result.qbj.as_mut()) else { return };
    let mut team_name = None;
    if let Some(team) = qbj.pointer_mut(&format!("/match_teams/{side}")) {
        team_name = team.pointer("/team/name").and_then(Value::as_str).map(str::to_string);
        if let Some(players) = team.get_mut("match_players").and_then(Value::as_array_mut) {
            rename(players, f);
        }
    }
    let ours = |of: &Value| match (of.pointer("/team/name").and_then(Value::as_str), &team_name) {
        (Some(a), Some(b)) => same(a, b),
        _ => false,
    };
    for q in qbj.get_mut("match_questions").and_then(Value::as_array_mut).into_iter().flatten() {
        for buzz in q.get_mut("buzzes").and_then(Value::as_array_mut).into_iter().flatten() {
            if ours(buzz) {
                write_name(buzz, f);
            }
        }
    }
}

fn write_name(of: &mut Value, f: &NameFix) -> bool {
    match of.pointer_mut("/player/name") {
        Some(name) if name.as_str().is_some_and(|n| same(n, &f.from)) => {
            *name = json!(f.to);
            true
        }
        Some(name) => name.as_str().is_some_and(|n| same(n, &f.to)),
        None => false,
    }
}

fn rename(players: &mut Vec<Value>, f: &NameFix) {
    let mut first: Option<usize> = None;
    let mut i = 0;
    while i < players.len() {
        if !write_name(&mut players[i], f) {
            i += 1;
            continue;
        }
        let Some(kept) = first else {
            first = Some(i);
            i += 1;
            continue;
        };
        let other = players.remove(i);
        add(&mut players[kept], &other);
    }
}

/// Add one player's numbers to another's.
fn add(to: &mut Value, from: &Value) {
    let heard = |v: &Value| v.get("tossups_heard").and_then(Value::as_f64).unwrap_or(0.0) as i64;
    to["tossups_heard"] = json!(heard(to).saturating_add(heard(from)));
    let worth = |c: &Value| c.pointer("/answer/value").or_else(|| c.pointer("/answer_type/value")).and_then(Value::as_f64);
    let number = |c: &Value| c.get("number").and_then(Value::as_f64).unwrap_or(0.0) as i64;
    let mut counts = to.get("answer_counts").and_then(Value::as_array).cloned().unwrap_or_default();
    for c in from.get("answer_counts").and_then(Value::as_array).into_iter().flatten() {
        match counts.iter_mut().find(|x| worth(x) == worth(c)) {
            Some(x) => x["number"] = json!(number(x).saturating_add(number(c))),
            None => counts.push(c.clone()),
        }
    }
    to["answer_counts"] = json!(counts);
}
