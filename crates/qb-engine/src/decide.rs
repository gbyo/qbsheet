//! Whether a command may happen, and what happens if it does.

use std::collections::HashSet;

use crate::apply::apply;
use crate::command::{Command, Event, Refusal};
use crate::model::*;
use crate::names::{parse_teams, school_of};
use crate::plan::{give_rooms, lay_out, offers, Shape};
use crate::view::suggested_rounds;

type Decision = Result<Vec<Event>, Refusal>;

pub fn decide(t: &Tournament, command: &Command) -> Decision {
    match command {
        Command::Rename { name } => {
            let name = name.trim();
            if name.is_empty() {
                return no("Give the tournament a name.");
            }
            ok(Event::Renamed { name: name.into() })
        }
        Command::AddTeams { text, force } => add_teams(t, text, *force),
        Command::SetTeam { team, name, players } => set_team(t, *team, name, players),
        Command::OrderTeams { order, force } => {
            let same: HashSet<_> = order.iter().collect();
            if order.len() != t.teams.len() || !t.teams.iter().all(|x| same.contains(&x.id)) {
                return no("The team list changed. Try again.");
            }
            new_schedule(t, *force)?;
            replan(t, Event::TeamsOrdered { order: order.clone() })
        }
        Command::RemoveTeam { team } => remove_team(t, *team),
        Command::SetRoomCount { count } => set_rooms(t, *count),
        Command::RenameRoom { room, name } => {
            let name = name.trim();
            if name.is_empty() {
                return no("Give the room a name.");
            }
            if t.rooms.iter().any(|r| r.id != *room && r.name.eq_ignore_ascii_case(name)) {
                return no(format!("There is already a room called {name}."));
            }
            let mut rooms = t.rooms.clone();
            let Some(found) = rooms.iter_mut().find(|r| r.id == *room) else { return no("That room is gone.") };
            found.name = name.into();
            ok(Event::RoomsSet { rooms })
        }
        Command::SetRounds { count } => {
            if !(1..=40).contains(count) {
                return no("Choose between 1 and 40 rounds.");
            }
            ok(Event::RoundsSet { count: *count })
        }
        Command::SetRules { rules, force } => {
            let sensible = (1..=100).contains(&rules.tossups)
                && (1..=12).contains(&rules.players)
                && rules.tossup > 0
                && rules.power.is_none_or(|p| p > rules.tossup)
                && rules.neg.is_none_or(|n| n < 0);
            if !sensible {
                return no("Those rules do not add up. A power is worth more than a tossup, and a neg takes points away.");
            }
            if t.in_play() && !force && t.rules != *rules {
                return Err(Refusal::ask_first(
                    "Games have started. They keep the old scoring. Only games that start after this use the change.",
                ));
            }
            ok(Event::RulesSet { rules: rules.clone() })
        }
        Command::RecordPlayers { team, players } => {
            let Some(x) = t.team(*team) else { return no("That team is not in this tournament.") };
            let mut all = x.players.clone();
            for p in players.iter().map(|p| p.trim()).filter(|p| !p.is_empty()) {
                if !all.iter().any(|a| a.eq_ignore_ascii_case(p)) {
                    all.push(p.into());
                }
            }
            if all == x.players {
                return Ok(vec![]);
            }
            ok(Event::TeamChanged { team: x.id, name: x.name.clone(), school: x.school.clone(), players: all })
        }
        Command::ChoosePlan { shape, force } => {
            if t.has_scores() {
                return no("Games have already been played. Changing the plan would throw their results away.");
            }
            new_schedule(t, *force)?;
            Ok(vec![plan_event(t, shape)?])
        }
        Command::SetBreak { after_round, name } => {
            if *after_round == 0 || *after_round >= t.last_round() {
                return no("A break goes between two rounds.");
            }
            let name = name.as_ref().map(|n| n.trim().to_string()).filter(|n| !n.is_empty());
            ok(Event::BreakSet { after_round: *after_round, name })
        }
        Command::StartRound { round } => start_round(t, *round),
        Command::EnterResult { game, points, outcome, force } => enter_result(t, *game, *points, *outcome, *force),
        Command::ClearResult { game, force } => {
            let g = find(t, *game)?;
            if t.built_on(g.stage) && !force {
                return later_games_depend(t, g);
            }
            ok(Event::ResultCleared { game: *game })
        }
        Command::RecordBegun { game, teams, rules } => {
            let begun = Begun { teams: *teams, rules: rules.clone() };
            Ok(if t.begun.get(game) == Some(&begun) { vec![] } else { vec![Event::GameBegun { game: *game, begun }] })
        }
        Command::RecordFinal { game, log, teams, points, tossups, protest, qbj } => {
            let result = GameResult {
                points: *points,
                outcome: Outcome::Played,
                source: Source::Room { log: log.clone() },
                tossups: *tossups,
                qbj: qbj.clone(),
            };
            record_final(t, *game, log, *teams, result, *protest)
        }
        Command::SettleHeld { game, take } => {
            let mut waiting = t.held.iter().filter(|h| h.game == *game).peekable();
            if waiting.peek().is_none() {
                return no("That result has already been dealt with.");
            }
            let Some(log) = take else { return ok(Event::HeldDropped { game: *game }) };
            match waiting.find(|h| h.result.source == Source::Room { log: log.clone() }) {
                Some(h) => ok(Event::ResultSet { game: *game, result: h.result.clone() }),
                None => no("That score has changed. Look again."),
            }
        }
        Command::PlaceStray { log, game } => {
            let Some(stray) = t.strays.iter().find(|s| s.log == *log) else {
                return no("That score has already been dealt with.");
            };
            let dropped = Event::StrayDropped { log: log.clone() };
            let Some(game) = game else { return ok(dropped) };
            match t.home_for(stray) {
                Some((g, flip)) if g.id == *game => {
                    let result = if flip { stray.result.clone().flipped() } else { stray.result.clone() };
                    Ok(vec![Event::ResultSet { game: *game, result }, dropped])
                }
                _ => no("That game already has a score."),
            }
        }
        Command::ConfirmBrackets { stage, groups } => confirm_brackets(t, *stage, groups),
        Command::BreakTie { stage, group, order } => {
            let known = crate::standings::table(t, *stage, *group).unwrap_or_default();
            if order.len() < 2 || !order.iter().all(|id| known.iter().any(|r| r.team == *id)) {
                return no("Those teams are not in that group.");
            }
            ok(Event::TieBroken { tie: TieDecision { stage: *stage, group: *group, order: order.clone() } })
        }
        Command::MoveGame { game, room } => move_game(t, *game, *room),
    }
}

