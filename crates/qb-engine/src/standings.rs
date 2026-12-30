//! Who is ahead, and why.

use std::cmp::Ordering;
use std::collections::HashMap;

use serde::{Deserialize, Serialize};

use crate::model::*;
use crate::swaps::Style;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Row {
    pub team: TeamId,
    /// Teams that cannot be separated share a rank.
    pub rank: usize,
    pub wins: u32,
    pub losses: u32,
    pub ties: u32,
    pub points_for: i32,
    pub points_against: i32,
    /// Games with a real score, so not forfeits.
    pub scored: u32,
    /// Why this team is above the next one with the same record.
    pub because: Option<String>,
    /// Still level after everything we can measure. A person has to decide.
    pub level: bool,
}

impl Row {
    pub fn played(&self) -> u32 {
        self.wins + self.losses + self.ties
    }
    pub fn points_per_game(&self) -> Option<f64> {
        (self.scored > 0).then(|| self.points_for as f64 / self.scored as f64)
    }
}

struct Met {
    sides: [TeamId; 2],
    result: GameResult,
}

/// The finished games that count for a group, including carried ones.
fn ledger(t: &Tournament, stage: &Stage, members: &[TeamId], group: usize) -> Vec<Met> {
    t.games
        .iter()
        .filter_map(|g| {
            let result = t.results.get(&g.id)?.clone();
            let sides = t.sides(g)?;
            counts_in(stage, group, g, &sides, members).then_some(Met { sides, result })
        })
        .collect()
}

/// Whether a game counts in a group's standings: one of its own, or an earlier one carried over.
pub fn counts_in(stage: &Stage, group: usize, game: &Game, sides: &[TeamId; 2], members: &[TeamId]) -> bool {
    if game.tiebreaker {
        return false;
    }
    if stage.groups[group].style == Style::Done {
        return game.round < stage.rounds.0 && sides.iter().any(|s| members.contains(s));
    }
    // A game between two groups counts for the team that is in this one.
    let here = game.stage == stage.id
        && (game.group == group || game.teams.is_some() && sides.iter().any(|s| members.contains(s)));
    let carried = stage.ledger == Ledger::CarryOver
        && !stage.groups[group].fresh
        && game.round < stage.rounds.0
        && sides.iter().all(|s| members.contains(s));
    here || carried
}

/// The group number that a decision between wild cards is filed under.
pub fn wild_group(stage: &Stage, place: usize) -> usize {
    stage.groups.len() + place
}

/// The teams that finished `place` in each of these groups, best first: by record, then by points per
/// bonus, or by points per game when any of them has no box scores.
pub fn wild_cards(t: &Tournament, stage: StageId, groups: &[usize], place: usize) -> Option<Vec<Row>> {
    let s = t.stage(stage)?;
    let mut rows = vec![];
    for g in groups {
        let row = table(t, stage, *g)?.get(place.checked_sub(1)?)?.clone();
        let (mut heard, mut points) = (0, 0);
        for game in t.games.iter().filter(|x| x.stage == stage && !x.tiebreaker) {
            let sides = t.sides(game)?;
            let Some(me) = sides.iter().position(|x| *x == row.team) else { continue };
            if let Some(sheet) = t.results.get(&game.id).and_then(crate::boxes::read) {
                heard += sheet.teams[me].bonuses_heard;
                points += sheet.teams[me].bonus_points;
            }
        }
        rows.push((row, (heard > 0).then(|| points as f64 / heard as f64)));
    }
    let bonuses = rows.iter().all(|(_, b)| b.is_some());
    let measure = |r: &(Row, Option<f64>)| (record(&r.0), if bonuses { r.1 } else { r.0.points_per_game() }.unwrap_or(0.0));
    let compare = |a: &(Row, Option<f64>), b: &(Row, Option<f64>)| {
        let (a, b) = (measure(a), measure(b));
        b.0.total_cmp(&a.0).then(b.1.total_cmp(&a.1))
    };
    rows.sort_by(compare);
    let decided: Vec<&TieDecision> = t.ties.iter().filter(|d| d.stage == stage && d.group == wild_group(s, place)).collect();
    let mut out: Vec<Row> = vec![];
    let mut i = 0;
    while i < rows.len() {
        let same = rows[i..].iter().take_while(|r| compare(r, &rows[i]).is_eq()).count();
        let level: Vec<Row> = rows[i..i + same].iter().map(|r| r.0.clone()).collect();
        if let Err(level) = by_decision(level, &decided, i + 1, &mut out) {
            let from = out.len();
            for mut row in level {
                (row.rank, row.level) = (i + 1, same > 1);
                out.push(row);
            }
            play_off(t, stage, &mut out[from..], i + 1);
        }
        i += same;
    }
    Some(out)
}

