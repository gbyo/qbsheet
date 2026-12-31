//! Teams that arrive after games have started.

use serde::{Deserialize, Serialize};

use crate::apply::apply;
use crate::command::Event;
use crate::model::*;
use crate::swaps::Style;

/// Where a late team goes.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
#[serde(tag = "into", rename_all = "kebab-case")]
pub enum LatePlace {
    /// Play everything a team that left still had to play, starting with this round.
    Team { team: TeamId, round: u32 },
    /// Join a group where everyone plays everyone. With an odd number of teams, somebody has a bye in each
    /// round, and the new team plays them.
    Group { stage: StageId, group: usize, round: u32 },
}

/// One place a late team could take, as the director chooses from it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct LateSpot {
    pub title: String,
    pub place: LatePlace,
    /// Rounds it could start in, soonest first. The place names the one to suggest.
    pub rounds: Vec<u32>,
    /// The rounds it would play in, if it starts in the first of those.
    pub plays: Vec<u32>,
    /// The next stage has no room for one more, so the director adds those games.
    pub by_hand: bool,
}

/// The rounds of a stage that a new team could still play in.
fn open_rounds(t: &Tournament, stage: &Stage) -> Vec<u32> {
    let now = t.started.iter().copied().max().unwrap_or(0);
    (stage.rounds.0..=stage.rounds.1).filter(|r| *r >= now && !(t.round_done(*r) && t.started.contains(r))).collect()
}

/// Nothing has been scored or begun.
pub(crate) fn untouched(t: &Tournament, g: &Game) -> bool {
    !(t.results.contains_key(&g.id) || t.begun.contains_key(&g.id) || t.held.iter().any(|h| h.game == g.id))
}

/// Games a team that left would have played, from the first round that is still open.
fn left_behind(t: &Tournament, stage: &Stage, group: usize, team: TeamId) -> Vec<u32> {
    if stage.groups[group].stand_ins.iter().any(|s| s.old == team) {
        return vec![];
    }
    let open = open_rounds(t, stage);
    let mut rounds: Vec<u32> = t
        .games
        .iter()
        .filter(|g| g.stage == stage.id && g.group == group && !g.tiebreaker && open.contains(&g.round) && untouched(t, g))
        .filter(|g| t.sides(g).is_some_and(|s| s.contains(&team)))
        .map(|g| g.round)
        .collect();
    rounds.sort_unstable();
    rounds.dedup();
    rounds
}

/// Who in this group has nothing to play in this round.
fn idle(t: &Tournament, stage: &Stage, group: usize, round: u32) -> Vec<(usize, TeamId)> {
    let busy: Vec<TeamId> = t.games.iter().filter(|g| g.round == round && !t.is_off(g)).filter_map(|g| t.sides(g)).flatten().collect();
    let teams = stage.groups[group].teams.iter().flatten();
    teams
        .enumerate()
        .map(|(seat, id)| (seat, stage.groups[group].holder(*id, round)))
        .filter(|(_, id)| !busy.contains(id) && t.team(*id).is_some_and(|x| !x.dropped))
        .collect()
}

/// Every place a late team could take now, the best first in each division.
pub fn spots(t: &Tournament) -> Vec<LateSpot> {
    let of = |d: Option<DivisionId>| spots_in(&t.field(d), d.and_then(|d| t.division(d)).map(|d| d.name.as_str()));
    let mut all: Vec<LateSpot> = t.fields().into_iter().flat_map(of).collect();
    if !t.divisions.is_empty() {
        // A division where somebody has a bye comes before one where nobody has.
        all.sort_by_key(|s| s.plays.is_empty());
    }
    all
}

fn spots_in(t: &Tournament, division: Option<&str>) -> Vec<LateSpot> {
    let next = |rounds: &[u32]| rounds.iter().copied().find(|r| !t.round_begun(*r)).or(rounds.first().copied()).unwrap_or(0);
    let mut out = vec![];
    for x in t.teams.iter().filter(|x| x.dropped) {
        for s in t.stages.iter().filter(|s| s.groups.iter().all(|g| g.teams.is_some())) {
            for g in 0..s.groups.len() {
                let rounds = left_behind(t, s, g, x.id);
                if !rounds.is_empty() && !out.iter().any(|o: &LateSpot| matches!(o.place, LatePlace::Team { team, .. } if team == x.id)) {
                    let title = format!("Take over from {}", x.name);
                    let place = LatePlace::Team { team: x.id, round: next(&rounds) };
                    out.push(LateSpot { title, place, plays: rounds.clone(), rounds, by_hand: false });
                }
            }
        }
    }
    let Some(s) = t.stages.iter().find(|s| s.groups.iter().all(|g| g.teams.is_some()) && !t.stage_done(s.id) && !open_rounds(t, s).is_empty())
    else {
        return out;
    };
    let mut groups: Vec<LateSpot> = vec![];
    for (g, group) in s.groups.iter().enumerate().filter(|(g, x)| !s.decides(*g) && x.style == Style::RoundRobin) {
        let rounds = open_rounds(t, s);
        let title = match (division, s.groups.len() > 1) {
            (Some(d), true) => format!("Join {} in {d}", group.name),
            (Some(d), false) => format!("Join {d}"),
            (None, true) => format!("Join {}", group.name),
            (None, false) => "Join the schedule".into(),
        };
        groups.push(LateSpot {
            title,
            place: LatePlace::Group { stage: s.id, group: g, round: next(&rounds) },
            plays: rounds.iter().copied().filter(|r| !idle(t, s, g, *r).is_empty()).collect(),
            by_hand: grows(t, s.id, g).is_some_and(|(_, _, open)| !open),
            rounds,
        });
    }
    // The groups where somebody has a bye come first, because their schedule has room for one more.
    groups.sort_by_key(|x| x.plays.is_empty());
    out.extend(groups);
    out
}