fn no<T>(message: impl Into<String>) -> Result<T, Refusal> {
    Err(Refusal::new(message))
}
fn ok(event: Event) -> Decision {
    Ok(vec![event])
}
fn find(t: &Tournament, game: GameId) -> Result<&Game, Refusal> {
    t.game(game).ok_or_else(|| Refusal::new("That game is no longer on the schedule."))
}

fn plan_event(t: &Tournament, shape: &Shape) -> Result<Event, Refusal> {
    let teams: Vec<&Team> = t.teams.iter().filter(|x| !x.dropped).collect();
    if teams.len() < 2 {
        return no("Add at least two teams first.");
    }
    let ids: Vec<TeamId> = teams.iter().map(|x| x.id).collect();
    let schools: Vec<String> = teams.iter().map(|x| x.school.clone()).collect();
    let Some(mut built) = lay_out(shape, &ids, &schools, t.next_id) else {
        return no("That plan does not work with this many teams.");
    };
    if give_rooms(&mut built.games, &t.rooms).is_none() {
        let last = built.games.iter().map(|g| g.round).max().unwrap_or(0);
        let need = (1..=last).map(|r| built.games.iter().filter(|g| g.round == r).count()).max().unwrap_or(0);
        return no(format!("That plan needs {need} rooms and you have {}.", t.rooms.len()));
    }
    Ok(Event::PlanSet { shape: shape.clone(), stages: built.stages, games: built.games })
}

/// Making the schedule again takes every game off it, so ask first when any of them is being played.
fn new_schedule(t: &Tournament, force: bool) -> Result<(), Refusal> {
    if t.in_play() && !t.has_scores() && !force {
        return Err(Refusal::ask_first(
            "Games have started. This makes a new schedule without them. Director will ask you what to do with their scores.",
        ));
    }
    Ok(())
}

