//! Folding events into the tournament. Never refuses: whether something may happen was settled in `decide`.

use crate::command::Event;
use crate::model::*;

/// The first number not used by what this event made. Numbers are never used twice, even after an undo,
/// because a room may still be scoring a game that was undone.
pub fn next_id_after(event: &Event) -> u32 {
    let highest = match event {
        Event::TeamsAdded { teams } => teams.iter().map(|x| x.id).max(),
        Event::RoomsSet { rooms } => rooms.iter().map(|x| x.id).max(),
        Event::PlanSet { stages, games, .. } => stages.iter().map(|s| s.id).chain(games.iter().map(|g| g.id)).max(),
        _ => None,
    };
    highest.map_or(0, |id| id + 1)
}

pub fn apply(t: &mut Tournament, event: &Event) {
    t.next_id = t.next_id.max(next_id_after(event));
    match event.clone() {
        Event::Renamed { name } => t.name = name,
        Event::TeamsAdded { teams } => t.teams.extend(teams),
        Event::TeamChanged { team, name, school, players } => {
            if let Some(x) = t.teams.iter_mut().find(|x| x.id == team) {
                (x.name, x.school, x.players) = (name, school, players);
            }
        }
        Event::TeamsOrdered { order } => {
            t.teams.sort_by_key(|x| order.iter().position(|id| *id == x.id).unwrap_or(usize::MAX));
        }
        Event::TeamRemoved { team } => t.teams.retain(|x| x.id != team),
        Event::TeamDropped { team } => {
            if let Some(x) = t.teams.iter_mut().find(|x| x.id == team) {
                x.dropped = true;
            }
        }
        Event::RoomsSet { rooms } => {
            t.gone_rooms.append(&mut t.rooms);
            t.gone_rooms.retain(|old| !rooms.iter().any(|r| r.id == old.id));
            t.gone_rooms.sort_by_key(|r| r.id);
            t.rooms = rooms;
        }
        Event::RulesSet { rules } => t.rules = rules,
        Event::RoundsSet { count } => t.rounds_wanted = Some(count),
        Event::PlanSet { shape, stages, games } => {
            forget_play(t);
            (t.plan, t.stages, t.games) = (Some(shape), stages, games);
            let last = t.last_round();
            t.breaks.retain(|b| b.after_round < last);
        }
        Event::PlanCleared => {
            forget_play(t);
            (t.plan, t.stages, t.games) = (None, vec![], vec![]);
        }
        Event::BreakSet { after_round, name } => {
            t.breaks.retain(|b| b.after_round != after_round);
            if let Some(name) = name {
                t.breaks.push(Break { after_round, name });
                t.breaks.sort_by_key(|b| b.after_round);
            }
        }
        Event::RoundStarted { round } => {
            if !t.started.contains(&round) {
                t.started.push(round);
            }
        }
        Event::ResultSet { game, result } => {
            t.held.retain(|h| h.game != game);
            t.again.remove(&game);
            t.results.insert(game, result);
        }
        Event::ResultCleared { game } => {
            t.held.retain(|h| h.game != game);
            t.results.remove(&game);
            t.again.insert(game);
        }
        Event::ResultHeld { held } => {
            // A room's correction replaces its own score. Another device's score waits beside it.
            t.held.retain(|h| h.game != held.game || h.result.source != held.result.source);
            t.again.remove(&held.game);
            t.held.push(held);
        }
        Event::HeldDropped { game } => {
            t.held.retain(|h| h.game != game);
            if !t.results.contains_key(&game) {
                t.again.insert(game);
            }
        }
        Event::GameBegun { game, begun } => {
            t.begun.insert(game, begun);
        }
        Event::ResultStray { stray } => {
            t.strays.retain(|s| s.log != stray.log);
            t.strays.push(stray);
        }
        Event::StrayDropped { log } => t.strays.retain(|s| s.log != log),
        Event::BracketsSet { stage, groups } => {
            if let Some(s) = t.stages.iter_mut().find(|s| s.id == stage) {
                for (group, teams) in s.groups.iter_mut().zip(groups) {
                    group.teams = Some(teams);
                }
            }
        }
        Event::TieBroken { tie } => {
            // A group can have several separate ties, so only a decision about the same teams is replaced.
            let same = |x: &TieDecision| x.order.len() == tie.order.len() && x.order.iter().all(|id| tie.order.contains(id));
            t.ties.retain(|x| x.stage != tie.stage || x.group != tie.group || !same(x));
            t.ties.push(tie);
        }
        Event::GamesMoved { moves } => {
            for (game, room) in moves {
                if let Some(g) = t.games.iter_mut().find(|g| g.id == game) {
                    g.room = Some(room);
                }
            }
        }
    }
}

fn forget_play(t: &mut Tournament) {
    t.started.clear();
    t.results.clear();
    t.held.clear();
    t.ties.clear();
    t.again.clear();
}
