use std::collections::HashMap;

use serde::{Deserialize, Serialize};

use super::side_names;
use crate::late::{spots, LateSpot};
use crate::model::*;
use crate::plan::{offers, title, Offer, Shape};
use crate::swaps::Style;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct SetupView {
    pub name: String,
    pub teams: Vec<SetupTeam>,
    pub schools: u32,
    pub rooms: Vec<Room>,
    pub rounds: u32,
    pub rules: Rules,
    pub offers: Vec<Offer>,
    pub chosen: Option<Shape>,
    /// "2 pools of 5, rebracketed playoffs"
    pub chosen_title: Option<String>,
    pub schedule: Vec<ScheduleRound>,
    /// The director changed the schedule by hand, or it came from a file.
    pub arranged: bool,
    pub details: Details,
    /// Games exist, so the plan can no longer change.
    pub locked: bool,
    /// Rounds have started, so a new team is late.
    pub in_play: bool,
    /// Where a late team could go.
    pub late: Vec<LateSpot>,
    pub spare_packets: Vec<String>,
    pub times: Times,
    pub tie_order: Vec<TieStep>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct SetupTeam {
    pub id: TeamId,
    pub name: String,
    pub school: String,
    pub players: Vec<Player>,
    pub dropped: bool,
    pub tags: Vec<Tag>,
    /// Players with statistics, and how many finished games they are in.
    pub played: Vec<PlayerGames>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct PlayerGames {
    pub name: String,
    pub games: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct ScheduleRound {
    pub round: u32,
    pub stage: String,
    /// Empty when nobody has said which packet this round uses.
    pub packet: String,
    /// Minutes after midnight.
    pub planned: Option<u32>,
    pub games: Vec<ScheduleGame>,
    pub byes: Vec<String>,
    /// "Lunch", when a break follows this round.
    pub then: Option<String>,
    pub then_minutes: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct ScheduleGame {
    pub id: GameId,
    pub room: Option<RoomId>,
    pub room_name: String,
    pub names: [String; 2],
    /// `None` until earlier results decide them.
    pub teams: Option<[TeamId; 2]>,
    /// "Pool A", when more than one group plays at once.
    pub group: String,
    pub tiebreaker: bool,
    /// A second final, played only if the first does not settle it.
    pub if_needed: bool,
    /// It has a score, or results decide who plays it, so it stays as it is.
    pub fixed: bool,
    /// What it reads, when that is not its round's packet.
    pub reading: Option<Reading>,
}

/// A first guess that suits a one-day event: enough rounds for a full round robin, up to ten.
pub fn suggested_rounds(teams: usize) -> u32 {
    match teams {
        0..=1 => 0,
        n => ((n - 1 + n % 2) as u32).clamp(5, 10),
    }
}

/// What a format the director is building would be like here, or why it cannot work.
pub fn try_format(t: &Tournament, shape: &Shape) -> Result<Offer, String> {
    let teams = t.teams.iter().filter(|x| !x.dropped).count();
    let rounds = t.rounds_wanted.unwrap_or_else(|| suggested_rounds(teams));
    crate::plan::check(shape, teams, t.rooms.len() as u32, rounds)
}

pub fn setup(t: &Tournament) -> SetupView {
    let active = t.teams.iter().filter(|x| !x.dropped).count();
    let rounds = t.rounds_wanted.unwrap_or_else(|| suggested_rounds(active));
    let mut schools: Vec<&str> = t.teams.iter().map(|x| x.school.as_str()).collect();
    schools.sort_unstable();
    schools.dedup();
    let offers = if !t.has_scores() { offers(active, t.rooms.len() as u32, rounds) } else { vec![] };
    let chosen_title = t.plan.as_ref().filter(|_| !t.stages.is_empty()).map(|p| {
        // The list may have added words to tell it from another.
        offers.iter().find(|o| o.shape == *p).map_or_else(|| title(p, &t.stages), |o| o.title.clone())
    });
    let mut played = played(t);
    SetupView {
        in_play: t.in_play(),
        late: if t.in_play() { spots(t) } else { vec![] },
        spare_packets: t.spare_packets.clone(),
        times: t.times.clone(),
        tie_order: t.tie_order.clone(),
        name: t.name.clone(),
        teams: t
            .teams
            .iter()
            .map(|x| SetupTeam {
                id: x.id,
                name: x.name.clone(),
                school: x.school.clone(),
                players: x.players.clone(),
                dropped: x.dropped,
                tags: x.tags.clone(),
                played: played.remove(&x.id).unwrap_or_default(),
            })
            .collect(),
        schools: schools.len() as u32,
        rooms: t.rooms.clone(),
        rounds,
        rules: t.rules.clone(),
        offers,
        chosen: t.plan.clone(),
        chosen_title,
        schedule: schedule(t),
        arranged: t.arranged,
        details: t.details.clone(),
        locked: t.has_scores(),
    }
}

fn played(t: &Tournament) -> HashMap<TeamId, Vec<PlayerGames>> {
    let mut out: HashMap<TeamId, Vec<PlayerGames>> = HashMap::new();
    for g in &t.games {
        let (Some(sides), Some(sheet)) = (t.sides(g), t.results.get(&g.id).and_then(crate::boxes::read)) else { continue };
        for (id, side) in sides.iter().zip(&sheet.teams) {
            let list = out.entry(*id).or_default();
            for p in &side.players {
                match list.iter_mut().find(|x| x.name.eq_ignore_ascii_case(&p.name)) {
                    Some(x) => x.games += 1,
                    None => list.push(PlayerGames { name: p.name.clone(), games: 1 }),
                }
            }
        }
    }
    out
}

pub fn schedule(t: &Tournament) -> Vec<ScheduleRound> {
    (1..=t.last_round())
        .map(|round| {
            let games: Vec<&Game> = t.games.iter().filter(|g| g.round == round).collect();
            ScheduleRound {
                round,
                stage: games.first().and_then(|g| t.stage(g.stage)).map_or(String::new(), |s| s.name.clone()),
                packet: t.packet(round).unwrap_or_default().into(),
                byes: byes(t, round),
                planned: t.planned(round),
                then: t.breaks.iter().find(|b| b.after_round == round).map(|b| b.name.clone()),
                then_minutes: t.breaks.iter().find(|b| b.after_round == round).map_or(0, |b| b.minutes),
                games: games
                    .iter()
                    .map(|g| ScheduleGame {
                        id: g.id,
                        room: g.room,
                        room_name: g.room.and_then(|r| t.room(r)).map_or(String::new(), |r| r.name.clone()),
                        names: side_names(t, g),
                        teams: t.sides(g),
                        tiebreaker: g.tiebreaker,
                        if_needed: g.if_needed,
                        reading: t.read.get(&g.id).cloned(),
                        fixed: t.stage(g.stage).is_some_and(|s| s.decides(g.group)) && !g.tiebreaker
                            || t.results.contains_key(&g.id)
                            || t.held.iter().any(|h| h.game == g.id),
                        group: t
                            .stage(g.stage)
                            .filter(|s| s.groups.len() > 1)
                            .map_or(String::new(), |s| s.groups[g.group].name.clone()),
                    })
                    .collect(),
            }
        })
        .collect()
}

/// Teams with nothing to play this round, while their stage is under way and its teams are known.
pub fn byes(t: &Tournament, round: u32) -> Vec<String> {
    let games: Vec<&Game> = t.games.iter().filter(|g| g.round == round).collect();
    if games.iter().any(|g| t.sides(g).is_none()) {
        return vec![];
    }
    // Most teams are not in the final, and that is not a bye.
    let here = |id: &TeamId| {
        t.stages.iter().filter(|s| games.iter().any(|g| g.stage == s.id)).any(|s| {
            s.groups.iter().enumerate().any(|(n, g)| {
                // A team that is out of a bracket has no bye either. One that plays on holds a seat in a later game.
                let plays_on = || {
                    let seat = g.hands.get((round - s.rounds.0) as usize).and_then(|h| h.iter().position(|x| x == &Some(*id)));
                    let later = |x: &&Game| x.stage == s.id && x.group == n && x.round > round && !x.if_needed;
                    seat.is_some_and(|seat| t.games.iter().filter(later).any(|x| x.seats.contains(&seat)))
                };
                g.has(*id) && (matches!(g.style, Style::RoundRobin | Style::Swiss) || plays_on())
            })
        })
    };
    let busy: Vec<TeamId> = games.iter().filter_map(|g| t.sides(g)).flatten().collect();
    let arrived = |id: &TeamId| t.came_late.get(id).is_none_or(|first| *first <= round);
    t.teams.iter().filter(|x| !x.dropped && !busy.contains(&x.id) && arrived(&x.id) && here(&x.id)).map(|x| x.name.clone()).collect()
}
