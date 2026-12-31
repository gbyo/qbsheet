//! The whole tournament as a YellowFruit file, for a director who wants to carry on or keep records there.
//!
//! YellowFruit keeps finished games and not a schedule, so games still to be played are left out. It wants at
//! least one player on every team.

use std::collections::BTreeMap;

use serde_json::{json, Map, Value};

use super::reports::finishing_order;
use crate::boxes::{self, TeamBox};
use crate::desk::Job;
use crate::model::*;

/// The version whose files this follows. An older YellowFruit asks to be updated first.
const VERSION: &str = "4.0.12";

fn point(id: String) -> Value {
    json!({ "$ref": id })
}
/// YellowFruit looks its seeds up by an id made from the team's name.
fn team_id(t: &Tournament, id: TeamId) -> String {
    format!("Team_{}", t.team(id).map_or("", |x| x.name.trim()))
}
fn player_id(team: TeamId, at: usize) -> String {
    format!("Player_{team}_{at}")
}
fn phase_id(id: StageId) -> String {
    format!("Phase_{id}")
}
fn answer_id(value: i32) -> String {
    format!("AnswerType_{value}")
}

pub fn yft(t: &Tournament) -> Value {
    // Rooms can score for someone the roster missed.
    let mut people: BTreeMap<TeamId, Vec<Player>> = t.teams.iter().map(|x| (x.id, x.players.clone())).collect();
    let mut values = t.rules.values();
    let sheets: BTreeMap<GameId, boxes::GameBox> =
        t.games.iter().filter_map(|g| Some((g.id, boxes::read(t.results.get(&g.id)?)?))).collect();
    for g in &t.games {
        let (Some(sheet), Some(sides)) = (sheets.get(&g.id), t.sides(g)) else { continue };
        for (side, id) in sheet.teams.iter().zip(sides) {
            let roster = people.entry(id).or_default();
            for p in &side.players {
                if !roster.iter().any(|x| x.name.eq_ignore_ascii_case(&p.name)) {
                    roster.push(Player::named(&p.name));
                }
                // A game scored before the rules changed can have answers the rules no longer list.
                values.extend(p.counts.iter().filter(|(v, n)| **n > 0 && **v != 0).map(|(v, _)| *v));
            }
        }
    }
    for roster in people.values_mut().filter(|r| r.is_empty()) {
        roster.push(Player::named("Unknown player"));
    }
    values.sort_by_key(|v| -v);
    values.dedup();

    let mut phases = vec![];
    let mut code = 0;
    for (n, s) in t.stages.iter().enumerate() {
        code += 1;
        let final_game = is_final(t, n);
        let games = |round: u32, tiebreaker: bool| -> Vec<Value> {
            let here = t.games.iter().filter(|g| g.stage == s.id && g.tiebreaker == tiebreaker && (tiebreaker || g.round == round));
            here.filter_map(|g| game(t, g, sheets.get(&g.id), &people, &values)).collect()
        };
        let rounds: Vec<Value> = (s.rounds.0..=s.rounds.1)
            .map(|r| {
                let mut round = json!({ "YfData": { "number": r }, "name": r.to_string(), "matches": games(r, false) });
                if let Some(packet) = t.packet(r) {
                    round["packets"] = json!([{ "name": packet }]);
                }
                round
            })
            .collect();
        let next = t.stages.get(n + 1).filter(|_| !is_final(t, n + 1));
        let mut wild: BTreeMap<u32, u32> = BTreeMap::new();
        for group in next.iter().flat_map(|x| &x.groups) {
            let from_here = group.slots.iter().filter(|x| matches!(x, Slot::Wild { stage, .. } if *stage == s.id)).count();
            if from_here > 0 {
                *wild.entry(group.tier + 1).or_default() += from_here as u32;
            }
        }
        phases.push(json!({
            "YfData": {
                "phaseType": if final_game { "Finals" } else if n == 0 { "Prelim" } else { "Playoff" },
                "code": code.to_string(),
                "forceNumericRounds": true,
                "wildCardAdvancementRules": wild.into_iter().map(|(tier, n)| json!({ "tier": tier, "numberOfTeams": n })).collect::<Vec<_>>(),
                "wildCardRankingMethod": "RankThenPPB",
            },
            "name": s.name,
            "id": phase_id(s.id),
            "rounds": rounds,
            "pools": if final_game { vec![] } else { pools(t, s, next) },
        }));
        // Tiebreakers have a phase of their own, half a round after the stage they settle.
        let extra = games(0, true);
        if !extra.is_empty() {
            let name = format!("{} Tiebreakers", s.name);
            phases.push(json!({
                "YfData": { "phaseType": "Tiebreaker", "code": format!("{code}T"), "wildCardAdvancementRules": [] },
                "name": name,
                "id": format!("{}_Tiebreakers", phase_id(s.id)),
                "rounds": [{ "YfData": { "number": f64::from(s.rounds.1) + 0.5, "nonNumericName": name }, "name": name, "matches": extra }],
                "pools": [],
            }));
        }
    }

    let done = !t.games.is_empty() && t.games.iter().all(|g| t.is_settled(g)) && t.held.is_empty();
    let places: BTreeMap<TeamId, usize> =
        if done { finishing_order(t).into_iter().map(|(place, id)| (id, place)).collect() } else { BTreeMap::new() };
    let has = |tag: Tag| t.teams.iter().any(|x| x.tags.contains(&tag) || x.players.iter().any(|p| p.tags.contains(&tag)));
    let mut out = json!({
        "YfData": {
            "YfVersion": VERSION,
            "seeds": t.teams.iter().map(|x| point(team_id(t, x.id))).collect::<Vec<_>>(),
            "trackPlayerYear": true,
            "trackSmallSchool": has(Tag::SmallSchool),
            "trackJV": has(Tag::JuniorVarsity),
            "trackUG": has(Tag::Undergraduate),
            "trackDiv2": has(Tag::DivisionTwo),
            "finalRankingsReady": done,
            "usingScheduleTemplate": false,
        },
        "type": "Tournament",
        "name": t.name,
        "registrations": registrations(t, &people, &places),
        "phases": phases,
        "rankings": [{ "name": "Overall", "id": "Ranking_Overall" }],
        "tournament_site": { "name": t.details.place },
        "scoring_rules": rules(&t.rules, &values),
    });
    if !t.details.date.is_empty() {
        // The middle of the day, so the date is the same in every American time zone.
        out["start_date"] = json!(format!("{}T17:00:00.000Z", t.details.date));
    }
    if !t.details.question_set.is_empty() {
        out["question_set"] = json!(t.details.question_set);
    }
    json!({ "version": "2.1.1", "objects": [out] })
}

