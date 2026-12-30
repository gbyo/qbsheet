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
        // A room may send numbers this file has never made, if the file is an older copy.
        Event::GameAdded { game } => Some(game.id),
        Event::GameBegun { game, begun } => begun.teams.into_iter().chain([*game]).max(),
        Event::ResultStray { stray } => stray.teams.and_then(|t| t.into_iter().max()),
        Event::NumbersSkipped { to } => return *to,
        _ => None,
    };
    highest.map_or(0, |id| id.saturating_add(1))
}

pub fn apply(t: &mut Tournament, event: &Event) {
    t.next_id = t.next_id.max(next_id_after(event));
    match event.clone() {
        Event::Renamed { name } => t.name = name,
        Event::TeamsAdded { teams } => t.teams.extend(teams),
        Event::TeamChanged { team, name, school, players, tags } => {
            if let Some(x) = t.teams.iter_mut().find(|x| x.id == team) {
                (x.name, x.school, x.players, x.tags) = (name, school, players, tags);
            }
        }
        Event::DetailsSet { details } => t.details = details,
        Event::PacketsSet { names } => t.packets = names,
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
            // A file's schedule cannot be made again, so losing it is asked about too.
            t.arranged = shape == crate::plan::Shape::File;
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
            place(t, game, &result);
            // A file nobody vouches for that says something else is still a question. One the director typed answers it.
            t.held.retain(|h| {
                h.game != game
                    || (h.reason.is_imported()
                        && result.source != Source::Director
                        && h.result.source != result.source
                        && (!h.result.agrees_with(&result) || result.changes_stats(&h.result)))
            });
            t.again.remove(&game);
            t.results.insert(game, result);
        }
        Event::ResultCleared { game } => {
            t.held.retain(|h| h.game != game);
            t.results.remove(&game);
            t.placed.retain(|_, g| *g != game);
            t.again.insert(game);
        }
        Event::ResultHeld { held } => {
            // A room's correction replaces its own score. Another device's score waits beside it.
            t.held.retain(|h| h.game != held.game || h.result.source != held.result.source);
            // A file nobody vouches for says nothing about where a room's scoresheet belongs.
            if !held.reason.is_imported() {
                t.again.remove(&held.game);
                place(t, held.game, &held.result);
            }
            t.held.push(held);
        }
        Event::HeldDropped { game } => {
            // Turning down a room's own score means the game needs another. Turning down a stray file does not.
            let from_room = t.held.iter().any(|h| h.game == game && !h.reason.is_imported());
            t.held.retain(|h| h.game != game);
            if from_room && !t.results.contains_key(&game) {
                t.placed.retain(|_, g| *g != game);
                t.again.insert(game);
            }
        }
        Event::HeldRefused { game, log } => {
            let source = Source::Room { log };
            let ours = |h: &Held| h.game == game && !h.reason.is_imported();
            // Turning down a room's own score means the game needs another, whatever files still wait.
            let from_room = t.held.iter().any(|h| ours(h) && h.result.source == source);
            t.held.retain(|h| h.game != game || h.result.source != source);
            if from_room && !t.results.contains_key(&game) && !t.held.iter().any(ours) {
                t.placed.retain(|_, g| *g != game);
                t.again.insert(game);
            }
        }
        Event::HeldWithdrawn { game, log } => {
            let source = Source::Room { log };
            t.held.retain(|h| h.game != game || h.result.source != source);
        }
        Event::NumbersSkipped { .. } => {}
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
            // Teams traded into games that no longer have those teams. A game between two groups has no seats.
            for g in t.games.iter_mut().filter(|g| g.stage == stage && g.seats[0] != g.seats[1] && !g.tiebreaker) {
                g.teams = None;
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
        Event::GameAdded { game } => {
            t.arranged = true;
            if let Some(s) = t.stages.iter_mut().find(|s| s.id == game.stage) {
                s.rounds.1 = s.rounds.1.max(game.round);
            }
            t.games.push(game);
        }
        Event::GameRemoved { game } => {
            t.arranged = true;
            t.games.retain(|g| g.id != game);
            t.again.remove(&game);
        }
        Event::RoundChanged { game, round, room } => {
            t.arranged = true;
            if let Some(g) = t.games.iter_mut().find(|g| g.id == game) {
                (g.round, g.room) = (round, Some(room));
                if let Some(s) = t.stages.iter_mut().find(|s| s.id == g.stage) {
                    s.rounds.1 = s.rounds.1.max(round);
                }
            }
        }
        Event::TeamsTraded { games } => {
            t.arranged = true;
            for (game, teams) in games {
                if let Some(g) = t.games.iter_mut().find(|g| g.id == game) {
                    g.teams = Some(teams);
                }
            }
        }
        Event::SwapsSet { swaps } => t.swaps = swaps,
    }
    t.deal_cards();
}

fn forget_play(t: &mut Tournament) {
    t.started.clear();
    t.results.clear();
    t.held.clear();
    t.ties.clear();
    t.swaps.clear();
    t.arranged = false;
    t.again.clear();
    t.placed.clear();
}

/// Remember which game a scoresheet's score went to, even if the director edits that score later.
fn place(t: &mut Tournament, game: GameId, result: &GameResult) {
    if let Source::Room { log } = &result.source {
        t.placed.insert(log.clone(), game);
    }
}