/// Teams or rooms changed before play: keep the same kind of plan if it still works, otherwise the best one.
fn replan(t: &Tournament, change: Event) -> Decision {
    let mut events = vec![change];
    let Some(shape) = &t.plan else { return Ok(events) };
    if t.has_scores() {
        return Ok(events);
    }
    let mut after = t.clone();
    apply(&mut after, &events[0]);
    let count = after.teams.iter().filter(|x| !x.dropped).count();
    let options = offers(count, after.rooms.len() as u32, after.rounds_wanted.unwrap_or_else(|| suggested_rounds(count)));
    let kind = std::mem::discriminant(shape);
    let next = options
        .iter()
        .find(|o| o.fits && o.shape == *shape)
        .or_else(|| options.iter().find(|o| o.fits && std::mem::discriminant(&o.shape) == kind))
        .or_else(|| options.iter().find(|o| o.fits));
    events.push(match next {
        Some(o) => plan_event(&after, &o.shape)?,
        None => Event::PlanCleared,
    });
    Ok(events)
}

const MAX_ROOMS: usize = 64;

fn add_teams(t: &Tournament, text: &str, force: bool) -> Decision {
    let parsed = parse_teams(text);
    if parsed.is_empty() {
        return no("Type or paste at least one team name.");
    }
    if t.has_scores() {
        return no("Games have already been played, so a new team cannot join the schedule.");
    }
    let mut seen: HashSet<String> = t.teams.iter().map(|x| x.name.to_lowercase()).collect();
    for (name, _) in &parsed {
        if !seen.insert(name.to_lowercase()) {
            return no(format!("{name} is on the list twice. Add a letter to tell the teams apart."));
        }
    }
    if t.teams.len() + parsed.len() > 128 {
        return no("QBSheet can run up to 128 teams.");
    }
    let teams = parsed
        .into_iter()
        .enumerate()
        .map(|(i, (name, players))| Team {
            id: t.next_id + i as u32,
            school: school_of(&name),
            name,
            players,
            dropped: false,
        })
        .collect::<Vec<_>>();
    new_schedule(t, force)?;
    // Until a plan is chosen, assume a room for every game unless the director has said otherwise.
    let (before, after) = (t.teams.len() / 2, (t.teams.len() + teams.len()) / 2);
    let next_id = t.next_id + teams.len() as u32;
    let mut events = replan(t, Event::TeamsAdded { teams })?;
    if t.plan.is_none() && t.rooms.len() == before && after <= MAX_ROOMS {
        events.push(Event::RoomsSet { rooms: numbered_rooms(t, t.rooms.clone(), after, next_id) });
    }
    Ok(events)
}

fn set_team(t: &Tournament, team: TeamId, name: &str, players: &[String]) -> Decision {
    let name = name.split_whitespace().collect::<Vec<_>>().join(" ");
    if name.is_empty() {
        return no("Give the team a name.");
    }
    if t.team(team).is_none() {
        return no("That team is gone.");
    }
    if t.teams.iter().any(|x| x.id != team && x.name.eq_ignore_ascii_case(&name)) {
        return no(format!("There is already a team called {name}."));
    }
    let players: Vec<String> = players.iter().map(|p| p.trim().to_string()).filter(|p| !p.is_empty()).collect();
    let mut seen = HashSet::new();
    if let Some(twice) = players.iter().find(|p| !seen.insert(p.to_lowercase())) {
        return no(format!("{twice} is listed twice. Add an initial to tell them apart."));
    }
    ok(Event::TeamChanged { team, school: school_of(&name), name, players })
}

fn remove_team(t: &Tournament, team: TeamId) -> Decision {
    let Some(found) = t.team(team) else { return no("That team is gone.") };
    if !t.in_play() {
        return replan(t, Event::TeamRemoved { team });
    }
    if found.dropped {
        return no(format!("{} has already left.", found.name));
    }
    ok(Event::TeamDropped { team })
}