/// One game for the title between two teams, after everything else.
fn is_final(t: &Tournament, n: usize) -> bool {
    n > 0 && n + 1 == t.stages.len() && t.stages[n].groups.len() == 1 && t.stages[n].groups[0].slots.len() == 2
}

fn registrations(t: &Tournament, people: &BTreeMap<TeamId, Vec<Player>>, places: &BTreeMap<TeamId, usize>) -> Vec<Value> {
    // YellowFruit makes a team's name from its school and one word after it, such as "A".
    let split = |x: &Team| -> (String, String) {
        let letter = x.name.strip_prefix(x.school.as_str()).map(str::trim);
        match letter {
            _ if x.school.is_empty() => (x.name.clone(), String::new()),
            Some(l) if !l.contains(' ') && l.chars().count() <= 20 => (x.school.clone(), l.to_string()),
            _ => (x.name.clone(), String::new()),
        }
    };
    let mut schools: Vec<(String, Vec<(&Team, String)>)> = vec![];
    for x in &t.teams {
        let (school, letter) = split(x);
        match schools.iter_mut().find(|(name, _)| *name == school) {
            Some((_, teams)) => teams.push((x, letter)),
            None => schools.push((school, vec![(x, letter)])),
        }
    }
    schools
        .into_iter()
        .map(|(school, teams)| {
            json!({
                "YfData": { "isSmallSchool": teams.iter().any(|(x, _)| x.tags.contains(&Tag::SmallSchool)) },
                "name": school,
                "teams": teams.into_iter().map(|(x, letter)| team(t, x, letter, &people[&x.id], places.get(&x.id))).collect::<Vec<_>>(),
            })
        })
        .collect()
}