fn no_room(round: u32) -> String {
    format!("Every room has a game in round {round}. Add a room in Setup, under Format, so this team has somewhere to play.")
}

/// Games that `events` bring back from being off. Their room may have been closed or given to another game
/// while nobody was going to play in it, and then they move to a free one.
pub(crate) fn rooms_for_returned(t: &Tournament, events: &[Event]) -> Result<Option<Event>, String> {
    let mut after = t.clone();
    events.iter().for_each(|e| apply(&mut after, e));
    let mut moves = vec![];
    for was in t.games.iter().filter(|g| t.is_off(g)) {
        let Some(g) = after.game(was.id).filter(|g| !after.is_off(g)) else { continue };
        let Some(room) = g.room else { continue };
        let taken = after.games.iter().any(|x| x.id != g.id && x.round == g.round && x.room == Some(room) && !after.is_settled(x));
        if !taken && after.room(room).is_some_and(|r| !r.closed) {
            continue;
        }
        let Some(to) = after.open_rooms().map(|r| r.id).find(|r| after.is_free(*r, g.round)) else { return Err(no_room(g.round)) };
        let id = g.id;
        apply(&mut after, &Event::GamesMoved { moves: vec![(id, to)] });
        moves.push((id, to));
    }
    Ok((!moves.is_empty()).then_some(Event::GamesMoved { moves }))
}

/// The group in the next stage that one more team from this one goes to: the one with the lowest place.
/// `true` when that group has an odd number of teams, so the new one plays whoever has a bye.
fn grows(t: &Tournament, stage: StageId, group: usize) -> Option<(StageId, usize, bool)> {
    let from = |slot: &Slot| match slot {
        Slot::Place { stage: s, group: g, place } if *s == stage && *g == group => Some(*place),
        _ => None,
    };
    let next = t.stages.iter().find(|s| s.id != stage && s.groups.iter().any(|g| g.teams.is_none() && g.slots.iter().any(|x| from(x).is_some())))?;
    let lowest = |g: &Group| g.slots.iter().filter_map(from).max();
    let (to, found) = next.groups.iter().enumerate().filter(|(_, g)| lowest(g).is_some()).max_by_key(|(_, g)| lowest(g))?;
    // A final takes the best teams and nobody else.
    if next.decides(to) || found.style != Style::RoundRobin || found.slots.len() < 3 {
        return None;
    }
    Some((next.id, to, found.slots.len() % 2 == 1))
}

/// One new seat in a group, and the games that go with it.
pub struct NewSeat {
    pub stage: StageId,
    pub group: usize,
    pub slot: Slot,
    pub team: Option<TeamId>,
    pub games: Vec<Game>,
}

/// The new seats a team joining this group needs, here and in every stage after it.
pub fn seats(t: &Tournament, stage: StageId, group: usize, round: u32, team: TeamId, mut id: GameId) -> Result<Vec<NewSeat>, String> {
    let mut out = vec![];
    let mut taken: Vec<(u32, RoomId)> = vec![];
    let mut game = |stage: StageId, group: usize, round: u32, seats: [usize; 2]| {
        let free = |r: &RoomId| t.is_free(*r, round) && !taken.contains(&(round, *r));
        let Some(room) = t.open_rooms().map(|r| r.id).find(free) else {
            return Err(no_room(round));
        };
        taken.push((round, room));
        id += 1;
        Ok(Game { id: id - 1, stage, group, round, room: Some(room), seats, teams: None, tiebreaker: false, if_needed: false })
    };
    let Some(s) = t.stage(stage) else { return Err("That stage is gone.".into()) };
    let seat = s.groups[group].slots.len();
    let mut games = vec![];
    // Rooms are everybody's. Which rounds are over is the division's own.
    let field = t.field(s.division);
    for r in open_rounds(&field, s).into_iter().filter(|r| *r >= round) {
        if let Some((other, _)) = idle(&field, s, group, r).first() {
            games.push(game(stage, group, r, [*other, seat])?);
        }
    }
    out.push(NewSeat { stage, group, slot: Slot::Team { team }, team: Some(team), games });

    let mut from = (stage, group, s.groups[group].slots.len() + 1);
    while let Some((next, to, open)) = grows(t, from.0, from.1) {
        let Some(s) = t.stage(next) else { break };
        let seat = s.groups[to].slots.len();
        let mut games = vec![];
        for r in (s.rounds.0..=s.rounds.1).filter(|_| open) {
            let here = |g: &&Game| g.stage == next && g.group == to && g.round == r;
            let busy: Vec<usize> = t.games.iter().filter(here).flat_map(|g| g.seats).collect();
            // A round the group does not use at all is not a bye.
            if let Some(other) = (0..seat).find(|x| !busy.contains(x)).filter(|_| !busy.is_empty()) {
                games.push(game(next, to, r, [other, seat])?);
            }
        }
        out.push(NewSeat { stage: next, group: to, slot: Slot::Place { stage: from.0, group: from.1, place: from.2 }, team: None, games });
        from = (next, to, seat + 1);
    }
    Ok(out)
}