fn set_rooms(t: &Tournament, count: u32) -> Decision {
    let count = count as usize;
    if !(1..=MAX_ROOMS).contains(&count) {
        return no(format!("Choose between 1 and {MAX_ROOMS} rooms."));
    }
    let mut rooms = t.rooms.clone();
    if count < rooms.len() {
        let gone: Vec<RoomId> = rooms.split_off(count).iter().map(|r| r.id).collect();
        if t.in_play() && t.games.iter().any(|g| g.room.is_some_and(|r| gone.contains(&r))) {
            return no("Games are scheduled in those rooms. Move them first.");
        }
    }
    let change = Event::RoomsSet { rooms: numbered_rooms(t, rooms, count, t.next_id) };
    // Once games have started, a new room is only somewhere to move one to.
    if t.in_play() { ok(change) } else { replan(t, change) }
}

/// Bring back rooms that were taken away, then add "Room 1", "Room 2" and so on until there are `count`.
fn numbered_rooms(t: &Tournament, mut rooms: Vec<Room>, count: usize, mut id: u32) -> Vec<Room> {
    for old in &t.gone_rooms {
        if rooms.len() < count && !rooms.iter().any(|r| r.name.eq_ignore_ascii_case(&old.name)) {
            rooms.push(old.clone());
        }
    }
    let mut number = 0;
    while rooms.len() < count {
        number += 1;
        let name = format!("Room {number}");
        if rooms.iter().any(|r| r.name == name) {
            continue;
        }
        rooms.push(Room { id, name });
        id += 1;
    }
    rooms
}

fn start_round(t: &Tournament, round: u32) -> Decision {
    let games: Vec<&Game> = t.games.iter().filter(|g| g.round == round).collect();
    if games.is_empty() {
        return no(format!("There is no round {round}."));
    }
    if t.started.contains(&round) {
        return Ok(vec![]);
    }
    if games.iter().any(|g| t.sides(g).is_none()) {
        return no("Confirm the brackets first, so this round knows who is playing.");
    }
    ok(Event::RoundStarted { round })
}

fn later_games_depend(t: &Tournament, g: &Game) -> Decision {
    let next = t.stages.iter().find(|s| s.groups.iter().any(|x| x.slots.iter().any(|slot| matches!(slot, Slot::Place { stage, .. } if *stage == g.stage))));
    let name = next.map_or("The next stage".to_string(), |s| format!("The {}", s.name.to_lowercase()));
    Err(Refusal::ask_first(format!(
        "{name} was filled in using this result. Changing it updates the standings but does not move any teams."
    )))
}

fn enter_result(t: &Tournament, game: GameId, points: [i32; 2], outcome: Outcome, force: bool) -> Decision {
    let g = find(t, game)?;
    if t.sides(g).is_none() {
        return no("This game does not have its teams yet.");
    }
    if points.iter().any(|p| !(-2000..=5000).contains(p)) {
        return no("Check the score. It is outside anything a real game reaches.");
    }
    let points = if outcome == Outcome::Played { points } else { [0, 0] };
    let result = GameResult { points, outcome, source: Source::Director, tossups: None, qbj: None };
    if let Some(old) = t.results.get(&game) {
        if old.agrees_with(&result) {
            let held = t.held.iter().any(|h| h.game == game);
            return Ok(if held { vec![Event::HeldDropped { game }] } else { vec![] });
        }
        if t.built_on(g.stage) && !force {
            return later_games_depend(t, g);
        }
    }
    ok(Event::ResultSet { game, result })
}

/// Where a room's final belongs: its own game, or the one the director placed it in before.
fn place_of<'a>(t: &'a Tournament, game: GameId, log: &str, teams: Option<[TeamId; 2]>) -> Option<(&'a Game, bool)> {
    let own = t.game(game).filter(|g| t.sides(g).is_some_and(|s| teams.is_none_or(|x| x == s)));
    if let Some(g) = own {
        return Some((g, false));
    }
    let source = Source::Room { log: log.into() };
    let g = t.results.iter().find(|(_, r)| r.source == source).and_then(|(id, _)| t.game(*id))?;
    match (t.sides(g)?, teams?) {
        (s, x) if s == x => Some((g, false)),
        ([a, b], x) if x == [b, a] => Some((g, true)),
        _ => None,
    }
}

