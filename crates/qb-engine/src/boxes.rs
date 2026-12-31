//! Reading the box score a room sent. Anything missing stays unknown; nothing here is guessed.

use std::collections::BTreeMap;

use serde_json::Value;

use crate::model::{GameResult, Outcome};

#[derive(Debug, Clone, Default, PartialEq)]
pub struct PlayerBox {
    pub name: String,
    pub heard: u32,
    /// Tossup value to how many.
    pub counts: BTreeMap<i32, u32>,
}

impl PlayerBox {
    pub fn points(&self) -> i32 {
        self.counts.iter().map(|(v, n)| v * *n as i32).sum()
    }
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct TeamBox {
    pub players: Vec<PlayerBox>,
    pub bonuses_heard: u32,
    pub bonus_points: i32,
    pub bounceback_points: i32,
    pub lightning: i32,
    /// Points in each part of the game that is not tossups. Empty when the room did not say.
    pub parts: Vec<(String, i32)>,
    /// Points from overtime tossups, so that scoring rates can leave them out.
    pub overtime: i32,
    /// How many of each value those were.
    pub overtime_counts: BTreeMap<i32, u32>,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct Question {
    pub number: u32,
    /// The value of every buzz, including 0 for a wrong answer without a penalty.
    pub buzzes: Vec<i32>,
    pub bonus: Option<i32>,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct GameBox {
    pub teams: [TeamBox; 2],
    pub tossups: Option<u32>,
    pub overtime_tossups: u32,
    pub questions: Vec<Question>,
}

/// `None` for forfeits and for scores typed in without a box score.
pub fn read(result: &GameResult) -> Option<GameBox> {
    let qbj = result.qbj.as_ref().filter(|_| result.outcome == Outcome::Played)?;
    let [first, second] = list(qbj, "match_teams") else { return None };
    let teams = [team(first), team(second)];
    if teams.iter().all(|t| t.players.is_empty()) {
        return None;
    }
    Some(GameBox {
        teams,
        tossups: result.tossups.or_else(|| qbj.get("tossups_read").and_then(Value::as_u64).map(|n| n as u32)),
        overtime_tossups: number(qbj, "overtime_tossups_read") as u32,
        questions: list(qbj, "match_questions").iter().map(question).collect(),
    })
}

fn list<'a>(of: &'a Value, key: &str) -> &'a [Value] {
    of.get(key).and_then(Value::as_array).map_or(&[], Vec::as_slice)
}
fn number(of: &Value, key: &str) -> i32 {
    of.get(key).and_then(Value::as_f64).unwrap_or(0.0) as i32
}

fn counts(of: &Value, key: &str) -> BTreeMap<i32, u32> {
    let mut out = BTreeMap::new();
    for c in list(of, key) {
        let value = c.pointer("/answer/value").or_else(|| c.pointer("/answer_type/value")).and_then(Value::as_f64);
        let n = number(c, "number").max(0) as u32;
        if let Some(v) = value.filter(|_| n > 0) {
            let had: &mut u32 = out.entry(v as i32).or_default();
            *had = had.saturating_add(n);
        }
    }
    out
}

fn team(of: &Value) -> TeamBox {
    let overtime = of.get("YfData").map(|y| counts(y, "overTimeBuzzes")).unwrap_or_default();
    TeamBox {
        players: list(of, "match_players")
            .iter()
            .filter_map(|p| {
                let name = p.pointer("/player/name").and_then(Value::as_str)?.to_string();
                Some(PlayerBox { name, heard: number(p, "tossups_heard").max(0) as u32, counts: counts(p, "answer_counts") })
            })
            .filter(|p| p.heard > 0)
            .collect(),
        bonuses_heard: number(of, "bonuses_heard").max(0) as u32,
        bonus_points: number(of, "bonus_points"),
        bounceback_points: number(of, "bonus_bounceback_points"),
        lightning: number(of, "lightning_points"),
        parts: list(of, "_parts")
            .iter()
            .filter_map(|p| Some((p.get("name")?.as_str()?.to_string(), number(p, "points"))))
            .collect(),
        overtime: overtime.iter().map(|(v, n)| v * *n as i32).sum(),
        overtime_counts: overtime,
    }
}

fn question(of: &Value) -> Question {
    Question {
        number: number(of, "question_number").max(0) as u32,
        buzzes: list(of, "buzzes")
            .iter()
            .filter_map(|b| b.pointer("/result/value").and_then(Value::as_f64).map(|v| v as i32))
            .collect(),
        bonus: of.get("bonus_points").and_then(Value::as_f64).map(|v| v as i32),
    }
}

/// Whether the numbers in a box score are ones a game could have. Adding up others can overflow.
pub fn believable(qbj: &Value) -> bool {
    let at = |of: &Value, key: &str, most: f64| of.get(key).and_then(Value::as_f64).is_none_or(|n| n.abs() <= most);
    let few = |of: &Value, key: &str, most: usize| list(of, key).len() <= most;
    // Adds to `sum`, so that a value listed many times is held to the same limit.
    let answers = |of: &Value, key: &str, sum: &mut f64| {
        list(of, key).iter().all(|c| {
            let n = c.get("number").and_then(Value::as_f64).unwrap_or(0.0);
            *sum += n;
            (0.0..=1000.0).contains(&n)
                && *sum <= 1000.0
                && ["answer", "answer_type"].iter().all(|k| c.get(k).is_none_or(|a| at(a, "value", 1000.0)))
        })
    };
    let team = |t: &Value| {
        let (mut all, mut overtime) = (0.0, 0.0);
        ["bonuses_heard", "bonus_points", "bonus_bounceback_points", "lightning_points"].iter().all(|k| at(t, k, 5000.0))
            && few(t, "match_players", 100)
            && list(t, "match_players").iter().all(|p| at(p, "tossups_heard", 1000.0) && answers(p, "answer_counts", &mut all))
            && few(t, "_parts", 100)
            && list(t, "_parts").iter().all(|p| at(p, "points", 5000.0))
            && t.get("YfData").is_none_or(|y| answers(y, "overTimeBuzzes", &mut overtime))
    };
    at(qbj, "tossups_read", 1000.0)
        && at(qbj, "overtime_tossups_read", 1000.0)
        && list(qbj, "match_teams").iter().all(team)
        && few(qbj, "match_questions", 1000)
        && list(qbj, "match_questions").iter().all(|q| {
            at(q, "question_number", 1000.0)
                && at(q, "bonus_points", 5000.0)
                && few(q, "buzzes", 100)
                && list(q, "buzzes").iter().all(|b| b.get("result").is_none_or(|r| at(r, "value", 1000.0)))
        })
}

impl GameResult {
    /// Whether `new` credits anyone with something this result does not, or the other way round.
    /// A result without player statistics has nothing to say about them.
    pub fn changes_stats(&self, new: &GameResult) -> bool {
        let credit = |r: &GameResult| {
            let mut teams = read(r)?.teams;
            teams.iter_mut().for_each(|t| t.players.sort_by(|a, b| a.name.cmp(&b.name)));
            Some(teams.map(|t| (t.players, t.bonuses_heard, t.bonus_points, t.bounceback_points, t.lightning, t.parts)))
        };
        match (credit(self), credit(new)) {
            (Some(old), Some(new)) => old != new && new.iter().any(|t| !t.0.is_empty()),
            _ => false,
        }
    }
}
