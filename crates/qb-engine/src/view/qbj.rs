//! The whole tournament as one standard QBJ file, for other quiz bowl programs.

use std::collections::BTreeMap;

use serde_json::{json, Map, Value};

use crate::desk::Job;
use crate::model::*;

fn point(id: &str) -> Value {
    json!({ "$ref": id })
}
fn phase_id(id: StageId) -> String {
    format!("Phase_{id}")
}
fn team_id(id: TeamId) -> String {
    format!("Team_{id}")
}
fn player_id(team: TeamId, name: &str) -> String {
    format!("Player_{team}_{}", name.to_lowercase().replace(' ', "_"))
}

pub fn qbj(t: &Tournament) -> Value {
    // Rooms can score for someone the roster missed, so gather everyone who appears anywhere.
    let mut people: BTreeMap<TeamId, Vec<Player>> = t.teams.iter().map(|x| (x.id, x.players.clone())).collect();
    let mut matches = vec![];
    for g in &t.games {
        let (Some(result), Some(sides)) = (t.results.get(&g.id), t.sides(g)) else { continue };
        let mut m = result.qbj.as_ref().and_then(Value::as_object).cloned().unwrap_or_default();
        let sheets = m.get("match_teams").and_then(Value::as_array).cloned().unwrap_or_default();
        let teams: Vec<Value> = (0..2)
            .map(|i| {
                let mut side = sheets.get(i).and_then(Value::as_object).cloned().unwrap_or_default();
                let lost = [Outcome::FirstForfeits, Outcome::SecondForfeits][i] == result.outcome;
                side.insert("team".into(), point(&team_id(sides[i])));
                side.insert("forfeit_loss".into(), json!(lost));
                side.insert("points".into(), json!(result.points[i]));
                for p in side.get_mut("match_players").and_then(Value::as_array_mut).into_iter().flatten() {
                    let Some(name) = p.pointer("/player/name").and_then(Value::as_str).map(str::to_string) else { continue };
                    let roster = people.entry(sides[i]).or_default();
                    if !roster.iter().any(|x| x.name.eq_ignore_ascii_case(&name)) {
                        roster.push(Player::named(&name));
                    }
                    p["player"] = point(&player_id(sides[i], &name));
                }
                Value::Object(side)
            })
            .collect();
        // Names inside the question record would no longer match anything once the rest uses references.
        for buzz in m
            .get_mut("match_questions")
            .and_then(Value::as_array_mut)
            .into_iter()
            .flatten()
            .filter_map(|q| q.get_mut("buzzes").and_then(Value::as_array_mut))
            .flatten()
        {
            let name = buzz.pointer("/team/name").and_then(Value::as_str).unwrap_or("").to_string();
            let Some(side) = sides.iter().find(|s| t.team(**s).is_some_and(|x| x.name == name)) else { continue };
            buzz["team"] = point(&team_id(*side));
            if let Some(player) = buzz.pointer("/player/name").and_then(Value::as_str).map(str::to_string) {
                buzz["player"] = point(&player_id(*side, &player));
            }
        }
        m.insert("type".into(), json!("Match"));
        m.insert("id".into(), json!(format!("Match_{}", g.id)));
        if g.tiebreaker {
            m.insert("tiebreaker".into(), json!(true));
        }
        m.insert("match_teams".into(), Value::Array(teams));
        // Without these, a program opening the file cannot tell that a later phase keeps this result.
        let carried: Vec<Value> = super::yft::carried(t, g, sides).map(|s| point(&phase_id(s.id))).collect();
        m.remove("carryover_phases");
        if !carried.is_empty() {
            m.insert("carryover_phases".into(), Value::Array(carried));
        }
        if let Some(room) = g.room.and_then(|r| t.room(r)) {
            m.insert("location".into(), json!(room.name));
        }
        for (key, job) in [("moderator", Job::Moderator), ("scorekeeper", Job::Scorekeeper)] {
            if let Some(name) = super::official(t, g, result, job) {
                m.insert(key.into(), json!(name));
            }
        }
        if let Some(packet) = t.packet(g.round).filter(|_| !g.tiebreaker) {
            m.insert("packets".into(), json!(packet));
        }
        matches.push((g, Value::Object(m)));
    }

    let mut schools: BTreeMap<&str, Vec<&Team>> = BTreeMap::new();
    for x in &t.teams {
        schools.entry(if x.school.is_empty() { &x.name } else { &x.school }).or_default().push(x);
    }
    let phases: Vec<Value> = t
        .stages
        .iter()
        .map(|s| {
            let rounds = (s.rounds.0..=s.rounds.1).map(|r| {
                let games = matches.iter().filter(|(g, _)| g.round == r && g.stage == s.id).map(|(_, m)| json!({ "$ref": m["id"] }));
                // Other programs find phases and rounds by type, and read a round's number from its name.
                let mut round = Map::from_iter([
                    ("type".into(), json!("Round")),
                    ("id".into(), json!(format!("Round_{r}"))),
                    ("name".into(), json!(r.to_string())),
                    ("matches".into(), games.collect()),
                ]);
                if let Some(packet) = t.packet(r) {
                    round.insert("packets".into(), json!([{ "name": packet }]));
                }
                Value::Object(round)
            });
            let pools = s.groups.iter().filter_map(|g| {
                let teams = g.teams.as_ref()?.iter().map(|id| json!({ "team": point(&team_id(*id)) }));
                Some(json!({ "name": g.name, "position": g.tier + 1, "pool_teams": teams.collect::<Vec<_>>() }))
            });
            json!({ "type": "Phase", "id": phase_id(s.id), "name": s.name, "rounds": rounds.collect::<Vec<_>>(), "pools": pools.collect::<Vec<_>>() })
        })
        .collect();

    let mut head = json!({
        "type": "Tournament",
        "id": "Tournament",
        "name": t.name,
        "scoring_rules": point("ScoringRules"),
        "registrations": (0..schools.len()).map(|i| point(&format!("Registration_{i}"))).collect::<Vec<_>>(),
        "phases": phases,
    });
    let d = &t.details;
    for (key, value) in [("start_date", json!(d.date)), ("question_set", json!(d.question_set)), ("tournament_site", json!({ "name": d.place }))] {
        if value.as_str() != Some("") && value["name"].as_str() != Some("") {
            head[key] = value;
        }
    }
    let places = super::reports::final_places(t);
    if !places.is_empty() {
        head["rankings"] = json!([point("Ranking")]);
    }
    let mut objects = vec![head, rules(&t.rules)];
    if !places.is_empty() {
        objects.push(json!({ "type": "Ranking", "id": "Ranking", "name": "Overall" }));
    }
    for (i, (school, teams)) in schools.iter().enumerate() {
        let refs: Vec<Value> = teams.iter().map(|x| point(&team_id(x.id))).collect();
        objects.push(json!({ "type": "Registration", "id": format!("Registration_{i}"), "name": school, "teams": refs }));
    }
    for x in &t.teams {
        let roster = &people[&x.id];
        let refs: Vec<Value> = roster.iter().map(|p| point(&player_id(x.id, &p.name))).collect();
        let mut team = json!({ "type": "Team", "id": team_id(x.id), "name": x.name, "players": refs });
        if let Some(place) = places.get(&x.id) {
            // Places can come from the director, who settled a tie or traded two of them, and not from the games.
            team["ranks"] = json!([{ "ranking": point("Ranking"), "position": place }]);
        }
        objects.push(team);
        objects.extend(roster.iter().map(|p| {
            let mut player = json!({ "type": "Player", "id": player_id(x.id, &p.name), "name": p.name });
            if let Ok(year) = p.grade.parse::<u32>() {
                player["year"] = json!(year);
            }
            player
        }));
    }
    objects.extend(matches.into_iter().map(|(_, m)| m));
    json!({ "version": "2.1.1", "objects": objects })
}