/// `None` while the group has no teams yet.
pub fn table(t: &Tournament, stage: StageId, group: usize) -> Option<Vec<Row>> {
    let stage = t.stage(stage)?;
    let members = stage.groups.get(group)?.teams.clone()?;
    let games = ledger(t, stage, &members, group);
    let decided: Vec<&TieDecision> = t.ties.iter().filter(|d| d.stage == stage.id && d.group == group).collect();

    if stage.groups[group].style.is_bracket() {
        return Some(bracket(t, stage, group, &games, &decided));
    }
    let mut rows: Vec<Row> = members.iter().map(|m| tally(*m, &games)).collect();
    rows.sort_by(|a, b| record(b).total_cmp(&record(a)));

    let mut out: Vec<Row> = vec![];
    for cluster in split(rows, |a, b| record(a) == record(b)) {
        let from = out.len();
        separate(cluster, &games, &decided, &mut out);
        play_off(t, stage.id, &mut out[from..], 1_000 + from);
    }
    // `separate` leaves equal markers on rows it could not split; turn the markers into places.
    let markers: Vec<usize> = out.iter().map(|r| r.rank).collect();
    for i in 0..out.len() {
        out[i].rank = if i > 0 && markers[i] == markers[i - 1] { out[i - 1].rank } else { i + 1 };
    }
    Some(out)
}

/// Places in an elimination bracket: how far each team got.
fn bracket(t: &Tournament, stage: &Stage, group: usize, games: &[Met], decided: &[&TieDecision]) -> Vec<Row> {
    let places = crate::swaps::standing(t, stage, group);
    let done = t.stage_done(stage.id);
    let mut out: Vec<Row> = vec![];
    for same in places.chunk_by(|a, b| a.1 == b.1) {
        let rows: Vec<Row> = same.iter().map(|(id, _)| tally(*id, games)).collect();
        if let Err(rows) = by_decision(rows, decided, out.len() + 1, &mut out) {
            let rank = out.len() + 1;
            let from = out.len();
            out.extend(rows.into_iter().map(|r| Row { rank, level: done && same.len() > 1, ..r }));
            play_off(t, stage.id, &mut out[from..], rank);
        }
    }
    out
}

fn tally(team: TeamId, games: &[Met]) -> Row {
    let mut row = Row {
        team,
        rank: 0,
        wins: 0,
        losses: 0,
        ties: 0,
        points_for: 0,
        points_against: 0,
        scored: 0,
        because: None,
        level: false,
    };
    for g in games {
        let Some(me) = g.sides.iter().position(|s| *s == team) else { continue };
        match g.result.winner() {
            Some(w) if w == me => row.wins += 1,
            Some(_) => row.losses += 1,
            None => row.ties += 1,
        }
        if g.result.outcome == Outcome::Played {
            row.scored += 1;
            row.points_for += g.result.points[me];
            row.points_against += g.result.points[1 - me];
        }
    }
    row
}

fn record(r: &Row) -> f64 {
    if r.played() == 0 { 0.5 } else { (r.wins as f64 + r.ties as f64 / 2.0) / r.played() as f64 }
}

fn split(rows: Vec<Row>, same: impl Fn(&Row, &Row) -> bool) -> Vec<Vec<Row>> {
    let mut out: Vec<Vec<Row>> = vec![];
    for row in rows {
        match out.last_mut() {
            Some(last) if same(&last[0], &row) => last.push(row),
            _ => out.push(vec![row]),
        }
    }
    out
}

/// Let tiebreaker games put teams in order, unless the director already did. `marker` is the rank of the
/// first of these rows.
fn play_off(t: &Tournament, stage: StageId, rows: &mut [Row], marker: usize) {
    let mut games: Vec<&Game> = t.games.iter().filter(|g| g.tiebreaker && g.stage == stage).collect();
    games.sort_by_key(|g| (g.round, g.id));
    let free = |id| rows.iter().any(|r| r.team == id && r.because.as_deref() != Some("Director's decision"));
    // Winner, then loser. A second game between two teams replaces the first.
    let mut wins: Vec<(TeamId, TeamId)> = vec![];
    for g in games {
        let (Some(sides), Some(winner)) = (t.sides(g), t.results.get(&g.id).and_then(GameResult::winner)) else { continue };
        let (won, lost) = (sides[winner], sides[1 - winner]);
        if free(won) && free(lost) {
            wins.retain(|w| *w != (won, lost) && *w != (lost, won));
            wins.push((won, lost));
        }
    }
    if wins.is_empty() {
        return;
    }
    // Until the end, a row's rank only says which rows it is level with.
    let mut apart = wins.clone();
    let mut from = 0;
    while from < rows.len() {
        let same = rows[from..].iter().take_while(|r| r.rank == rows[from].rank).count();
        let level = &mut rows[from..from + same];
        let among = |w: &(TeamId, TeamId)| [w.0, w.1].iter().all(|id| level.iter().any(|r| r.team == *id));
        let (within, rest): (Vec<_>, Vec<_>) = apart.into_iter().partition(among);
        apart = rest;
        order_level(level, &within);
        from += same;
    }
    // Teams the standings had already separated: the winner goes straight above the team it beat.
    for (won, lost) in apart {
        let at = |id| rows.iter().position(|r| r.team == id);
        let (Some(a), Some(b)) = (at(won), at(lost)) else { continue };
        if a > b {
            rows[b..=a].rotate_right(1);
        }
        for r in rows.iter_mut().filter(|r| r.team == won || r.team == lost) {
            r.because = Some("Tiebreaker".into());
        }
    }
    let keys: Vec<usize> = rows.iter().map(|r| r.rank).collect();
    for i in 0..rows.len() {
        rows[i].rank = if i > 0 && keys[i] == keys[i - 1] { rows[i - 1].rank } else { marker + i };
    }
    for i in 0..rows.len() {
        rows[i].level &= rows.iter().filter(|r| r.rank == rows[i].rank).count() > 1;
    }
}