fn team(t: &Tournament, x: &Team, letter: String, roster: &[Player], place: Option<&usize>) -> Value {
    let players = roster.iter().enumerate().map(|(i, p)| {
        let mut player = json!({
            "YfData": { "yearString": p.grade, "isUG": p.tags.contains(&Tag::Undergraduate), "isD2": p.tags.contains(&Tag::DivisionTwo) },
            "name": p.name,
            "id": player_id(x.id, i),
        });
        if let Some(year) = p.grade.parse::<u32>().ok().filter(|y| *y <= 18) {
            player["year"] = json!(year);
        }
        player
    });
    let mut rank = json!({ "ranking": { "$ref": "Ranking_Overall" } });
    if let Some(place) = place {
        rank["position"] = json!(place);
    }
    json!({
        "YfData": {
            "letter": letter,
            "isJV": x.tags.contains(&Tag::JuniorVarsity),
            "isUG": x.tags.contains(&Tag::Undergraduate),
            "isD2": x.tags.contains(&Tag::DivisionTwo),
        },
        "name": x.name,
        "id": team_id(t, x.id),
        "players": players.collect::<Vec<_>>(),
        "ranks": [rank],
    })
}

fn pools(t: &Tournament, s: &Stage, next: Option<&Stage>) -> Vec<Value> {
    let mut top = 0;
    let numbered = |g: &Group| g.members().iter().flatten().filter_map(|id| t.teams.iter().position(|x| x.id == *id)).map(|i| i + 1).collect::<Vec<_>>();
    s.groups
        .iter()
        .enumerate()
        .map(|(n, g)| {
            let mut on: BTreeMap<u32, Vec<usize>> = BTreeMap::new();
            for to in next.iter().flat_map(|x| &x.groups) {
                for slot in &to.slots {
                    if let Slot::Place { stage, group, place } = slot {
                        if *stage == s.id && *group == n {
                            on.entry(to.tier + 1).or_default().push(*place);
                        }
                    }
                }
            }
            on.values_mut().for_each(|p| p.sort());
            let seeds = if s.id == t.stages[0].id { numbered(g) } else { (top + 1..=top + g.slots.len()).collect() };
            top += g.slots.len();
            json!({
                "YfData": {
                    "size": g.slots.len(),
                    "roundRobins": round_robins(t, s, n),
                    "seeds": seeds,
                    "hasCarryover": keeps(s, n),
                    "autoAdvanceRules": on.into_iter().map(|(tier, places)| json!({
                        "tier": tier, "ranksThatAdvance": places, "rankingRule": "RecordthenPPGThenOther",
                    })).collect::<Vec<_>>(),
                },
                "name": g.name,
                "position": g.tier + 1,
                "pool_teams": g.members().iter().flatten().map(|id| json!({ "YfData": {}, "team": point(team_id(t, *id)) })).collect::<Vec<_>>(),
            })
        })
        .collect()
}

/// How many times everyone plays everyone, or 0 when that is not how the group works.
fn round_robins(t: &Tournament, s: &Stage, group: usize) -> usize {
    let n = s.groups[group].slots.len();
    if s.decides(group) || n < 2 {
        return 0;
    }
    if keeps(s, group) {
        return 1;
    }
    let games = t.games.iter().filter(|g| g.stage == s.id && g.group == group && !g.tiebreaker).count();
    let once = n * (n - 1) / 2;
    if games % once == 0 { games / once } else { 0 }
}

/// The later stages in which this game counts again.
pub(super) fn carried<'a>(t: &'a Tournament, g: &'a Game, sides: [TeamId; 2]) -> impl Iterator<Item = &'a Stage> {
    t.stages
        .iter()
        .filter(move |s| s.rounds.0 > g.round && !g.tiebreaker)
        .filter(move |s| (0..s.groups.len()).any(|n| keeps(s, n) && sides.iter().all(|x| s.groups[n].has(*x))))
}

/// Earlier games between these teams count again.
fn keeps(s: &Stage, group: usize) -> bool {
    s.ledger == Ledger::CarryOver && !s.groups[group].fresh
}

