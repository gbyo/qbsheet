//! Everything the stat reports print, already worked out.
//!
//! A rate is worked out from the games that have what it needs, top and bottom alike, so a paper score
//! never drags one down. `ReportView::typed` says how many games that leaves out.

use std::collections::{BTreeMap, HashMap};

use serde::{Deserialize, Serialize};

use super::{awards::awards, team_name, AwardReport};
use crate::boxes::{read, GameBox, TeamBox};
use crate::desk::Job;
use crate::model::*;
use crate::standings::table;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct ReportView {
    pub name: String,
    pub details: Details,
    pub rules: Rules,
    /// Every tossup value in use, highest first. The answer columns of every table.
    pub values: Vec<i32>,
    /// The parts of a game that are not tossups, by name. A column in every table.
    pub parts: Vec<String>,
    /// How teams with the same record are separated.
    pub tie_order: Vec<TieStep>,
    /// The same figures for one part of the day, such as the prelims. Empty when the day has only one.
    pub sections: Vec<ReportSection>,
    /// Latest stage first.
    pub stages: Vec<ReportStage>,
    /// In finishing order.
    pub teams: Vec<TeamReport>,
    /// Teams the director traded in that order, and why.
    pub swaps: Vec<PlaceSwap>,
    /// Best scoring rate first.
    pub players: Vec<PlayerReport>,
    pub games: Vec<GameReport>,
    pub rounds: Vec<RoundReport>,
    /// The same figures over the whole tournament.
    pub overall: Option<RoundReport>,
    pub packets: Vec<PacketReport>,
    pub bests: Vec<BestList>,
    pub awards: AwardReport,
    /// Finished games with a score but no box score.
    pub typed: u32,
    pub finished: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct ReportSection {
    /// "Prelims"
    pub name: String,
    /// The stages it covers, by name. A final belongs with the playoffs before it.
    pub stages: Vec<String>,
    /// The part that ends the day is in finishing order. An earlier one has the best record first, then most
    /// points per game.
    pub teams: Vec<TeamReport>,
    pub players: Vec<PlayerReport>,
    /// From the games of this part only, whichever round each packet was meant for.
    pub packets: Vec<PacketReport>,
    pub overall: Option<RoundReport>,
    pub bests: Vec<BestList>,
    pub typed: u32,
}

/// One team's totals over some set of games.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct TeamLine {
    pub team: TeamId,
    pub name: String,
    pub tags: Vec<Tag>,
    pub wins: u32,
    pub losses: u32,
    pub ties: u32,
    /// Between 0 and 1.
    pub win_rate: Option<f64>,
    pub points_for: i32,
    pub points_against: i32,
    pub points_per_game: Option<f64>,
    pub against_per_game: Option<f64>,
    /// Points for each full game's worth of tossups, leaving out overtime.
    pub per_regulation: Option<f64>,
    /// In the order of `ReportView::values`.
    pub counts: Vec<u32>,
    pub heard: u32,
    pub bonuses_heard: u32,
    pub bonus_points: i32,
    pub per_bonus: Option<f64>,
    /// Share of the opponents' missed bonus parts that this team picked up, between 0 and 1.
    pub bounceback_rate: Option<f64>,
    pub lightning_per_game: Option<f64>,
    /// Points a game in each of `ReportView::parts`.
    pub parts: Vec<Option<f64>>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct ReportStage {
    pub stage: StageId,
    pub name: String,
    pub carries_over: bool,
    pub groups: Vec<ReportGroup>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct ReportGroup {
    pub name: String,
    pub rows: Vec<StandingRow>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct StandingRow {
    pub rank: usize,
    pub shared: bool,
    pub line: TeamLine,
    pub because: Option<String>,
    /// The bracket this team went on to.
    pub to: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct TeamReport {
    pub rank: usize,
    pub shared: bool,
    pub line: TeamLine,
    pub school: String,
    pub dropped: bool,
    /// The combined winning rate of everyone this team played, leaving out the games against this team.
    pub opponents_win_rate: Option<f64>,
    /// How this team did in each stage, such as "Prelims: 1st in Pool A".
    pub path: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct PlayerReport {
    pub rank: usize,
    pub shared: bool,
    pub name: String,
    pub team: TeamId,
    pub team_name: String,
    pub grade: String,
    pub tags: Vec<Tag>,
    /// Half a game counts as half.
    pub games: f64,
    pub heard: u32,
    pub counts: Vec<u32>,
    pub points: i32,
    pub points_per_game: Option<f64>,
    pub per_regulation: Option<f64>,
    /// This player's share of the team's tossup points, between 0 and 1.
    pub share: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct GameReport {
    pub id: GameId,
    pub round: u32,
    pub tiebreaker: bool,
    pub stage: String,
    pub group: String,
    pub room: String,
    pub packet: String,
    pub sides: [SideReport; 2],
    /// 0 or 1, or `None` for a tie.
    pub winner: Option<usize>,
    pub forfeit: bool,
    pub tossups: Option<u32>,
    pub overtime: bool,
    pub notes: String,
    pub moderator: String,
    pub scorekeeper: String,
    /// Whether the room sent a box score.
    pub detailed: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct SideReport {
    pub team: TeamId,
    pub name: String,
    pub points: i32,
    pub counts: Vec<u32>,
    pub bonuses_heard: u32,
    pub bonus_points: i32,
    pub per_bonus: Option<f64>,
    pub bounceback_points: i32,
    pub bouncebacks_heard: u32,
    pub lightning: i32,
    /// Points in each of `ReportView::parts`.
    pub parts: Vec<i32>,
    pub players: Vec<PlayerGame>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct PlayerGame {
    pub name: String,
    pub heard: u32,
    pub counts: Vec<u32>,
    pub points: i32,
}

/// How a round's questions played, over every room.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct RoundReport {
    pub round: u32,
    pub stage: String,
    pub packet: String,
    pub games: u32,
    pub points_per_team: Option<f64>,
    /// Shares of tossups read, between 0 and 1.
    pub power_rate: Option<f64>,
    pub conversion: Option<f64>,
    pub negs_per_regulation: Option<f64>,
    pub per_bonus: Option<f64>,
    pub bonus_rate: Option<f64>,
    pub bounceback_rate: Option<f64>,
    pub lightning_per_team: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct PacketReport {
    pub round: u32,
    pub name: String,
    pub questions: Vec<QuestionReport>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct QuestionReport {
    pub number: u32,
    /// Rooms that heard this tossup.
    pub rooms: u32,
    /// Buzzes of each value, in the order of `ReportView::values`.
    pub counts: Vec<u32>,
    /// Rooms where nobody answered correctly.
    pub dead: u32,
    pub bonuses: u32,
    pub per_bonus: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct BestList {
    pub title: String,
    /// It has players' names in it, which not everyone may see.
    pub names_players: bool,
    pub rows: Vec<BestRow>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct BestRow {
    pub value: String,
    pub who: String,
    pub detail: String,
    pub game: GameId,
}

/// A finished game with everything worked out once.
struct Done<'a> {
    game: &'a Game,
    result: &'a GameResult,
    sides: [TeamId; 2],
    sheet: Option<GameBox>,
}

impl Done<'_> {
    fn side(&self, team: TeamId) -> Option<usize> {
        self.sides.iter().position(|s| *s == team)
    }
    fn regulation(&self) -> Option<u32> {
        let sheet = self.sheet.as_ref()?;
        Some(sheet.tossups?.saturating_sub(sheet.overtime_tossups)).filter(|n| *n > 0)
    }
}

fn over(top: f64, bottom: f64) -> Option<f64> {
    (bottom > 0.0).then(|| top / bottom)
}

/// Bonus parts one team missed, which the other could answer. Nothing says how many there were when parts
/// are worth different amounts.
fn missed(rules: &Rules, side: &TeamBox) -> u32 {
    if rules.bonus_total.is_some() {
        return 0;
    }
    let worth = side.bonuses_heard as i32 * rules.bonus_parts as i32;
    (worth - side.bonus_points / rules.bonus_part.max(1)).max(0) as u32
}

/// Every report about one division, or about the whole tournament when it has none.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct DivisionReport {
    pub division: Option<DivisionName>,
    pub view: ReportView,
}

pub fn division_reports(t: &Tournament) -> Vec<DivisionReport> {
    let one = |d: Option<DivisionId>| DivisionReport {
        division: d.and_then(|d| t.division(d)).map(DivisionName::from),
        view: reports(&t.named_field(d)),
    };
    t.fields().into_iter().map(one).collect()
}

pub fn reports(t: &Tournament) -> ReportView {
    let done: Vec<Done> = t
        .games
        .iter()
        .filter_map(|game| {
            let result = t.results.get(&game.id)?;
            Some(Done { game, result, sides: t.sides(game)?, sheet: read(result) })
        })
        .collect();
    let mut values = t.rules.values();
    for side in done.iter().filter_map(|d| d.sheet.as_ref()).flat_map(|s| &s.teams) {
        values.extend(side.players.iter().flat_map(|p| p.counts.keys()));
    }
    values.sort_unstable_by(|a, b| b.cmp(a));
    values.dedup();

    // Tiebreakers are listed with the games, and count toward nothing else.
    let counted: Vec<&Done> = done.iter().filter(|d| !d.game.tiebreaker).collect();
    let stages = stages(t, &counted, &values);
    let teams = teams(t, &counted, &values);
    let rounds: Vec<RoundReport> = (1..=t.last_round())
        .filter_map(|r| {
            let games: Vec<&Done> = counted.iter().copied().filter(|d| d.game.round == r).collect();
            let stage = t.stage(games.first()?.game.stage).map_or(String::new(), |s| s.name.clone());
            Some(round(t, &games, r, stage))
        })
        .collect();
    let players = players(t, &counted, &values);
    let sections = sections(t, &counted, &values);
    let parts_of_day = parts_of_day(t);
    let first = parts_of_day.first().filter(|_| parts_of_day.len() > 1).map(|(name, _)| name.clone());
    ReportView {
        awards: awards(t, first, &teams, &players, &sections),
        parts: parts(t),
        tie_order: t.tie_order.clone(),
        sections,
        name: t.name.clone(),
        details: t.details.clone(),
        rules: t.rules.clone(),
        overall: (rounds.len() > 1).then(|| round(t, &counted, 0, String::new())),
        stages,
        players,
        games: done.iter().map(|d| game(t, d, &values)).collect(),
        packets: packets(t, &counted, &values),
        bests: bests(t, &counted),
        typed: typed(&counted),
        finished: places_settled(t),
        teams,
        swaps: t.swaps.clone(),
        rounds,
        values,
    }
}

fn typed(games: &[&Done]) -> u32 {
    games.iter().filter(|d| d.result.outcome == Outcome::Played && d.sheet.is_none()).count() as u32
}

/// The names of the parts that are not tossups, once each.
fn parts(t: &Tournament) -> Vec<String> {
    t.rules.figures().into_iter().map(|(name, _)| name).collect()
}

/// What a team scored in each of those. Two rounds of the same kind count together.
fn part_points(t: &Tournament, side: &TeamBox) -> Vec<i32> {
    parts(t).iter().map(|n| side.parts.iter().filter(|(x, _)| x.eq_ignore_ascii_case(n)).map(|(_, p)| p).sum()).collect()
}

/// The stages, in the parts that people think of a day as having: a final belongs with what came before it.
fn parts_of_day(t: &Tournament) -> Vec<(String, Vec<&Stage>)> {
    let mut covers: Vec<(String, Vec<&Stage>)> = vec![];
    for s in &t.stages {
        // One last game is too little for a report of its own.
        let small = s.groups.iter().all(|g| g.slots.len() <= 2);
        match covers.last_mut() {
            Some((_, stages)) if small => stages.push(s),
            _ => covers.push((s.name.clone(), vec![s])),
        }
    }
    covers
}

fn sections(t: &Tournament, counted: &[&Done], values: &[i32]) -> Vec<ReportSection> {
    let mut out = vec![];
    for (name, stages) in &parts_of_day(t) {
        let games: Vec<&Done> = counted.iter().copied().filter(|d| stages.iter().any(|s| s.id == d.game.stage)).collect();
        if games.is_empty() {
            continue;
        }
        let playing = |id: &TeamId| games.iter().any(|d| d.side(*id).is_some());
        let mut all: Vec<TeamReport> = teams(t, &games, values).into_iter().filter(|x| playing(&x.line.team)).collect();
        // `teams` lists them in finishing order, which the part that ends the day decides.
        let ends = stages.iter().any(|s| t.stages.last().is_some_and(|x| x.id == s.id));
        let measure = |x: &TeamReport| match ends {
            true => (-(x.rank as f64), 0.0),
            false => (x.line.win_rate.unwrap_or(0.0), x.line.points_per_game.unwrap_or(0.0)),
        };
        all.sort_by(|a, b| {
            let (a, b) = (measure(a), measure(b));
            b.0.total_cmp(&a.0).then(b.1.total_cmp(&a.1))
        });
        let order: Vec<(f64, f64)> = all.iter().map(measure).collect();
        for (x, m) in all.iter_mut().zip(&order) {
            x.rank = order.iter().position(|o| o == m).unwrap_or(0) + 1;
            x.shared = order.iter().filter(|o| *o == m).count() > 1;
            x.path.clear();
        }
        out.push(ReportSection {
            name: name.clone(),
            stages: stages.iter().map(|s| s.name.clone()).collect(),
            teams: all,
            players: players(t, &games, values),
            packets: packets(t, &games, values),
            overall: Some(round(t, &games, 0, name.clone())),
            bests: bests(t, &games),
            typed: typed(&games),
        });
    }
    if out.len() < 2 { vec![] } else { out }
}

fn line<'a>(t: &Tournament, team: TeamId, games: impl Iterator<Item = &'a Done<'a>>, values: &[i32]) -> TeamLine {
    let mut l = TeamLine {
        team,
        name: team_name(t, team),
        tags: t.team(team).map_or(vec![], |x| x.tags.clone()),
        counts: vec![0; values.len()],
        ..TeamLine::default()
    };
    let (mut scored, mut regulation, mut regulation_points) = (0, 0, 0);
    let mut extra = vec![0; parts(t).len()];
    let (mut sheets, mut lightning, mut parts_heard, mut parts_won) = (0, 0, 0, 0);
    for d in games {
        let Some(me) = d.side(team) else { continue };
        match d.result.winner() {
            Some(w) if w == me => l.wins += 1,
            Some(_) => l.losses += 1,
            None => l.ties += 1,
        }
        if d.result.outcome != Outcome::Played {
            continue;
        }
        scored += 1;
        l.points_for += d.result.points[me];
        l.points_against += d.result.points[1 - me];
        l.heard += d.sheet.as_ref().and_then(|s| s.tossups).or(d.result.tossups).unwrap_or(0);
        let Some(sheet) = &d.sheet else { continue };
        let mine = &sheet.teams[me];
        if let Some(n) = d.regulation() {
            regulation += n;
            regulation_points += d.result.points[me] - mine.overtime;
        }
        sheets += 1;
        lightning += mine.lightning;
        extra.iter_mut().zip(part_points(t, mine)).for_each(|(n, p)| *n += p);
        l.bonuses_heard += mine.bonuses_heard;
        l.bonus_points += mine.bonus_points;
        parts_heard += missed(&t.rules, &sheet.teams[1 - me]);
        parts_won += mine.bounceback_points / t.rules.bonus_part.max(1);
        for (n, c) in l.counts.iter_mut().zip(count(&mine.players, values)) {
            *n += c;
        }
    }
    let played = l.wins + l.losses + l.ties;
    l.win_rate = over(l.wins as f64 + l.ties as f64 / 2.0, played as f64);
    l.points_per_game = over(l.points_for as f64, scored as f64);
    l.against_per_game = over(l.points_against as f64, scored as f64);
    l.per_regulation = over(regulation_points as f64 * t.rules.tossups as f64, regulation as f64);
    l.per_bonus = over(l.bonus_points as f64, l.bonuses_heard as f64);
    l.bounceback_rate = over(parts_won as f64, parts_heard as f64).filter(|_| t.rules.bouncebacks);
    l.parts = extra.iter().map(|n| over(*n as f64, sheets as f64)).collect();
    l.lightning_per_game = over(lightning as f64, sheets as f64).filter(|_| t.rules.lightning);
    l
}

fn count(players: &[crate::boxes::PlayerBox], values: &[i32]) -> Vec<u32> {
    values.iter().map(|v| players.iter().filter_map(|p| p.counts.get(v)).sum()).collect()
}

fn stages(t: &Tournament, done: &[&Done], values: &[i32]) -> Vec<ReportStage> {
    let mut out = vec![];
    for (i, s) in t.stages.iter().enumerate().rev() {
        let groups: Vec<ReportGroup> = (0..s.groups.len())
            .filter_map(|g| {
                let rows = table(t, s.id, g)?;
                let members: Vec<TeamId> = rows.iter().map(|r| r.team).collect();
                let counted = |d: &&&Done| crate::standings::counts_in(s, g, d.game, &d.sides, &members);
                let next = |team: TeamId| {
                    let later = t.stages.get(i + 1)?;
                    let to = later.groups.iter().find(|x| x.has(team))?;
                    Some(to.name.clone())
                };
                Some(ReportGroup {
                    name: s.groups[g].name.clone(),
                    rows: rows
                        .iter()
                        .map(|r| StandingRow {
                            rank: r.rank,
                            shared: rows.iter().filter(|x| x.rank == r.rank).count() > 1,
                            line: line(t, r.team, done.iter().filter(counted).copied(), values),
                            because: r.because.clone().filter(|_| r.played() > 0),
                            to: next(r.team),
                        })
                        .collect(),
                })
            })
            .collect();
        if !groups.is_empty() {
            out.push(ReportStage { stage: s.id, name: s.name.clone(), carries_over: s.ledger == Ledger::CarryOver, groups });
        }
    }
    out
}

/// Every game is over, and nothing is waiting that could still change a place.
fn places_settled(t: &Tournament) -> bool {
    !t.games.is_empty() && t.games.iter().all(|g| t.is_settled(g)) && t.held.is_empty() && t.protests.is_empty()
}

/// Each team's final place, for a file. Nothing until the places are settled.
pub(super) fn final_places(t: &Tournament) -> BTreeMap<TeamId, usize> {
    if places_settled(t) { finishing_order(t).into_iter().map(|(place, id)| (id, place)).collect() } else { BTreeMap::new() }
}

/// Every team's finishing place: the final, then the last stage tier by tier, place by place.
pub(crate) fn finishing_order(t: &Tournament) -> Vec<(usize, TeamId)> {
    let mut placed: Vec<(usize, TeamId)> = vec![];
    for s in t.stages.iter().rev() {
        let tables: Vec<_> = (0..s.groups.len()).filter_map(|g| Some((s.groups[g].tier, table(t, s.id, g)?))).collect();
        let tiers = tables.iter().map(|(tier, _)| *tier).max().map_or(0, |m| m + 1);
        for tier in 0..tiers {
            let here: Vec<_> = tables.iter().filter(|(x, _)| *x == tier).map(|(_, rows)| rows).collect();
            // Parallel brackets have no games between them, so equal places share a rank.
            for rank in 1..=here.iter().map(|r| r.len()).max().unwrap_or(0) {
                let new: Vec<TeamId> = here
                    .iter()
                    .flat_map(|rows| rows.iter().filter(|r| r.rank == rank).map(|r| r.team))
                    .filter(|id| !placed.iter().any(|(_, p)| p == id))
                    .collect();
                let place = placed.len() + 1;
                placed.extend(new.into_iter().map(|id| (place, id)));
            }
        }
    }
    let rest: Vec<TeamId> = t.teams.iter().map(|x| x.id).filter(|id| !placed.iter().any(|(_, p)| p == id)).collect();
    let place = placed.len() + 1;
    placed.extend(rest.into_iter().map(|id| (place, id)));
    for swap in &t.swaps {
        let at = |id: TeamId| placed.iter().position(|(_, p)| *p == id);
        if let (Some(a), Some(b)) = (at(swap.teams[0]), at(swap.teams[1])) {
            (placed[a].1, placed[b].1) = (placed[b].1, placed[a].1);
        }
    }
    placed
}

fn teams(t: &Tournament, done: &[&Done], values: &[i32]) -> Vec<TeamReport> {
    let order = finishing_order(t);
    order
        .iter()
        .map(|(rank, id)| {
            let (mut won, mut played) = (0.0, 0.0);
            for d in done {
                let Some(me) = d.side(*id) else { continue };
                let them = d.sides[1 - me];
                for other in done.iter().filter(|o| o.side(*id).is_none()) {
                    if let Some(at) = other.side(them) {
                        played += 1.0;
                        won += other.result.winner().map_or(0.5, |w| if w == at { 1.0 } else { 0.0 });
                    }
                }
            }
            let path = t.stages.iter().filter_map(|s| {
                let g = s.groups.iter().position(|g| g.has(*id))?;
                let row = table(t, s.id, g)?.into_iter().find(|r| r.team == *id).filter(|r| r.played() > 0)?;
                let place = super::ordinal(row.rank);
                let group = if s.groups.len() > 1 { format!(" in {}", s.groups[g].name) } else { String::new() };
                Some(format!("{}: {place}{group}", s.name))
            });
            TeamReport {
                rank: *rank,
                shared: order.iter().filter(|(r, _)| r == rank).count() > 1,
                line: line(t, *id, done.iter().copied(), values),
                school: t.team(*id).map_or(String::new(), |x| x.school.clone()),
                dropped: t.team(*id).is_some_and(|x| x.dropped),
                opponents_win_rate: over(won, played),
                path: path.collect(),
            }
        })
        .collect()
}

fn players(t: &Tournament, done: &[&Done], values: &[i32]) -> Vec<PlayerReport> {
    #[derive(Default)]
    struct Sum {
        name: String,
        games: f64,
        heard: u32,
        counts: Vec<u32>,
        points: i32,
    }
    let mut sums: BTreeMap<(TeamId, String), Sum> = BTreeMap::new();
    let mut team_points: HashMap<TeamId, i32> = HashMap::new();
    for d in done {
        let Some(sheet) = &d.sheet else { continue };
        for (side, team) in d.sides.iter().zip(&sheet.teams) {
            for p in &team.players {
                let s = sums.entry((*side, p.name.to_lowercase())).or_default();
                s.name.clone_from(&p.name);
                s.counts.resize(values.len(), 0);
                s.heard += p.heard;
                s.games += sheet.tossups.map_or(1.0, |n| (p.heard as f64 / n.max(1) as f64).min(1.0));
                s.points += p.points();
                *team_points.entry(*side).or_default() += p.points();
                for (n, v) in s.counts.iter_mut().zip(values) {
                    *n += p.counts.get(v).copied().unwrap_or(0);
                }
            }
        }
    }
    let mut rows: Vec<PlayerReport> = sums
        .into_iter()
        .map(|((team, key), s)| {
            let listed = t.team(team).and_then(|x| x.players.iter().find(|p| p.name.to_lowercase() == key));
            PlayerReport {
                rank: 0,
                shared: false,
                team,
                team_name: team_name(t, team),
                grade: listed.map_or(String::new(), |p| p.grade.clone()),
                tags: listed.map_or(vec![], |p| p.tags.clone()),
                points_per_game: over(s.points as f64, s.games),
                per_regulation: over(s.points as f64 * t.rules.tossups as f64, s.heard as f64),
                share: over(s.points as f64, team_points.get(&team).copied().unwrap_or(0) as f64),
                name: s.name,
                games: s.games,
                heard: s.heard,
                counts: s.counts,
                points: s.points,
            }
        })
        .collect();
    let rate = |p: &PlayerReport| p.per_regulation.unwrap_or(f64::MIN);
    rows.sort_by(|a, b| rate(b).total_cmp(&rate(a)).then_with(|| b.counts.cmp(&a.counts)).then_with(|| a.name.cmp(&b.name)));
    for i in 0..rows.len() {
        let same = |a: usize, b: usize| rows.get(a).zip(rows.get(b)).is_some_and(|(a, b)| rate(a) == rate(b));
        let above = i > 0 && same(i - 1, i);
        let (shared, rank) = (above || same(i, i + 1), if above { rows[i - 1].rank } else { i + 1 });
        (rows[i].rank, rows[i].shared) = (rank, shared);
    }
    rows
}

fn game(t: &Tournament, d: &Done, values: &[i32]) -> GameReport {
    let stage = t.stage(d.game.stage);
    let empty = TeamBox::default();
    let said = |key: &str| {
        d.result.qbj.as_ref().and_then(|q| q.get(key)?.as_str()).unwrap_or_default().to_string()
    };
    let side = |i: usize| {
        let (mine, theirs) = d.sheet.as_ref().map_or((&empty, &empty), |s| (&s.teams[i], &s.teams[1 - i]));
        SideReport {
            team: d.sides[i],
            name: team_name(t, d.sides[i]),
            points: d.result.points[i],
            counts: count(&mine.players, values),
            bonuses_heard: mine.bonuses_heard,
            bonus_points: mine.bonus_points,
            per_bonus: over(mine.bonus_points as f64, mine.bonuses_heard as f64),
            bounceback_points: mine.bounceback_points,
            bouncebacks_heard: if t.rules.bouncebacks { missed(&t.rules, theirs) } else { 0 },
            lightning: mine.lightning,
            parts: part_points(t, mine),
            players: mine
                .players
                .iter()
                .map(|p| PlayerGame {
                    name: p.name.clone(),
                    heard: p.heard,
                    counts: values.iter().map(|v| p.counts.get(v).copied().unwrap_or(0)).collect(),
                    points: p.points(),
                })
                .collect(),
        }
    };
    GameReport {
        id: d.game.id,
        round: d.game.round,
        tiebreaker: d.game.tiebreaker,
        stage: stage.map_or(String::new(), |s| s.name.clone()),
        group: stage.filter(|s| s.groups.len() > 1).map_or(String::new(), |s| s.groups[d.game.group].name.clone()),
        room: d.game.room.and_then(|r| t.room(r)).map_or(String::new(), |r| r.name.clone()),
        packet: match t.read.get(&d.game.id).and_then(|r| r.packet.clone()) {
            Some(own) => own,
            None => t.packet(d.game.round).filter(|_| !d.game.tiebreaker).unwrap_or_default().into(),
        },
        sides: [side(0), side(1)],
        winner: d.result.winner(),
        forfeit: d.result.outcome != Outcome::Played,
        tossups: d.sheet.as_ref().and_then(|s| s.tossups).or(d.result.tossups),
        overtime: d.sheet.as_ref().is_some_and(|s| s.overtime_tossups > 0),
        notes: said("notes"),
        moderator: super::official(t, d.game, d.result, Job::Moderator).unwrap_or_default(),
        scorekeeper: super::official(t, d.game, d.result, Job::Scorekeeper).unwrap_or_default(),
        detailed: d.sheet.is_some(),
    }
}

fn round(t: &Tournament, games: &[&Done], round: u32, stage: String) -> RoundReport {
    let r = &t.rules;
    let (mut read, mut regulation, mut points, mut powers, mut right, mut negs) = (0, 0, 0, 0, 0, 0);
    let (mut heard, mut won, mut parts_heard, mut parts_won, mut lightning, mut sheets) = (0, 0, 0, 0, 0, 0);
    for d in games {
        let (Some(sheet), Some(n)) = (&d.sheet, d.regulation()) else { continue };
        sheets += 1;
        regulation += n;
        read += sheet.tossups.unwrap_or(n);
        for (i, side) in sheet.teams.iter().enumerate() {
            points += d.result.points[i] - side.overtime;
            for (value, count) in side.players.iter().flat_map(|p| &p.counts) {
                match *value {
                    v if v > r.tossup => (powers, right) = (powers + count, right + count),
                    v if v > 0 => right += count,
                    v if v < 0 => negs += count,
                    _ => {}
                }
            }
            heard += side.bonuses_heard;
            won += side.bonus_points;
            parts_heard += missed(r, &sheet.teams[1 - i]);
            parts_won += side.bounceback_points / r.bonus_part.max(1);
            lightning += side.lightning;
        }
    }
    let whole = r.tossups as f64;
    RoundReport {
        round,
        stage,
        packet: t.packet(round).unwrap_or_default().into(),
        games: games.len() as u32,
        points_per_team: over(points as f64 / 2.0 * whole, regulation as f64),
        power_rate: over(powers as f64, read as f64).filter(|_| r.power.is_some()),
        conversion: over(right as f64, read as f64),
        negs_per_regulation: over(negs as f64 / 2.0 * whole, read as f64).filter(|_| r.neg.is_some()),
        per_bonus: over(won as f64, heard as f64),
        bonus_rate: over(won as f64, heard as f64 * r.bonus_most() as f64),
        bounceback_rate: over(parts_won as f64, parts_heard as f64).filter(|_| r.bouncebacks),
        lightning_per_team: over(lightning as f64 / 2.0, sheets as f64).filter(|_| r.lightning),
    }
}

/// How each question played in every room that sent a question-by-question record.
fn packets(t: &Tournament, done: &[&Done], values: &[i32]) -> Vec<PacketReport> {
    let mut rounds: BTreeMap<(u32, String), BTreeMap<u32, (QuestionReport, i32)>> = BTreeMap::new();
    for d in done {
        // A room that read another round's packet counts with that round.
        let name = t.packet_for(d.game).unwrap_or_default().to_string();
        let home = (1..=t.last_round()).find(|r| !name.is_empty() && t.packet_name(*r) == name);
        let key = (home.unwrap_or(d.game.round), name);
        for q in d.sheet.iter().flat_map(|s| &s.questions).filter(|q| q.number > 0) {
            let (row, bonus) = rounds.entry(key.clone()).or_default().entry(q.number).or_insert_with(|| {
                let counts = vec![0; values.len()];
                (QuestionReport { number: q.number, rooms: 0, counts, dead: 0, bonuses: 0, per_bonus: None }, 0)
            });
            row.rooms += 1;
            row.dead += !q.buzzes.iter().any(|b| *b > 0) as u32;
            for (n, v) in row.counts.iter_mut().zip(values) {
                *n += q.buzzes.iter().filter(|b| *b == v).count() as u32;
            }
            if let Some(b) = q.bonus {
                row.bonuses += 1;
                *bonus += b;
            }
        }
    }
    rounds
        .into_iter()
        .map(|((round, name), questions)| PacketReport {
            round,
            name,
            questions: questions
                .into_values()
                .map(|(q, bonus)| QuestionReport { per_bonus: over(bonus as f64, q.bonuses as f64), ..q })
                .collect(),
        })
        .collect()
}

/// The best single games, a handful of each.
fn bests(t: &Tournament, done: &[&Done]) -> Vec<BestList> {
    const EACH: usize = 5;
    const BY_A_PLAYER: &str = "Most points by a player";
    let score = |d: &Done| format!("{}–{}", d.result.points[0].max(d.result.points[1]), d.result.points[0].min(d.result.points[1]));
    let against = |d: &Done, i: usize| format!("against {}, round {}", team_name(t, d.sides[1 - i]), d.game.round);
    let mut out = vec![];
    let mut add = |title: &str, mut rows: Vec<(f64, BestRow)>| {
        let names_players = title == BY_A_PLAYER;
        rows.sort_by(|a, b| b.0.total_cmp(&a.0));
        rows.truncate(EACH);
        if !rows.is_empty() {
            out.push(BestList { title: title.into(), names_players, rows: rows.into_iter().map(|(_, r)| r).collect() });
        }
    };
    let played = || done.iter().copied().filter(|d| d.result.outcome == Outcome::Played);
    let sides = || played().flat_map(|d| [(d, 0), (d, 1)]);
    let row = |value: String, who: String, detail: String, d: &Done| BestRow { value, who, detail, game: d.game.id };
    add(
        BY_A_PLAYER,
        sides()
            .flat_map(|(d, i)| d.sheet.iter().flat_map(move |s| s.teams[i].players.iter().map(move |p| (d, i, p))))
            .filter(|(.., p)| p.points() > 0)
            .map(|(d, i, p)| {
                let who = format!("{}, {}", p.name, team_name(t, d.sides[i]));
                (p.points() as f64, row(p.points().to_string(), who, against(d, i), d))
            })
            .collect(),
    );
    add(
        "Most points by a team",
        sides()
            .map(|(d, i)| {
                let p = d.result.points[i];
                (p as f64, row(p.to_string(), team_name(t, d.sides[i]), against(d, i), d))
            })
            .collect(),
    );
    if t.rules.bonuses {
        add(
            "Best bonus conversion in a game",
            sides()
                .filter_map(|(d, i)| {
                    // Two or three bonuses say nothing about a team.
                    let side = d.sheet.as_ref().map(|s| &s.teams[i]).filter(|s| s.bonuses_heard >= 5)?;
                    let rate = side.bonus_points as f64 / side.bonuses_heard as f64;
                    let detail = format!("{} bonuses {}", side.bonuses_heard, against(d, i));
                    Some((rate, row(format!("{rate:.2}"), team_name(t, d.sides[i]), detail, d)))
                })
                .collect(),
        );
    }
    let margin = |d: &Done| (d.result.points[0] - d.result.points[1]).abs();
    let both = |d: &Done| {
        let w = d.result.winner().unwrap_or(0);
        format!("{} over {}", team_name(t, d.sides[w]), team_name(t, d.sides[1 - w]))
    };
    let detail = |d: &Done| format!("{}, round {}", score(d), d.game.round);
    add(
        "Closest games",
        played().filter(|d| margin(d) > 0).map(|d| (-margin(d) as f64, row(margin(d).to_string(), both(d), detail(d), d))).collect(),
    );
    add("Biggest wins", played().filter(|d| margin(d) > 0).map(|d| (margin(d) as f64, row(margin(d).to_string(), both(d), detail(d), d))).collect());
    out
}
