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
        Event::SeatAdded { games, .. } => games.iter().map(|g| g.id).max(),
        Event::GameBegun { game, begun } => begun.teams.into_iter().chain([*game]).max(),
        Event::ResultStray { stray } => stray.teams.and_then(|t| t.into_iter().max()),
        Event::NumbersSkipped { to } => return *to,
        Event::DeskSet { part } => part.highest_id(),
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
            let old = t.team(team).map(|x| crate::desk::school_of(x).to_string());
            if let Some(x) = t.teams.iter_mut().find(|x| x.id == team) {
                (x.name, x.school, x.players, x.tags) = (name, school, players, tags);
                // Somebody really has that name after all.
                let has = |n: &str| x.players.iter().any(|p| p.name.eq_ignore_ascii_case(n));
                t.fixes.retain(|f| f.team != team || f.from.eq_ignore_ascii_case(&f.to) || !has(&f.from));
            }
            let new = t.team(team).map(|x| crate::desk::school_of(x).to_string());
            if let (Some(old), Some(new)) = (old, new) {
                if old != new && !t.teams.iter().any(|x| crate::desk::school_of(x) == old) {
                    crate::desk::rename_school(&mut t.desk, &old, &new);
                }
            }
        }
        Event::DetailsSet { details } => t.details = details,
        Event::PacketsSet { names, spare } => {
            t.packets = names;
            if let Some(spare) = spare {
                t.spare_packets = spare;
            }
        }
        Event::ReadingSet { game, reading } => {
            t.read.remove(&game);
            t.read.extend(reading.map(|r| (game, r)));
        }
        Event::PlayerFixed { fix } => fix_player(t, fix),
        Event::StoodIn { stage, group, stand_in } => {
            t.arranged = true;
            t.came_late.insert(stand_in.new, stand_in.round);
            if let Some(g) = t.stages.iter_mut().find(|s| s.id == stage).and_then(|s| s.groups.get_mut(group)) {
                g.stand_ins.push(stand_in);
            }
        }
        Event::SeatAdded { stage, group, slot, team, games } => {
            t.arranged = true;
            if let Some(team) = team {
                let next = (1..=t.last_round()).find(|r| !t.round_begun(*r));
                let first = games.iter().map(|g| g.round).min().or(next);
                t.came_late.insert(team, first.unwrap_or(u32::MAX));
            }
            if let Some(g) = t.stages.iter_mut().find(|s| s.id == stage).and_then(|s| s.groups.get_mut(group)) {
                g.slots.push(slot);
                if let (Some(teams), Some(team)) = (&mut g.teams, team) {
                    teams.push(team);
                }
            }
            t.games.extend(games);
        }
        Event::TimesSet { times } => t.times = times,
        Event::TieOrderSet { order } => t.tie_order = order,
        Event::TeamsOrdered { order } => {
            t.teams.sort_by_key(|x| order.iter().position(|id| *id == x.id).unwrap_or(usize::MAX));
        }
        Event::TeamRemoved { team } => {
            t.teams.retain(|x| x.id != team);
            t.desk.arrived.remove(&team);
        }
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
        Event::BreakSet { after_round, name, minutes } => {
            t.breaks.retain(|b| b.after_round != after_round);
            if let Some(name) = name {
                t.breaks.push(Break { after_round, name, minutes });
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
            // It is to be played after all, so a team that has taken over plays it.
            for s in t.stages.iter_mut().flat_map(|s| &mut s.groups).flat_map(|g| &mut g.stand_ins) {
                s.kept.retain(|g| *g != game);
            }
            t.held.retain(|h| h.game != game);
            t.results.remove(&game);
            t.protests.remove(&game);
            t.settled.remove(&game);
            t.placed.retain(|_, g| *g != game);
            t.again.insert(game);
        }
        Event::ProtestsSet { game, log, protests } => {
            let by_log = t.protests.entry(game).or_default();
            if protests.is_empty() {
                by_log.remove(&log);
            } else {
                by_log.insert(log, protests);
            }
            if by_log.is_empty() {
                t.protests.remove(&game);
            }
        }
        Event::ProtestsSettled { game, protests } => {
            t.protests.remove(&game);
            let ruled = t.settled.entry(game).or_default();
            for p in protests {
                if !ruled.contains(&p) {
                    ruled.push(p);
                }
            }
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
            t.protests.remove(&game);
            t.settled.remove(&game);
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
        Event::AwardsSet { awards } => t.awards = awards,
        Event::DeskSet { part } => crate::desk::apply(&mut t.desk, part),
    }
    t.deal_cards();
}

/// Put a player's name right on the team, in every score so far, and in any that still arrive with the old one.
fn fix_player(t: &mut Tournament, fix: NameFix) {
    if let Some(x) = t.teams.iter_mut().find(|x| x.id == fix.team) {
        let is = |p: &Player, name: &str| p.name.eq_ignore_ascii_case(name);
        let other = x.players.iter().position(|p| is(p, &fix.to) && !is(p, &fix.from));
        if let Some(at) = x.players.iter().position(|p| is(p, &fix.from)) {
            if let Some(other) = other {
                let old = x.players[at].clone();
                let kept = &mut x.players[other];
                if kept.grade.is_empty() {
                    kept.grade = old.grade;
                }
                if kept.tags.is_empty() {
                    kept.tags = old.tags;
                }
                x.players.remove(at);
            } else {
                x.players[at].name.clone_from(&fix.to);
            }
        }
    }
    let sides: std::collections::BTreeMap<GameId, [TeamId; 2]> =
        t.games.iter().filter_map(|g| Some((g.id, t.sides(g)?))).collect();
    for (game, result) in &mut t.results {
        if let Some(sides) = sides.get(game) {
            crate::fix::fix(result, *sides, &fix);
        }
    }
    for h in &mut t.held {
        if let Some(sides) = sides.get(&h.game) {
            crate::fix::fix(&mut h.result, *sides, &fix);
        }
    }
    for s in &mut t.strays {
        if let Some(sides) = s.teams {
            crate::fix::fix(&mut s.result, sides, &fix);
        }
    }
    t.fixes.push(fix);
}

fn forget_play(t: &mut Tournament) {
    t.started.clear();
    t.results.clear();
    t.held.clear();
    t.protests.clear();
    t.settled.clear();
    t.ties.clear();
    t.swaps.clear();
    t.arranged = false;
    t.again.clear();
    t.placed.clear();
    t.read.clear();
}

/// Remember which game a scoresheet's score went to, even if the director edits that score later.
fn place(t: &mut Tournament, game: GameId, result: &GameResult) {
    if let Source::Room { log } = &result.source {
        t.placed.insert(log.clone(), game);
    }
}