/// Order level teams by the tiebreakers among them, each as `(winner, loser)`. They stop being level only
/// once every one of them has played one, so that no team is placed without playing.
fn order_level(rows: &mut [Row], wins: &[(TeamId, TeamId)]) {
    // The longest run of teams that beat one another down to this one.
    let mut under: HashMap<TeamId, usize> = rows.iter().map(|r| (r.team, 0)).collect();
    for _ in 0..rows.len() {
        for (won, lost) in wins {
            let below = under[won] + 1;
            under.entry(*lost).and_modify(|n| *n = (*n).max(below));
        }
    }
    // Teams that beat each other in a circle are still level.
    if wins.iter().any(|(won, lost)| under[lost] <= under[won]) {
        return;
    }
    rows.sort_by_key(|r| under[&r.team]);
    if rows.iter().any(|r| !wins.iter().any(|w| r.team == w.0 || r.team == w.1)) {
        return;
    }
    let first = rows[0].rank;
    for i in 0..rows.len() {
        rows[i].rank = first + rows.iter().take_while(|r| under[&r.team] < under[&rows[i].team]).count();
        rows[i].because = Some("Tiebreaker".into());
    }
}

/// Order teams with the same record: the director's decision, then head to head, then points per game.
/// Rows that stay level leave with the same non-zero `rank` marker.
fn separate(mut rows: Vec<Row>, games: &[Met], decided: &[&TieDecision], out: &mut Vec<Row>) {
    let marker = 1_000 + out.len();
    if rows.len() == 1 {
        rows[0].rank = marker;
        out.append(&mut rows);
        return;
    }
    let Err(mut rows) = by_decision(rows, decided, marker, out) else { return };
    let ids: Vec<TeamId> = rows.iter().map(|r| r.team).collect();
    let among: Vec<&Met> = games.iter().filter(|g| g.sides.iter().all(|s| ids.contains(s))).collect();
    let met = |a, b| among.iter().any(|g| g.sides.contains(&a) && g.sides.contains(&b));
    let everyone_met = ids.iter().enumerate().all(|(i, a)| ids[i + 1..].iter().all(|b| met(*a, *b)));
    if everyone_met {
        let score = |r: &Row| {
            among.iter().fold(0.0, |sum, g| match g.sides.iter().position(|s| *s == r.team) {
                Some(me) => sum + g.result.winner().map_or(0.5, |w| if w == me { 1.0 } else { 0.0 }),
                None => sum,
            }) / among.iter().filter(|g| g.sides.contains(&r.team)).count() as f64
        };
        rows.sort_by(|a, b| score(b).total_cmp(&score(a)));
        let parts = split(rows, |a, b| score(a) == score(b));
        if parts.len() > 1 {
            for mut part in parts {
                part.iter_mut().for_each(|r| r.because = Some("Head to head".into()));
                separate(part, games, decided, out);
            }
            return;
        }
        rows = parts.into_iter().flatten().collect();
    }
    let ppg = |r: &Row| r.points_per_game();
    if rows.iter().all(|r| ppg(r).is_some()) {
        rows.sort_by(|a, b| ppg(b).partial_cmp(&ppg(a)).unwrap_or(Ordering::Equal));
        for part in split(rows, |a, b| ppg(a) == ppg(b)) {
            let marker = 1_000 + out.len();
            // The numbers may leave two of five teams level, and the director decided about just those two.
            let part = if part.len() > 1 {
                match by_decision(part, decided, marker, out) {
                    Ok(()) => continue,
                    Err(part) => part,
                }
            } else {
                part
            };
            let level = part.len() > 1;
            for mut row in part {
                row.rank = marker;
                row.because = Some("Points per game".into());
                row.level = level;
                out.push(row);
            }
        }
        return;
    }
    let played = rows.iter().any(|r| r.played() > 0);
    for mut row in rows {
        row.rank = marker;
        row.level = played;
        out.push(row);
    }
}

/// Use the director's order if they gave one for exactly these teams.
fn by_decision(mut rows: Vec<Row>, decided: &[&TieDecision], marker: usize, out: &mut Vec<Row>) -> Result<(), Vec<Row>> {
    let covers = |d: &&&TieDecision| d.order.len() == rows.len() && rows.iter().all(|r| d.order.contains(&r.team));
    let Some(d) = decided.iter().find(covers) else { return Err(rows) };
    rows.sort_by_key(|r| d.order.iter().position(|id| *id == r.team));
    for (i, mut row) in rows.into_iter().enumerate() {
        row.rank = marker + i;
        row.because = Some("Director's decision".into());
        out.push(row);
    }
    Ok(())
}