fn game(t: &Tournament, g: &Game, sheet: Option<&boxes::GameBox>, people: &BTreeMap<TeamId, Vec<Player>>, values: &[i32]) -> Option<Value> {
    let (result, sides) = (t.results.get(&g.id)?, t.sides(g)?);
    let forfeit = result.outcome != Outcome::Played;
    let teams: Vec<Value> = (0..2)
        .map(|i| {
            if forfeit {
                let lost = [Outcome::FirstForfeits, Outcome::SecondForfeits][i] == result.outcome;
                return json!({ "team": point(team_id(t, sides[i])), "forfeit_loss": lost, "match_players": [] });
            }
            let mut side = sheet.map_or_else(Map::new, |s| box_score(t, &s.teams[i], sides[i], &people[&sides[i]], values));
            side.insert("team".into(), point(team_id(t, sides[i])));
            side.insert("points".into(), json!(result.points[i]));
            side.insert("forfeit_loss".into(), json!(false));
            side.entry("match_players").or_insert(json!([]));
            Value::Object(side)
        })
        .collect();
    let carried: Vec<Value> = carried(t, g, sides).map(|s| point(phase_id(s.id))).collect();
    let mut out = json!({
        "YfData": { "otherValidation": [] },
        "tiebreaker": g.tiebreaker,
        "id": format!("Match_{}", g.id + 1),
        "match_teams": teams,
        "carryover_phases": carried,
    });
    if let Some(room) = g.room.and_then(|r| t.room(r)) {
        out["location"] = json!(room.name);
    }
    if !forfeit {
        let sheet = sheet.cloned().unwrap_or_default();
        if let Some(n) = sheet.tossups.or(result.tossups) {
            out["tossups_read"] = json!(n);
        }
        if sheet.overtime_tossups > 0 {
            out["overtime_tossups_read"] = json!(sheet.overtime_tossups);
        }
        for (key, job) in [("moderator", Some(Job::Moderator)), ("scorekeeper", Some(Job::Scorekeeper)), ("notes", None)] {
            if let Some(name) = job.and_then(|j| super::official(t, g, result, j)) {
                out[key] = json!(name);
                continue;
            }
            if let Some(said) = result.qbj.as_ref().and_then(|q| q.get(key)).and_then(Value::as_str).filter(|x| !x.is_empty()) {
                out[key] = json!(said);
            }
        }
    }
    Some(out)
}

fn box_score(t: &Tournament, side: &TeamBox, team: TeamId, roster: &[Player], values: &[i32]) -> Map<String, Value> {
    let counts = |of: &BTreeMap<i32, u32>| -> Vec<Value> {
        values.iter().map(|v| json!({ "number": of.get(v).copied().unwrap_or(0), "answer_type": point(answer_id(*v)) })).collect()
    };
    let right: u32 = side.players.iter().flat_map(|p| &p.counts).filter(|(v, _)| **v > 0).map(|(_, n)| n).sum();
    let players = side.players.iter().filter_map(|p| {
        let at = roster.iter().position(|x| x.name.eq_ignore_ascii_case(&p.name))?;
        Some(json!({ "player": point(player_id(team, at)), "tossups_heard": p.heard, "answer_counts": counts(&p.counts) }))
    });
    let mut out = json!({
        "YfData": { "overTimeBuzzes": counts(&side.overtime_counts), "validation": [] },
        "bonus_points": side.bonus_points,
        "correct_tossups_without_bonuses": right.saturating_sub(side.bonuses_heard),
        "match_players": players.collect::<Vec<_>>(),
    });
    if t.rules.bouncebacks {
        out["bonus_bounceback_points"] = json!(side.bounceback_points);
    }
    if t.rules.lightning {
        out["lightning_points"] = json!(side.lightning);
    }
    out.as_object().cloned().unwrap_or_default()
}

fn rules(r: &Rules, values: &[i32]) -> Value {
    let mut out = json!({
        "YfData": { "timed": r.timed },
        "name": "",
        "maximum_players_per_team": r.players,
        "maximum_regulation_tossup_count": r.tossups,
        "minimum_overtime_question_count": r.overtime,
        "overtime_includes_bonuses": r.overtime_bonuses,
        "lightning_count_per_team": r.lightning as u32,
        "answer_types": values.iter().map(|v| json!({ "value": v, "id": answer_id(*v) })).collect::<Vec<_>>(),
    });
    if r.lightning {
        out["lightning_divisor"] = json!(r.lightning_step());
    }
    if r.bonuses {
        out["maximum_bonus_score"] = json!(r.bonus_most());
        out["bonus_divisor"] = json!(r.bonus_part);
        out["minimum_parts_per_bonus"] = json!(r.bonus_parts);
        out["maximum_parts_per_bonus"] = json!(r.bonus_parts);
        out["bonuses_bounce_back"] = json!(r.bouncebacks);
        if r.bonus_total.is_none() {
            out["points_per_bonus_part"] = json!(r.bonus_part);
        }
    }
    out
}