/// Who played, for a game that is not on the schedule: by team, or else as the box score names them.
fn names_of(t: &Tournament, teams: Option<[TeamId; 2]>, result: &GameResult) -> [String; 2] {
    [0, 1].map(|i| {
        let known = teams.and_then(|x| t.team(x[i])).map(|x| x.name.clone());
        let written = || Some(result.qbj.as_ref()?.pointer(&format!("/match_teams/{i}/team/name"))?.as_str()?.to_string());
        known.or_else(written).unwrap_or_else(|| "Unknown team".into())
    })
}

/// A room says its game is over. Accept it unless a person needs to look.
fn record_final(
    t: &Tournament,
    game: GameId,
    log: &str,
    teams: Option<[TeamId; 2]>,
    result: GameResult,
    protest: bool,
) -> Decision {
    let Some((g, flip)) = place_of(t, game, log, teams) else {
        let stray = Stray { log: log.into(), teams, names: names_of(t, teams, &result), protest, result };
        return Ok(if t.strays.contains(&stray) { vec![] } else { vec![Event::ResultStray { stray }] });
    };
    let game = g.id;
    let result = if flip { result.flipped() } else { result };
    let hold = |reason| ok(Event::ResultHeld { held: Held { game, reason, result: result.clone() } });
    if let Some(old) = t.results.get(&game) {
        if *old == result {
            return Ok(vec![]);
        }
        let agrees = old.agrees_with(&result);
        let correction = old.source == result.source;
        if !agrees && !correction {
            return hold(HoldReason::Conflict);
        }
        if !agrees && t.built_on(g.stage) {
            return hold(HoldReason::LateChange);
        }
        if agrees && !correction && old.qbj.is_some() {
            // A second device agrees. Keep the first box score.
            return Ok(vec![]);
        }
    }
    // Another device's score is already waiting for a person, so this one waits beside it.
    let mut rivals = t.held.iter().filter(|h| h.game == game && h.result.source != result.source).peekable();
    if rivals.peek().is_some() {
        return if rivals.any(|h| h.result.agrees_with(&result)) { Ok(vec![]) } else { hold(HoldReason::Conflict) };
    }
    if protest {
        return hold(HoldReason::Protest);
    }
    if result.winner().is_none() {
        return hold(HoldReason::Tied);
    }
    ok(Event::ResultSet { game, result })
}

fn confirm_brackets(t: &Tournament, stage: StageId, groups: &[Vec<TeamId>]) -> Decision {
    let Some(s) = t.stage(stage) else { return no("That stage is gone.") };
    let set = s.groups.iter().any(|g| g.teams.is_some());
    if t.games.iter().any(|g| g.stage == stage && (t.results.contains_key(&g.id) || set && t.begun.contains_key(&g.id))) {
        return no("Games in these brackets have already started.");
    }
    for from in s.groups.iter().flat_map(|g| &g.slots) {
        if let Slot::Place { stage: from, .. } = from {
            if !t.stage_done(*from) {
                return no("Some games before this are still open.");
            }
        }
    }
    let shape_ok = groups.len() == s.groups.len() && groups.iter().zip(&s.groups).all(|(a, b)| a.len() == b.slots.len());
    let mut seen = HashSet::new();
    let teams_ok = groups.iter().flatten().all(|id| t.team(*id).is_some() && seen.insert(*id));
    if !shape_ok || !teams_ok {
        return no("Every place needs a different team.");
    }
    ok(Event::BracketsSet { stage, groups: groups.to_vec() })
}

fn move_game(t: &Tournament, game: GameId, room: RoomId) -> Decision {
    let g = find(t, game)?;
    if t.room(room).is_none() {
        return no("That room is gone.");
    }
    if t.results.contains_key(&game) {
        return no("This game is already over.");
    }
    let mut moves = vec![(game, room)];
    if let Some(other) = t.games.iter().find(|x| x.round == g.round && x.id != game && x.room == Some(room)) {
        if t.results.contains_key(&other.id) {
            // That room is free again.
        } else if let Some(old) = g.room {
            moves.push((other.id, old));
        }
    }
    ok(Event::GamesMoved { moves })
}
