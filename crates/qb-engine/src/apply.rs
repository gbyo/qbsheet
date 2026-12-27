//! Folding events into the tournament. Never refuses: whether something may happen was settled in `decide`.

use crate::command::Event;
use crate::model::*;

pub fn apply(t: &mut Tournament, event: &Event) {
    match event.clone() {
        Event::Renamed { name } => t.name = name,
        Event::TeamsAdded { teams } => {
            t.next_id = teams.iter().map(|x| x.id + 1).max().unwrap_or(0).max(t.next_id);
            t.teams.extend(teams);
        }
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
            t.next_id = rooms.iter().map(|x| x.id + 1).max().unwrap_or(0).max(t.next_id);
            t.rooms = rooms;
        }
        Event::RulesSet { rules } => t.rules = rules,
        Event::RoundsSet { count } => t.rounds_wanted = Some(count),
        Event::PlanSet { shape, stages, games } => {
            let highest = stages.iter().map(|s| s.id).chain(games.iter().map(|g| g.id)).max().unwrap_or(0);
            t.next_id = t.next_id.max(highest + 1);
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
            // A different score from somewhere else is still a question. One the director typed answers it.
            t.held.retain(|h| {
                h.game != game
                    || (result.source != Source::Director && h.result.source != result.source && !h.result.agrees_with(&result))
            });
            t.results.insert(game, result);
        }
        Event::ResultCleared { game } => {
            t.held.retain(|h| h.game != game);
            t.results.remove(&game);
        }
        Event::ResultHeld { held } => {
            t.held.retain(|h| h.game != held.game || h.result.source != held.result.source);
            t.held.push(held);
        }
        Event::HeldDropped { game, source } => {
            t.held.retain(|h| h.game != game || source.as_ref().is_some_and(|s| *s != h.result.source));
        }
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
    t.deal_cards();
}

fn forget_play(t: &mut Tournament) {
    t.started.clear();
    t.results.clear();
    t.held.clear();
    t.ties.clear();
}
