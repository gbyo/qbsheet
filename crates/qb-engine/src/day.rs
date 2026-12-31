//! A whole tournament from another program: its stages, its schedule and its results.
//!
//! A program that only keeps results has no games for the rounds still to come, so those are worked out
//! here from the groups.

use std::collections::{HashMap, HashSet};

use serde::{Deserialize, Serialize};

use crate::formats::repeated;
use crate::model::*;
use crate::plan::{deal, place};
use crate::schedule::{fit, Pair};

/// Teams are numbered by their place in the list that comes with it.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct NewDay {
    pub stages: Vec<NewStage>,
    pub games: Vec<NewGame>,
    /// One for each round, or empty.
    pub packets: Vec<String>,
    /// Each team's final place, if the file has them. Teams can share one.
    pub places: Vec<u32>,
    /// Teams that left during the day.
    #[serde(default)]
    pub left: Vec<usize>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct NewStage {
    pub name: String,
    pub rounds: (u32, u32),
    pub groups: Vec<NewGroup>,
    /// How many wild cards go to each tier of the next stage.
    #[serde(default)]
    pub wild: Vec<(u32, u32)>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct NewGroup {
    pub name: String,
    pub tier: u32,
    /// Empty when nobody has got there yet.
    pub teams: Vec<usize>,
    pub size: u32,
    /// How many times everyone plays everyone. 0 when the file does not say.
    pub legs: u32,
    pub carry: bool,
    /// Which places go on to each tier of the next stage.
    pub advance: Vec<(u32, Vec<usize>)>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct NewGame {
    pub stage: usize,
    pub round: u32,
    pub teams: [usize; 2],
    pub tiebreaker: bool,
    /// Empty when the file does not say.
    pub room: String,
    /// `None` before it is played.
    pub points: Option<[i32; 2]>,
    pub outcome: Outcome,
    pub qbj: Option<serde_json::Value>,
}

pub struct Day {
    pub stages: Vec<Stage>,
    pub games: Vec<Game>,
    pub results: Vec<(GameId, GameResult)>,
    pub rooms: Vec<Room>,
}

const MOST_ROUNDS: u32 = 40;

/// `None` when the file contradicts itself.
pub fn build(day: &NewDay, teams: &[TeamId], next: &mut impl FnMut() -> u32) -> Option<Day> {
    let known = |i: &usize| *i < teams.len();
    let mut before = 0;
    for s in &day.stages {
        if s.rounds.0 <= before || s.rounds.1 < s.rounds.0 || s.rounds.1 > MOST_ROUNDS || s.groups.is_empty() {
            return None;
        }
        before = s.rounds.1;
        let mut seen = HashSet::new();
        if !s.groups.iter().flat_map(|g| &g.teams).all(|i| known(i) && seen.insert(*i)) {
            return None;
        }
    }
    for g in &day.games {
        let s = day.stages.get(g.stage)?;
        if !(s.rounds.0..=s.rounds.1).contains(&g.round) || !g.teams.iter().all(known) || g.teams[0] == g.teams[1] {
            return None;
        }
    }

    let mut stages: Vec<Stage> = vec![];
    let mut games: Vec<Game> = vec![];
    let mut results = vec![];
    let mut named: HashMap<GameId, &str> = HashMap::new();
    let last_played = day.games.iter().filter(|g| g.points.is_some()).map(|g| g.stage).max().unwrap_or(0);
    for (n, s) in day.stages.iter().enumerate() {
        let id = next();
        let settled = s.groups.iter().all(|g| !g.teams.is_empty());
        let groups: Vec<Group> = if settled {
            let group = |g: &NewGroup| Group {
                tier: g.tier,
                fresh: !g.carry,
                ..Group::known(&g.name, g.teams.iter().map(|i| teams[*i]).collect())
            };
            s.groups.iter().map(group).collect()
        } else {
            let slots = slots(stages.last()?, &day.stages[n - 1], s)?;
            let group = |(g, slots): (&NewGroup, Vec<Slot>)| Group {
                name: g.name.clone(),
                slots,
                tier: g.tier,
                fresh: !g.carry,
                ..Group::default()
            };
            s.groups.iter().zip(slots).map(group).collect()
        };
        let carry = s.groups.iter().any(|g| g.carry);
        let mut stage = Stage {
            id,
            name: s.name.clone(),
            groups,
            ledger: if carry { Ledger::CarryOver } else { Ledger::Fresh },
            rounds: s.rounds,
            cards: false,
            division: None,
        };
        for g in day.games.iter().filter(|g| g.stage == n) {
            let sides = g.teams.map(|i| teams[i]);
            let seat = |x: &Group, team: TeamId| x.teams.as_ref().and_then(|m| m.iter().position(|t| *t == team));
            let home = |x: &Group| Some([seat(x, sides[0])?, seat(x, sides[1])?]);
            let own = stage.groups.iter().enumerate().find_map(|(i, x)| Some((i, home(x)?)));
            let first = stage.groups.iter().position(|x| seat(x, sides[0]).is_some()).unwrap_or(0);
            let (group, seats) = own.unwrap_or((first, [0, 0]));
            let game = Game {
                id: next(),
                stage: id,
                group,
                round: g.round,
                room: None,
                seats,
                teams: own.is_none().then_some(sides),
                tiebreaker: g.tiebreaker,
                if_needed: false,
            };
            if !g.room.trim().is_empty() {
                named.insert(game.id, g.room.trim());
            }
            if let Some(points) = g.points {
                let result =
                    GameResult { points, outcome: g.outcome, source: Source::File, tossups: None, qbj: g.qbj.clone() };
                results.push((game.id, crate::decide::bounded(result)));
            }
            games.push(game);
        }
        if n >= last_played {
            to_play(day, n, &mut stage, &mut games, next);
        }
        stages.push(stage);
    }

    let rooms = rooms(&mut games, &named, next);
    Some(Day { stages, games, results, rooms })
}

/// Seats in a stage nobody has reached. The file says which places go where. If it does not say enough, better
/// places go to better brackets, and teams left over are finished. `None` when there are not enough teams.
fn slots(from: &Stage, before: &NewStage, s: &NewStage) -> Option<Vec<Vec<Slot>>> {
    let size = |g: &NewGroup| if g.teams.is_empty() { g.size as usize } else { g.teams.len() };
    let mut tiers: Vec<u32> = s.groups.iter().map(|g| g.tier).collect();
    tiers.sort_unstable();
    tiers.dedup();
    let needs = |tier: u32| s.groups.iter().filter(|g| g.tier == tier).map(size).sum::<usize>();
    let seats = said(from, before, &tiers).filter(|x| tiers.iter().zip(x).all(|(t, seats)| seats.len() == needs(*t))).or_else(|| {
        let mut all: Vec<(usize, usize)> =
            before.groups.iter().enumerate().flat_map(|(g, x)| (1..=size(x)).map(move |place| (place, g))).collect();
        all.sort_unstable();
        let mut all = all.into_iter().map(|(place, group)| Slot::Place { stage: from.id, group, place });
        let seats: Vec<Vec<Slot>> = tiers.iter().map(|t| all.by_ref().take(needs(*t)).collect()).collect();
        tiers.iter().zip(&seats).all(|(t, x)| x.len() == needs(*t)).then_some(seats)
    })?;
    let mut out: Vec<Vec<Slot>> = vec![vec![]; s.groups.len()];
    for (tier, seats) in tiers.iter().zip(seats) {
        let into: Vec<usize> = (0..s.groups.len()).filter(|g| s.groups[*g].tier == *tier).collect();
        let sizes: Vec<u32> = into.iter().map(|g| size(&s.groups[*g]) as u32).collect();
        let numbers: Vec<u32> = (0..seats.len() as u32).collect();
        // Teams from one pool are shared out between equal brackets, as teams from one school are.
        let pools: Vec<String> = seats
            .iter()
            .enumerate()
            .map(|(i, x)| match x {
                Slot::Place { group, .. } => format!("pool {group}"),
                _ => format!("wild {i}"),
            })
            .collect();
        for (g, dealt) in into.into_iter().zip(deal(&sizes, &numbers, &pools)) {
            out[g] = dealt.into_iter().map(|k| seats[k as usize].clone()).collect();
        }
    }
    Some(out)
}

/// What the file says goes to each tier: places first, then wild cards.
fn said(from: &Stage, before: &NewStage, tiers: &[u32]) -> Option<Vec<Vec<Slot>>> {
    let mut left: Vec<(usize, usize)> = vec![];
    let mut taken: HashSet<(usize, usize)> = HashSet::new();
    let mut out = vec![];
    for tier in tiers {
        let mut seats: Vec<(usize, usize)> = vec![];
        for (g, x) in before.groups.iter().enumerate() {
            seats.extend(x.advance.iter().filter(|(t, _)| t == tier).flat_map(|(_, places)| places).map(|p| (*p, g)));
        }
        seats.sort_unstable();
        if !seats.iter().all(|x| x.0 > 0 && x.0 <= from.groups[x.1].slots.len() && taken.insert(*x)) {
            return None;
        }
        out.push(seats.into_iter().map(|(place, group)| Slot::Place { stage: from.id, group, place }).collect::<Vec<_>>());
    }
    for (g, x) in from.groups.iter().enumerate() {
        left.extend((1..=x.slots.len()).map(|p| (p, g)).filter(|x| !taken.contains(x)));
    }
    left.sort_unstable();
    // Everyone who finished third is compared, then everyone who finished fourth.
    let mut wild = left.chunk_by(|a, b| a.0 == b.0).flat_map(|same| {
        let groups: Vec<usize> = same.iter().map(|x| x.1).collect();
        (1..=same.len()).map(move |nth| Slot::Wild { stage: from.id, groups: groups.clone(), place: same[0].0, nth })
    });
    for (tier, seats) in tiers.iter().zip(&mut out) {
        let n: u32 = before.wild.iter().filter(|(t, _)| t == tier).map(|(_, n)| n).sum();
        seats.extend(wild.by_ref().take(n as usize));
    }
    Some(out)
}

/// Put the games that are still to come on the schedule.
fn to_play(day: &NewDay, n: usize, stage: &mut Stage, games: &mut Vec<Game>, next: &mut impl FnMut() -> u32) {
    let s = &day.stages[n];
    for (g, new) in s.groups.iter().enumerate().filter(|(_, x)| x.legs > 0) {
        let Some(members) = stage.groups[g].teams.clone() else {
            let source = |slot: &Slot| match slot {
                Slot::Place { group, .. } => Some(*group),
                _ => None,
            };
            let slots = &stage.groups[g].slots;
            let apart = |&(a, b): &Pair| source(&slots[a]).is_none() || source(&slots[a]) != source(&slots[b]);
            let rounds = if new.carry { fit(slots.len(), &pairs(slots.len()).into_iter().filter(apart).collect::<Vec<_>>()) } else { repeated(slots.len(), new.legs) };
            stage.rounds.1 = stage.rounds.1.max(s.rounds.0 + rounds.len() as u32 - 1);
            games.extend(place(&rounds, stage.id, g, s.rounds.0, next));
            continue;
        };
        let met = |a: usize, b: usize| {
            let both = |x: &&NewGame| x.teams == [new.teams[a], new.teams[b]] || x.teams == [new.teams[b], new.teams[a]];
            day.games.iter().filter(|x| !x.tiebreaker && (x.stage == n || new.carry && x.stage < n)).filter(both).count() as u32
        };
        let missing: Vec<Pair> = pairs(members.len())
            .into_iter()
            .flat_map(|(a, b)| std::iter::repeat_n((a, b), new.legs.saturating_sub(met(a, b)) as usize))
            .collect();
        let mut busy: Vec<HashSet<u32>> = new
            .teams
            .iter()
            .map(|t| day.games.iter().filter(|x| x.teams.contains(t)).map(|x| x.round).collect())
            .collect();
        let last = n + 1 == day.stages.len();
        let mut found = vec![];
        let mut tries = 0;
        let room_for_all = arrange(&missing, &mut busy, s.rounds, &mut found, &mut tries);
        if !room_for_all {
            // Only the last stage can run longer than the file says.
            if !last {
                continue;
            }
            found.clear();
            for (a, b) in &missing {
                let Some(r) = (s.rounds.0..=MOST_ROUNDS).find(|r| !busy[*a].contains(r) && !busy[*b].contains(r)) else { continue };
                busy[*a].insert(r);
                busy[*b].insert(r);
                found.push(((*a, *b), r));
            }
        }
        for ((a, b), round) in found {
            stage.rounds.1 = stage.rounds.1.max(round);
            games.push(Game { id: next(), stage: stage.id, group: g, round, room: None, seats: [a, b], teams: None, tiebreaker: false, if_needed: false });
        }
    }
}

fn pairs(n: usize) -> Vec<Pair> {
    (0..n).flat_map(|a| (a + 1..n).map(move |b| (a, b))).collect()
}

/// Find each pair a round when both are free. The pair with the fewest rounds left goes first.
fn arrange(left: &[Pair], busy: &mut [HashSet<u32>], rounds: (u32, u32), out: &mut Vec<(Pair, u32)>, tries: &mut u32) -> bool {
    *tries += 1;
    if *tries > 50_000 {
        return false;
    }
    let free = |busy: &[HashSet<u32>], &(a, b): &Pair| -> Vec<u32> {
        (rounds.0..=rounds.1).filter(|r| !busy[a].contains(r) && !busy[b].contains(r)).collect()
    };
    let Some(at) = (0..left.len()).min_by_key(|i| free(busy, &left[*i]).len()) else { return true };
    let (a, b) = left[at];
    let mut rest = left.to_vec();
    rest.remove(at);
    for r in free(busy, &(a, b)) {
        busy[a].insert(r);
        busy[b].insert(r);
        out.push(((a, b), r));
        if arrange(&rest, busy, rounds, out, tries) {
            return true;
        }
        out.pop();
        busy[a].remove(&r);
        busy[b].remove(&r);
    }
    false
}

/// The rooms the file names, and enough others for every game to have one.
fn rooms(games: &mut [Game], named: &HashMap<GameId, &str>, next: &mut impl FnMut() -> u32) -> Vec<Room> {
    let mut rooms: Vec<Room> = vec![];
    for g in games.iter_mut() {
        let Some(name) = named.get(&g.id) else { continue };
        let found = rooms.iter().find(|r| r.name.eq_ignore_ascii_case(name)).map(|r| r.id);
        g.room = Some(found.unwrap_or_else(|| {
            rooms.push(Room { id: next(), name: name.to_string(), closed: false });
            rooms[rooms.len() - 1].id
        }));
    }
    let mut number = 0;
    for i in 0..games.len() {
        if games[i].room.is_some() {
            continue;
        }
        let round = games[i].round;
        let taken = |id: RoomId| games.iter().any(|g| g.round == round && g.room == Some(id));
        let free = rooms.iter().find(|r| !taken(r.id)).map(|r| r.id);
        games[i].room = Some(free.unwrap_or_else(|| {
            let name = loop {
                number += 1;
                let name = format!("Room {number}");
                if !rooms.iter().any(|r| r.name == name) {
                    break name;
                }
            };
            rooms.push(Room { id: next(), name, closed: false });
            rooms[rooms.len() - 1].id
        }));
    }
    rooms
}
