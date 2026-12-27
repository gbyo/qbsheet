use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::team_name;
use crate::model::*;
use crate::standings::table;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct StandingsView {
    pub name: String,
    /// Latest stage first.
    pub stages: Vec<StageTable>,
    pub players: Vec<PlayerRow>,
    /// Every tossup value anyone has scored, highest first. The columns of the player table.
    pub values: Vec<i32>,
    /// Finished games with no box score, so the player table is honest about what it leaves out.
    pub games_without_players: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct StageTable {
    pub name: String,
    pub groups: Vec<GroupTable>,
    pub carries_over: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct GroupTable {
    pub name: String,
    pub rows: Vec<TeamRow>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct TeamRow {
    pub team: TeamId,
    pub name: String,
    pub rank: usize,
    pub wins: u32,
    pub losses: u32,
    pub ties: u32,
    pub points_per_game: Option<f64>,
    pub points_against_per_game: Option<f64>,
    /// "Head to head", when that is what put this team where it is.
    pub because: Option<String>,
    pub dropped: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct PlayerRow {
    pub name: String,
    pub team: String,
    pub games: u32,
    pub tossups_heard: f64,
    /// In the same order as `StandingsView::values`.
    pub counts: Vec<u32>,
    pub points: i32,
    pub points_per_game: f64,
}

pub fn standings(t: &Tournament) -> StandingsView {
    let stages = t
        .stages
        .iter()
        .rev()
        .filter_map(|s| {
            let groups: Vec<GroupTable> = (0..s.groups.len())
                .filter_map(|g| {
                    let rows = table(t, s.id, g)?
                        .into_iter()
                        .map(|r| TeamRow {
                            team: r.team,
                            name: team_name(t, r.team),
                            rank: r.rank,
                            wins: r.wins,
                            losses: r.losses,
                            ties: r.ties,
                            points_per_game: r.points_per_game(),
                            points_against_per_game: (r.scored > 0).then(|| r.points_against as f64 / r.scored as f64),
                            because: r.because.filter(|_| r.wins + r.losses + r.ties > 0),
                            dropped: t.team(r.team).is_none_or(|x| x.dropped),
                        })
                        .collect();
                    Some(GroupTable { name: s.groups[g].name.clone(), rows })
                })
                .collect();
            (!groups.is_empty()).then(|| StageTable {
                name: s.name.clone(),
                groups,
                carries_over: s.ledger == Ledger::CarryOver,
            })
        })
        .collect();
    let (values, players, games_without_players) = players(t);
    StandingsView { name: t.name.clone(), stages, players, values, games_without_players }
}

#[derive(Default)]
struct Line {
    games: u32,
    heard: f64,
    counts: BTreeMap<i32, u32>,
}

/// Player totals from the QBJ box scores rooms sent. Games without one are counted, not guessed.
fn players(t: &Tournament) -> (Vec<i32>, Vec<PlayerRow>, u32) {
    let mut lines: BTreeMap<(TeamId, String), Line> = BTreeMap::new();
    let mut without = 0;
    for (id, result) in &t.results {
        if result.outcome != Outcome::Played {
            continue;
        }
        let sides = t.game(*id).and_then(|g| t.sides(g));
        let teams = result.qbj.as_ref().and_then(|q| q.get("match_teams")).and_then(Value::as_array);
        let (Some(sides), Some(teams)) = (sides, teams) else {
            without += 1;
            continue;
        };
        for (side, team) in sides.iter().zip(teams) {
            for p in team.get("match_players").and_then(Value::as_array).into_iter().flatten() {
                let Some(name) = p.pointer("/player/name").and_then(Value::as_str) else { continue };
                let heard = p.get("tossups_heard").and_then(Value::as_f64).unwrap_or(0.0);
                if heard <= 0.0 {
                    continue;
                }
                let line = lines.entry((*side, name.to_string())).or_default();
                line.games += 1;
                line.heard += heard;
                for c in p.get("answer_counts").and_then(Value::as_array).into_iter().flatten() {
                    let value = c.pointer("/answer/value").or_else(|| c.pointer("/answer_type/value"));
                    let number = c.get("number").and_then(Value::as_u64).unwrap_or(0) as u32;
                    if let Some(v) = value.and_then(Value::as_i64) {
                        *line.counts.entry(v as i32).or_default() += number;
                    }
                }
            }
        }
    }
    let mut values: Vec<i32> = lines.values().flat_map(|l| l.counts.keys().copied()).collect();
    values.sort_unstable_by(|a, b| b.cmp(a));
    values.dedup();
    let mut rows: Vec<PlayerRow> = lines
        .into_iter()
        .map(|((team, name), l)| {
            let points: i32 = l.counts.iter().map(|(v, n)| v * *n as i32).sum();
            PlayerRow {
                name,
                team: team_name(t, team),
                games: l.games,
                tossups_heard: l.heard,
                counts: values.iter().map(|v| l.counts.get(v).copied().unwrap_or(0)).collect(),
                points,
                points_per_game: points as f64 / l.games as f64,
            }
        })
        .collect();
    rows.sort_by(|a, b| b.points_per_game.total_cmp(&a.points_per_game).then_with(|| a.name.cmp(&b.name)));
    (values, rows, without)
}