fn rules(r: &Rules) -> Value {
    let answer = |value: i32, label: &str| {
        json!({ "type": "AnswerType", "id": format!("AnswerType_{value}"), "value": value, "label": label, "awards_bonus": r.bonuses && value > 0 })
    };
    let named = [(r.super_power, "Superpower"), (r.power, "Power"), (Some(r.tossup), "Correct"), (r.neg, "Neg")];
    let label = |v: i32| named.iter().find(|(n, _)| *n == Some(v)).map_or_else(|| v.to_string(), |(_, l)| l.to_string());
    let answers: Vec<Value> = r.values().into_iter().map(|v| answer(v, &label(v))).collect();
    let mut out = json!({
        "type": "ScoringRules",
        "id": "ScoringRules",
        "name": "Scoring rules",
        "teams_per_match": 2,
        "maximum_players_per_team": r.players,
        "regulation_tossup_count": r.tossups,
        "maximum_regulation_tossup_count": r.tossups,
        "minimum_overtime_question_count": r.overtime,
        "overtime_includes_bonuses": r.overtime_bonuses,
        "answer_types": answers,
    });
    if r.bonuses {
        out["maximum_bonus_score"] = json!(r.bonus_most());
        out["bonus_divisor"] = json!(r.bonus_part);
        out["minimum_parts_per_bonus"] = json!(r.bonus_parts);
        out["maximum_parts_per_bonus"] = json!(r.bonus_parts);
        if r.bonus_total.is_none() {
            out["points_per_bonus_part"] = json!(r.bonus_part);
        }
        out["bonuses_bounce_back"] = json!(r.bouncebacks);
    }
    if r.lightning {
        out["lightning_count_per_team"] = json!(1);
        out["lightning_divisor"] = json!(r.lightning_step());
    }
    out
}
