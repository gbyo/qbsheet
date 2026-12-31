//! Whether a command may happen, and what happens if it does.

use std::collections::HashSet;

use crate::apply::apply;
use crate::day::{self, NewDay};
use crate::command::{Command, Event, NewTeam, Refusal, WantedDivision};
use crate::late::{self, LatePlace, LateSpot};
use crate::model::*;
use crate::names::{parse_teams, school_of};
use crate::sheet::Scoresheet;
use crate::plan::{check, give_rooms, lay_out, offers, Shape};
use crate::view::{finishing_order, side_names, suggested_rounds};

type Decision = Result<Vec<Event>, Refusal>;

pub fn decide(t: &Tournament, command: &Command) -> Decision {
    match command {
        Command::Desk { change } => crate::desk::decide(t, change),
        Command::Rename { name } => {
            let name = name.trim();
            if name.is_empty() {
                return no("Give the tournament a name.");
            }
            ok(Event::Renamed { name: name.into() })
        }
        Command::AddTeams { text, division, force } => add_teams(t, text, *division, *force),
        Command::SetDivisions { divisions, force } => set_divisions(t, divisions, *force),
        Command::AssignTeams { teams, division, order, force } => assign_teams(t, teams, *division, order.as_deref(), *force),
        Command::SetTeam { team, name, players, tags, fixed } => set_team(t, *team, name, players, tags, fixed),
        Command::JoinLate { name, players, place } => join_late(t, name, players, place),
        Command::ImportTeams { teams, rules, details, day: Some(day), .. } => open_day(t, teams, rules.as_ref(), details.as_ref(), day),
        Command::ImportTeams { teams, rules, details, day: None, force } => {
            import_teams(t, teams, rules.as_ref(), details.as_ref(), *force)
        }
        Command::SetDetails { details } => ok(Event::DetailsSet { details: details.clone() }),
        Command::SetPackets { division, names, spare } => {
            known_division(t, *division)?;
            let tidy = |n: &String| -> String { n.trim().chars().take(60).collect() };
            let mut names: Vec<String> = names.iter().map(tidy).collect();
            let spare: Option<Vec<String>> =
                spare.as_ref().map(|s| s.iter().map(tidy).filter(|n| !n.is_empty()).take(MAX_ROUNDS as usize).collect());
            names.truncate(MAX_ROUNDS as usize);
            while names.last().is_some_and(String::is_empty) {
                names.pop();
            }
            let mut seen = HashSet::new();
            if let Some(twice) = names.iter().find(|n| !n.is_empty() && !seen.insert(n.to_lowercase())) {
                return no(format!("{twice} is on two rounds. Teams would hear the same questions twice."));
            }
            // Another division may read the same set, but nobody anywhere may hear a spare.
            for other in t.divisions.iter().filter(|d| Some(d.id) != *division) {
                seen.extend(other.packets.iter().filter(|n| !n.is_empty()).map(|n| n.to_lowercase()));
            }
            if let Some(twice) = spare.iter().flatten().find(|n| !seen.insert(n.to_lowercase())) {
                return no(format!("{twice} is a spare and is also used somewhere else. A spare has to be one nobody will hear."));
            }
            ok(Event::PacketsSet { division: *division, names, spare })
        }
        Command::OrderTeams { order, force } => {
            whole_list(t, order)?;
            let place = |id: TeamId| order.iter().position(|x| *x == id);
            let moved = |d: &Option<DivisionId>| {
                let places: Vec<_> = t.teams.iter().filter(|x| x.division == *d).map(|x| place(x.id)).collect();
                d.is_none() || !places.is_sorted()
            };
            let which: Vec<_> = t.fields().into_iter().filter(moved).collect();
            new_schedule(t, &which, *force)?;
            replan(t, vec![Event::TeamsOrdered { order: order.clone() }], &which)
        }
        Command::RemoveTeam { team, force } => remove_team(t, *team, *force),
        Command::ChangeGame { game, teams, round, room, force } => change_game(t, *game, *teams, *round, *room, *force),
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
        Command::CloseRoom { room, closed, force } => close_room(t, *room, *closed, *force),
        Command::SetRounds { division, count } => {
            known_division(t, *division)?;
            if !(1..=MAX_ROUNDS).contains(count) {
                return no(format!("Choose between 1 and {MAX_ROUNDS} rounds."));
            }
            ok(Event::RoundsSet { division: *division, count: *count })
        }
        Command::SetRules { rules, force } => {
            let rules = &rules.settled();
            if let Some(why) = odd_parts(rules) {
                return no(why);
            }
            let sensible = (1..=100).contains(&rules.tossups)
                && (1..=12).contains(&rules.players)
                && rules.tossup > 0
                && rules.power.is_none_or(|p| p > rules.tossup)
                && rules.super_power.is_none_or(|s| rules.power.is_some_and(|p| s > p))
                && rules.neg.is_none_or(|n| n < 0)
                && (1..=10).contains(&rules.bonus_parts)
                && rules.bonus_part > 0
                && rules.bonus_total.is_none_or(|b| b > 0 && b % rules.bonus_part == 0)
                && rules.values().windows(2).all(|two| two[0] != two[1])
                && (1..=10).contains(&rules.values().len())
                && (1..=20).contains(&rules.overtime);
            if !sensible {
                return no("Those rules do not add up. A power is worth more than a tossup, a neg takes points away, and no two answers are worth the same.");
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
            for p in players.iter().map(|p| t.right_name(*team, p)).filter(|p| !p.is_empty()) {
                if !all.iter().any(|a| a.name.eq_ignore_ascii_case(&p)) {
                    all.push(Player::named(p));
                }
            }
            if all == x.players {
                return Ok(vec![]);
            }
            ok(Event::TeamChanged { team: x.id, name: x.name.clone(), school: x.school.clone(), players: all, tags: x.tags.clone() })
        }
        Command::ChoosePlan { division, shape, force } => {
            known_division(t, *division)?;
            if t.has_scores() {
                return no("Games have already been played. Changing the plan would throw their results away.");
            }
            new_schedule(t, &[*division], *force)?;
            Ok(vec![plan_event(t, *division, shape)?])
        }
        Command::SetTimes { times } => {
            let day = 24 * 60;
            let real = times.start.is_none_or(|s| s < day)
                && (times.start.is_none() || (1..=600).contains(&times.each))
                && times.fixed.iter().all(|(r, at)| (1..=MAX_ROUNDS).contains(r) && *at < day);
            if !real {
                return no("Give the first round a start time, and say how many minutes each round takes.");
            }
            Ok(if *times == t.times { vec![] } else { vec![Event::TimesSet { times: times.clone() }] })
        }
        Command::SetTieOrder { order } => {
            let mut seen = HashSet::new();
            if order.iter().any(|s| !seen.insert(*s)) {
                return no("Each way to settle a tie can be used once.");
            }
            Ok(if *order == t.tie_order { vec![] } else { vec![Event::TieOrderSet { order: order.clone() }] })
        }
        Command::SetReading { game, reading, force } => set_reading(t, *game, reading.as_ref(), *force),
        Command::SetBreak { after_round, name, minutes } => {
            if *after_round == 0 || *after_round >= t.last_round() {
                return no("A break goes between two rounds.");
            }
            let name = name.as_ref().map(|n| n.trim().to_string()).filter(|n| !n.is_empty());
            ok(Event::BreakSet { after_round: *after_round, name, minutes: (*minutes).min(600) })
        }
        Command::StartRound { round } => start_round(t, *round),
        Command::EnterResult { game, points, outcome, sheet, settles, force } => {
            let mut events = enter_result(t, *game, *points, *outcome, sheet.as_ref(), *force)?;
            if *settles && t.protests.contains_key(game) {
                events.push(Event::ProtestsSettled { game: *game, protests: protests_in(t, *game) });
            }
            Ok(events)
        }
        Command::ClearResult { game, force } => {
            let g = find(t, *game)?;
            if t.relied_on(g) && !force {
                return later_games_depend(t, g);
            }
            ok(Event::ResultCleared { game: *game })
        }
        Command::RecordBegun { game, teams, rules } => {
            let begun = Begun { teams: *teams, rules: rules.clone() };
            Ok(if t.begun.get(game) == Some(&begun) { vec![] } else { vec![Event::GameBegun { game: *game, begun }] })
        }
        Command::RecordFinal { game, log, teams, points, tossups, protest, protests, qbj } => {
            let result = GameResult {
                points: *points,
                outcome: Outcome::Played,
                source: Source::Room { log: log.clone() },
                tossups: *tossups,
                qbj: qbj.clone(),
            };
            if !real(result.points) {
                return no("Its score is outside anything a real game reaches.");
            }
            record_final(t, *game, log, *teams, bounded(forfeited(result)), open_protests(*protest, protests))
        }
        Command::RecordImport { game, log, points, tossups, protest, protests, qbj, why } => {
            let source = Source::Room { log: log.clone() };
            let result =
                GameResult { points: *points, outcome: Outcome::Played, source, tossups: *tossups, qbj: qbj.clone() };
            record_import(t, *game, bounded(forfeited(result)), open_protests(*protest, protests), *why)
        }
        Command::SettleHeld { game, take, settled } => {
            let mut waiting = t.held.iter().filter(|h| h.game == *game).peekable();
            if waiting.peek().is_none() {
                return no("That result has already been dealt with.");
            }
            let Some(log) = take else { return ok(Event::HeldDropped { game: *game }) };
            match waiting.find(|h| h.result.source == Source::Room { log: log.clone() }) {
                Some(h) => {
                    let mut events = vec![Event::ResultSet { game: *game, result: h.result.clone() }, Event::HeldDropped { game: *game }];
                    let open = unsettled(t, *game, open_protests(h.protest, &h.protests));
                    if *settled {
                        let ruled: Vec<Protest> = protests_in(t, *game).into_iter().chain(open).collect();
                        if !ruled.is_empty() {
                            events.push(Event::ProtestsSettled { game: *game, protests: ruled });
                        }
                    } else {
                        events.extend(protests_now(t, *game, log, open));
                    }
                    Ok(events)
                }
                None => no("That score has changed. Look again."),
            }
        }
        Command::SettleProtest { game } => {
            if !t.protests.contains_key(game) {
                return no("That protest has already been settled.");
            }
            ok(Event::ProtestsSettled { game: *game, protests: protests_in(t, *game) })
        }
        Command::RefuseHeld { game, log } => {
            let source = Source::Room { log: log.clone() };
            if !t.held.iter().any(|h| h.game == *game && h.result.source == source) {
                return no("That result has already been dealt with.");
            }
            ok(Event::HeldRefused { game: *game, log: log.clone() })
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
                    let result = t.sides(g).map_or_else(|| result.clone(), |s| t.with_right_names(s, result.clone()));
                    let open = open_protests(stray.protest, &stray.protests);
                    let open = if flip { flip_protests(open) } else { open };
                    let mut events = vec![Event::ResultSet { game: *game, result }, dropped];
                    events.extend(protests_now(t, *game, log, unsettled(t, *game, open)));
                    Ok(events)
                }
                _ => no("That game already has a score."),
            }
        }
        Command::SkipNumbers => ok(Event::NumbersSkipped { to: t.next_id.saturating_add(SKIPPED_NUMBERS) }),
        Command::ConfirmBrackets { stage, groups } => confirm_brackets(t, *stage, groups),
        Command::BreakTie { stage, group, order } => {
            // Teams level for a wild card come from several groups, filed under a number past the last one.
            let Some(s) = t.stage(*stage) else { return no("That stage is gone.") };
            let from = if *group < s.groups.len() { &s.groups[*group..=*group] } else { &s.groups[..] };
            let known = |id: &TeamId| from.iter().any(|g| g.has(*id));
            if order.len() < 2 || !order.iter().all(known) {
                return no("Those teams are not in that group.");
            }
            ok(Event::TieBroken { tie: TieDecision { stage: *stage, group: *group, order: order.clone() } })
        }
        Command::MoveGame { game, room } => move_game(t, *game, *room),
        Command::AddGame { round, teams, room, tiebreaker, force } => add_game(t, *round, *teams, *room, *tiebreaker, *force),
        Command::RemoveGame { game, force } => {
            let g = not_played(t, *game, *force)?;
            ok(Event::GameRemoved { game: g.id })
        }
        Command::MoveRound { game, round, force } => move_round(t, *game, *round, *force),
        Command::TradeTeams { round, teams, force } => trade_teams(t, *round, *teams, *force),
        Command::SetSwaps { swaps } => {
            if swaps.iter().any(|s| s.teams[0] == s.teams[1] || s.teams.iter().any(|x| t.team(*x).is_none())) {
                return no("Choose two different teams.");
            }
            for s in swaps {
                same_division(t, s.teams)?;
            }
            let tidy = |s: &PlaceSwap| PlaceSwap { reason: s.reason.trim().to_string(), ..s.clone() };
            let swaps: Vec<PlaceSwap> = swaps.iter().map(tidy).collect();
            if swaps.iter().any(|s| s.reason.is_empty()) {
                return no("Say why, so the reports can show it.");
            }
            Ok(if swaps == t.swaps { vec![] } else { vec![Event::SwapsSet { swaps }] })
        }
        Command::SetAwards { awards } => {
            if awards.teams > 50 || awards.players > 100 || awards.least_heard > 100 {
                return no("Choose up to 50 places and 100 players, and a share of tossups up to 100%.");
            }
            Ok(if *awards == t.awards { vec![] } else { vec![Event::AwardsSet { awards: awards.clone() }] })
        }
    }
}

/// The largest score Scorer accepts. Rules beyond its limits would save, and then no room could start.
const MOST_POINTS: i64 = 1_000_000_000;

/// What is wrong with the parts of a game, in words the director can act on.
fn odd_parts(rules: &Rules) -> Option<String> {
    if rules.halves && rules.tossups < 2 {
        return Some("A game needs at least two tossups to have a halftime.".into());
    }
    if rules.timeouts > 20
        || rules.overtime_first_to.is_some_and(|n| !(1..=20).contains(&n))
        || rules.ends_above.is_some_and(|n| !(1..=MOST_POINTS).contains(&i64::from(n)))
    {
        return Some("Check the timeouts, overtime and winning score.".into());
    }
    if rules.bonus_limit.is_some_and(|n| n > 10_000) {
        return Some("A game can end after up to 10,000 bonuses.".into());
    }
    let bonus = rules.bonus_total.map_or(i64::from(rules.bonus_part) * i64::from(rules.bonus_parts), i64::from);
    if bonus > MOST_POINTS || rules.values().iter().any(|v| i64::from(*v).abs() > MOST_POINTS) {
        return Some("Those point values are more than a room can score.".into());
    }
    if rules.parts.is_empty() {
        return None;
    }
    if rules.timed {
        return Some("A game played in parts ends after its last part, so it cannot run on a clock.".into());
    }
    if rules.parts.len() > 20 {
        return Some("A game can have up to 20 parts.".into());
    }
    if rules.tossups == 0 {
        return Some("Add at least one part with tossups. Overtime uses them too.".into());
    }
    let mut seen = HashSet::new();
    for p in &rules.parts {
        match p {
            Part::Tossups { count, .. } if !(1..=100).contains(count) => return Some("A part needs between 1 and 100 tossups.".into()),
            Part::Tossups { .. } => {}
            Part::Turns { name, each, answers, points, sweep, seconds, .. } => {
                if name.trim().is_empty() {
                    return Some("Give every part a name. Scorekeepers see it.".into());
                }
                if !(1..=40).contains(each)
                    || !(1..=60).contains(answers)
                    || !(1..=500).contains(points)
                    || !(0..=1000).contains(sweep)
                    || seconds.is_some_and(|s| !(1..=86_400).contains(&s))
                {
                    return Some(format!("Check the numbers for {}.", name.trim()));
                }
                seen.insert(name.trim().to_lowercase());
            }
        }
    }
    None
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

/// Divisions keep some things for themselves, so a command about those has to say which one.
fn known_division(t: &Tournament, division: Option<DivisionId>) -> Result<(), Refusal> {
    if t.fields().contains(&division) { Ok(()) } else { no("The divisions changed. Try again.") }
}

fn same_division(t: &Tournament, teams: [TeamId; 2]) -> Result<(), Refusal> {
    let [a, b] = teams.map(|id| t.team(id).and_then(|x| x.division));
    if a == b { Ok(()) } else { no("Those teams are in different divisions, which do not play each other.") }
}

const MAX_DIVISIONS: usize = 8;

/// A division's name as it is kept, however it was typed. Compare names only after this.
fn division_name(typed: &str) -> String {
    typed.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(40).collect()
}

fn set_divisions(t: &Tournament, wanted: &[WantedDivision], force: bool) -> Decision {
    let mut id = t.next_id;
    let mut list = vec![];
    for d in wanted {
        if d.id.is_some_and(|id| t.division(id).is_none()) {
            return no("The divisions changed. Try again.");
        }
        let name = division_name(&d.name);
        if name.is_empty() {
            return no("Give every division a name.");
        }
        if list.iter().any(|x: &DivisionName| x.name.to_lowercase() == name.to_lowercase() || Some(x.id) == d.id) {
            return no(format!("There are two divisions called {name}."));
        }
        let new = d.id.unwrap_or_else(|| {
            id += 1;
            id - 1
        });
        list.push(DivisionName { id: new, name });
    }
    if list.len() > MAX_DIVISIONS {
        return no(format!("A tournament can have up to {MAX_DIVISIONS} divisions."));
    }
    if t.divisions.is_empty() && list.len() < 2 {
        return no("Name at least two divisions.");
    }
    let now: Vec<DivisionName> = t.divisions.iter().map(|d| DivisionName { id: d.id, name: d.name.clone() }).collect();
    let gone: Vec<DivisionId> = now.iter().map(|d| d.id).filter(|id| !list.iter().any(|d| d.id == *id)).collect();
    let home = list.first().or(now.first()).map(|d| d.id);
    // Where a team is once the divisions have changed, before any are moved: with the first one if it had none.
    let place = |x: &Team| x.division.filter(|d| !gone.contains(d)).or(home);
    let mut moves = vec![];
    let mut changed: Vec<Option<DivisionId>> = vec![];
    if list.len() > 1 {
        for (d, new) in wanted.iter().zip(&list) {
            let moving: Vec<&Team> = t.teams.iter().filter(|x| d.teams.contains(&x.id) && place(x) != Some(new.id)).collect();
            if !moving.is_empty() {
                changed.push(Some(new.id));
                changed.extend(moving.iter().map(|x| place(x)));
                moves.push(Event::TeamsAssigned { teams: moving.iter().map(|x| x.id).collect(), division: new.id });
            }
        }
    }
    if list == now && moves.is_empty() {
        return Ok(vec![]);
    }
    let same = list.len() == now.len() && gone.is_empty();
    if t.in_play() && !same {
        return no("Rounds have started, so divisions can no longer be added or removed.");
    }
    // Teams of a division that goes away join the first one, which then needs a new schedule.
    if t.teams.iter().any(|x| x.division.is_some_and(|d| gone.contains(&d))) {
        changed.push(home);
    }
    if !gone.is_empty() || !changed.is_empty() {
        let mut asking = changed.clone();
        asking.extend(gone.iter().map(|d| Some(*d)));
        new_schedule(t, &asking, force)?;
    }
    if list.len() < 2 {
        changed.iter_mut().for_each(|d| *d = None);
    }
    changed.sort_unstable();
    changed.dedup();
    let mut change = if list == now { vec![] } else { vec![Event::DivisionsSet { divisions: list }] };
    change.extend(moves);
    replan(t, change, &changed)
}

fn assign_teams(t: &Tournament, teams: &[TeamId], division: DivisionId, order: Option<&[TeamId]>, force: bool) -> Decision {
    if t.division(division).is_none() || teams.iter().any(|id| t.team(*id).is_none()) {
        return no("The divisions changed. Try again.");
    }
    if let Some(order) = order {
        whole_list(t, order)?;
    }
    let moving: Vec<&Team> = t.teams.iter().filter(|x| teams.contains(&x.id) && x.division != Some(division)).collect();
    if moving.is_empty() {
        return Ok(vec![]);
    }
    let changes = |d: &Option<DivisionId>| *d == Some(division) || moving.iter().any(|x| x.division == *d);
    let which: Vec<_> = t.fields().into_iter().filter(changes).collect();
    new_schedule(t, &which, force)?;
    let mut change = vec![Event::TeamsAssigned { teams: moving.iter().map(|x| x.id).collect(), division }];
    change.extend(order.map(|order| Event::TeamsOrdered { order: order.to_vec() }));
    replan(t, change, &which)
}

fn whole_list(t: &Tournament, order: &[TeamId]) -> Result<(), Refusal> {
    let same: HashSet<_> = order.iter().collect();
    if order.len() != t.teams.len() || !t.teams.iter().all(|x| same.contains(&x.id)) { no("The team list changed. Try again.") } else { Ok(()) }
}

fn plan_event(t: &Tournament, division: Option<DivisionId>, shape: &Shape) -> Result<Event, Refusal> {
    let teams: Vec<&Team> = t.teams.iter().filter(|x| !x.dropped && x.division == division).collect();
    if teams.len() < 2 {
        return no("Add at least two teams first.");
    }
    let ids: Vec<TeamId> = teams.iter().map(|x| x.id).collect();
    let schools: Vec<String> = teams.iter().map(|x| x.school.clone()).collect();
    let Some(mut built) = lay_out(shape, &ids, &schools, t.next_id) else {
        let why = check(shape, teams.len(), 0, 0).err();
        return no(why.unwrap_or_else(|| "That format does not work with this many teams.".into()));
    };
    built.stages.iter_mut().for_each(|s| s.division = division);
    let others = t.games.iter().filter(|g| t.division_of(g) != division);
    let taken: HashSet<(u32, RoomId)> = others.filter_map(|g| Some((g.round, g.room?))).collect();
    let open: Vec<Room> = t.open_rooms().cloned().collect();
    if give_rooms(&mut built.games, &open, &taken).is_none() {
        let last = built.games.iter().map(|g| g.round).max().unwrap_or(0);
        let need = (1..=last).map(|r| built.games.iter().filter(|g| g.round == r).count()).max().unwrap_or(0);
        return no(match division {
            Some(_) => format!("That format needs {need} rooms, and the other divisions leave {}.", t.rooms_left(division)),
            None => format!("That format needs {need} rooms and you have {}.", open.len()),
        });
    }
    Ok(Event::PlanSet { division, shape: shape.clone(), stages: built.stages, games: built.games })
}

/// Making the schedule again takes every game off it, so ask first when any of them is being played.
fn new_schedule(t: &Tournament, which: &[Option<DivisionId>], force: bool) -> Result<(), Refusal> {
    if t.in_play() && !t.divisions.is_empty() {
        // The rounds are shared, so a new schedule would land in the middle of the other divisions' games.
        return no("Rounds have started, so a division can no longer get a new schedule.");
    }
    let arranged = t.arranged || t.divisions.iter().any(|d| d.arranged && which.contains(&Some(d.id)));
    if t.in_play() && !t.has_scores() && !force {
        return Err(Refusal::ask_first(
            "Games have started. This makes a new schedule without them. Director will ask you what to do with their scores.",
        ));
    }
    if arranged && !t.has_scores() && !force {
        return Err(Refusal::ask_first(if t.plan == Some(Shape::File) {
            "This schedule came from a file. This makes a new one in its place."
        } else {
            "You changed the schedule by hand. This makes it again without those changes."
        }));
    }
    Ok(())
}

/// Teams or rooms changed before play: make these fields' schedules again.
fn replan(t: &Tournament, change: Vec<Event>, which: &[Option<DivisionId>]) -> Decision {
    let mut events = change;
    if t.has_scores() || which.is_empty() {
        return Ok(events);
    }
    let mut after = t.clone();
    events.iter().for_each(|e| apply(&mut after, e));
    let plans: Vec<(Option<DivisionId>, Shape)> = which.iter().filter_map(|d| Some((*d, after.plan_of(*d)?.clone()))).collect();
    // All of them give up their rooms before the first one chooses again.
    let again: HashSet<StageId> = after.stages.iter().filter(|s| plans.iter().any(|(d, _)| *d == s.division)).map(|s| s.id).collect();
    after.games.retain(|g| !again.contains(&g.stage));
    for (division, shape) in plans {
        let event = plan_again(&after, division, &shape)?;
        apply(&mut after, &event);
        events.push(event);
    }
    Ok(events)
}

/// The same kind of plan if it still works, otherwise the best one.
fn plan_again(t: &Tournament, division: Option<DivisionId>, shape: &Shape) -> Result<Event, Refusal> {
    // A format the director built themselves is kept for as long as it still works.
    if matches!(shape, Shape::Stages { .. }) {
        if let Ok(event) = plan_event(t, division, shape) {
            return Ok(event);
        }
    }
    let count = t.teams.iter().filter(|x| !x.dropped && x.division == division).count();
    let wanted = division.and_then(|d| t.division(d)).map_or(t.rounds_wanted, |d| d.rounds_wanted);
    let options = offers(count, t.rooms_left(division), wanted.unwrap_or_else(|| suggested_rounds(count)));
    let kind = std::mem::discriminant(shape);
    let next = options
        .iter()
        .find(|o| o.fits && o.shape == *shape)
        .or_else(|| options.iter().find(|o| o.fits && std::mem::discriminant(&o.shape) == kind))
        .or_else(|| options.iter().find(|o| o.fits));
    match next {
        Some(o) => plan_event(t, division, &o.shape),
        None => Ok(Event::PlanCleared { division }),
    }
}

const MAX_ROOMS: usize = 64;
const MAX_ROUNDS: u32 = 40;
const MAX_TEAMS: usize = 128;
const MAX_PLAYERS: usize = 100;
/// More teams, rooms and games than one tournament makes between a copy and the day it is opened.
const SKIPPED_NUMBERS: u32 = 10_000;

fn add_teams(t: &Tournament, text: &str, division: Option<DivisionId>, force: bool) -> Decision {
    if division.is_some() {
        known_division(t, division)?;
    }
    let names: Vec<&str> = t.divisions.iter().map(|d| d.name.as_str()).collect();
    let parsed = parse_teams(text, &names);
    if parsed.is_empty() {
        return no("Type or paste at least one team name.");
    }
    if t.has_scores() {
        return no("Games have already been played. Add teams one at a time, so each can be given a place.");
    }
    let mut seen: HashSet<String> = t.teams.iter().map(|x| x.name.to_lowercase()).collect();
    for NewTeam { name, .. } in &parsed {
        if !seen.insert(name.to_lowercase()) {
            return no(format!("{name} is on the list twice. Add a letter to tell the teams apart."));
        }
    }
    join(t, parsed, division, force)
}

fn enter(t: &Tournament, new: Vec<NewTeam>) -> Result<Vec<Team>, Refusal> {
    new.into_iter()
        .enumerate()
        .map(|(i, x)| {
            let players = roster(&x.name, &x.players)?;
            let school = if x.school.trim().is_empty() { school_of(&x.name) } else { x.school.trim().into() };
            Ok(Team { id: t.next_id + i as u32, school, name: x.name, players, dropped: false, tags: x.tags, division: None })
        })
        .collect()
}

/// Everything a file from another program has, in a tournament with nothing in it yet.
fn open_day(t: &Tournament, new: &[NewTeam], rules: Option<&Rules>, details: Option<&Details>, day: &NewDay) -> Decision {
    if !t.teams.is_empty() || !t.games.is_empty() || !t.divisions.is_empty() {
        return no("Make a new tournament first, then open this file in it. This one already has teams.");
    }
    let mut after = t.clone();
    // Its schedule is one field, whatever its teams say.
    let new: Vec<NewTeam> = new.iter().map(|x| NewTeam { division: None, ..x.clone() }).collect();
    let mut events = import_teams(t, &new, rules, details, true)?;
    // The rooms and the schedule come from the file.
    events.retain(|e| !matches!(e, Event::RoomsSet { .. }));
    events.iter().for_each(|e| apply(&mut after, e));
    let ids: Vec<TeamId> = after.teams.iter().map(|x| x.id).collect();
    let mut id = after.next_id;
    let mut next = || {
        id += 1;
        id - 1
    };
    let Some(built) = day::build(day, &ids, &mut next) else {
        return no("Director cannot follow the schedule in this file. You can still bring in its teams.");
    };
    if built.rooms.len() > MAX_ROOMS {
        return no(format!("This file uses more than {MAX_ROOMS} rooms."));
    }
    if built.results.iter().any(|(_, r)| !real(r.points)) {
        return no("A score in this file is outside anything a real game reaches.");
    }
    let round = |game: &GameId| built.games.iter().find(|g| g.id == *game).map_or(0, |g| g.round);
    let mut started: Vec<u32> = built.results.iter().map(|(g, _)| round(g)).collect();
    started.sort_unstable();
    started.dedup();
    let mut more = vec![
        Event::RoomsSet { rooms: built.rooms },
        Event::PlanSet { division: None, shape: Shape::File, stages: built.stages, games: built.games },
    ];
    if day.packets.iter().any(|p| !p.trim().is_empty()) {
        more.extend(decide(t, &Command::SetPackets { division: None, names: day.packets.clone(), spare: None })?);
    }
    more.extend(started.into_iter().map(|round| Event::RoundStarted { round }));
    more.extend(built.results.into_iter().map(|(game, result)| Event::ResultSet { game, result }));
    more.extend(day.left.iter().filter_map(|i| ids.get(*i)).map(|team| Event::TeamDropped { team: *team }));
    more.iter().for_each(|e| apply(&mut after, e));
    // Where the file's own final places differ from ours, its director had a reason.
    if day.places.len() == ids.len() {
        let mut ours = finishing_order(&after);
        // Teams that share a place in the file stay in the order we have them, which nobody disagreed with.
        let mut theirs: Vec<(u32, TeamId)> =
            ours.iter().filter_map(|(_, id)| Some((day.places[ids.iter().position(|x| x == id)?], *id))).collect();
        theirs.sort_by_key(|(place, _)| *place);
        let mut swaps = vec![];
        for i in 0..ours.len() {
            let want = theirs[i].1;
            let Some(at) = ours.iter().position(|(_, x)| *x == want) else { continue };
            if ours[at].0 != ours[i].0 {
                swaps.push(PlaceSwap { teams: [want, ours[i].1], reason: "Final places in the imported file".into() });
            }
            let other = ours[i].1;
            (ours[i].1, ours[at].1) = (want, other);
        }
        if !swaps.is_empty() {
            more.push(Event::SwapsSet { swaps });
        }
    }
    events.extend(more);
    Ok(events)
}

/// Put new teams at the end of the list, with rooms for them if the director has not chosen a number.
///
/// They go in the division they name, or else in this one, or else in the first.
fn join(t: &Tournament, new: Vec<NewTeam>, division: Option<DivisionId>, force: bool) -> Decision {
    if t.teams.len() + new.len() > MAX_TEAMS {
        return no(format!("QBSheet can run up to {MAX_TEAMS} teams."));
    }
    let mut named: Vec<Option<String>> = new.iter().map(|x| x.division.as_deref().map(division_name).filter(|d| !d.is_empty())).collect();
    let mut wanted: Vec<WantedDivision> = t.divisions.iter().map(|d| WantedDivision { id: Some(d.id), name: d.name.clone(), teams: vec![] }).collect();
    for name in named.iter().flatten() {
        if !wanted.iter().any(|d| d.name.to_lowercase() == name.to_lowercase()) {
            wanted.push(WantedDivision { id: None, name: name.clone(), teams: vec![] });
        }
    }
    if wanted.len() < 2 {
        named.fill(None);
        wanted.clear();
    }
    let mut teams = enter(t, new)?;
    // Numbers for new divisions come after the teams'.
    let numbered = Tournament { next_id: t.next_id + teams.len() as u32, ..t.clone() };
    let mut change = if wanted.len() > t.divisions.len() { set_divisions(&numbered, &wanted, force)? } else { vec![] };
    let mut joined = t.clone();
    change.iter().for_each(|e| apply(&mut joined, e));
    for (x, name) in teams.iter_mut().zip(&named) {
        let by_name = name.as_ref().and_then(|n| joined.divisions.iter().find(|d| d.name.to_lowercase() == n.to_lowercase()));
        x.division = by_name.map(|d| d.id).or(division).or(joined.divisions.first().map(|d| d.id));
    }
    let which: Vec<_> = joined.fields().into_iter().filter(|d| teams.iter().any(|x| x.division == *d)).collect();
    new_schedule(t, &which, force)?;
    // Until a plan is chosen, assume a room for every game unless the director has said otherwise.
    let (before, after) = (t.teams.len() / 2, (t.teams.len() + teams.len()) / 2);
    let next_id = joined.next_id.max(t.next_id + teams.len() as u32);
    change.push(Event::TeamsAdded { teams });
    let mut events = replan(t, change, &which)?;
    if t.fields().iter().all(|d| t.plan_of(*d).is_none()) && t.rooms.len() == before && after <= MAX_ROOMS {
        events.push(Event::RoomsSet { rooms: numbered_rooms(t, t.rooms.clone(), after, next_id) });
    }
    Ok(events)
}

/// A file knows who is coming, so it fills in what is missing and never takes anyone off a team.
fn import_teams(
    t: &Tournament,
    teams: &[NewTeam],
    rules: Option<&Rules>,
    details: Option<&Details>,
    force: bool,
) -> Decision {
    let mut new: Vec<NewTeam> = vec![];
    let mut events = vec![];
    let mut seen = HashSet::new();
    for x in teams {
        let x = NewTeam { name: x.name.split_whitespace().collect::<Vec<_>>().join(" "), ..x.clone() };
        if x.name.is_empty() {
            return no("One of the teams in this file has no name.");
        }
        if !seen.insert(x.name.to_lowercase()) {
            return no(format!("This file has two teams called {}.", x.name));
        }
        let Some(old) = t.teams.iter().find(|o| o.name.eq_ignore_ascii_case(&x.name)) else {
            new.push(x);
            continue;
        };
        let mut players = old.players.clone();
        for p in &x.players {
            match players.iter_mut().find(|o| o.name.eq_ignore_ascii_case(p.name.trim())) {
                Some(o) if o.grade.is_empty() => o.grade = p.grade.clone(),
                Some(_) => {}
                None => players.push(p.clone()),
            }
        }
        let tags = if old.tags.is_empty() { x.tags.clone() } else { old.tags.clone() };
        let players = roster(&x.name, &players)?;
        if players != old.players || tags != old.tags {
            events.push(Event::TeamChanged { team: old.id, name: old.name.clone(), school: old.school.clone(), players, tags });
        }
    }
    if !new.is_empty() {
        if t.has_scores() {
            return no(format!("Games have already been played, so {} cannot join the schedule.", new[0].name));
        }
        events.extend(join(t, new, None, force)?);
    }
    if let Some(rules) = rules.filter(|r| !t.has_scores() && t.rules != **r) {
        events.extend(decide(t, &Command::SetRules { rules: rules.clone(), force })?);
    }
    if let Some(details) = details.filter(|d| **d != Details::default() && t.details == Details::default()) {
        events.push(Event::DetailsSet { details: details.clone() });
    }
    if events.is_empty() {
        return no("Everything in this file is already here.");
    }
    Ok(events)
}

/// Tidy names, no blanks, and nobody twice.
fn roster(team: &str, players: &[Player]) -> Result<Vec<Player>, Refusal> {
    let tidy = |s: &str| s.split_whitespace().collect::<Vec<_>>().join(" ");
    let players: Vec<Player> = players
        .iter()
        .map(|p| Player { name: tidy(&p.name), grade: tidy(&p.grade), tags: p.tags.clone() })
        .filter(|p| !p.name.is_empty())
        .collect();
    let mut seen = HashSet::new();
    if let Some(twice) = players.iter().find(|p| !seen.insert(p.name.to_lowercase())) {
        return no(format!("{} is on {team} twice. Add an initial to tell them apart.", twice.name));
    }
    if players.len() > MAX_PLAYERS {
        return no(format!("{team} has more than {MAX_PLAYERS} players."));
    }
    Ok(players)
}

fn set_team(t: &Tournament, team: TeamId, name: &str, players: &[Player], tags: &[Tag], fixed: &[[String; 2]]) -> Decision {
    let name = name.split_whitespace().collect::<Vec<_>>().join(" ");
    if name.is_empty() {
        return no("Give the team a name.");
    }
    let Some(old) = t.team(team) else { return no("That team is gone.") };
    if t.teams.iter().any(|x| x.id != team && x.name.eq_ignore_ascii_case(&name)) {
        return no(format!("There is already a team called {name}."));
    }
    let players = roster(&name, players)?;
    // A school that came from a file may not be guessable from the name, so only a new name changes it.
    let school = if name == old.name { old.school.clone() } else { school_of(&name) };
    let tidy = |s: &str| s.split_whitespace().collect::<Vec<_>>().join(" ");
    let fixed: Vec<(String, String)> =
        fixed.iter().map(|[from, to]| (tidy(from), tidy(to))).filter(|(from, to)| from != to && !from.is_empty()).collect();
    if let Some((_, to)) = fixed.iter().find(|(_, to)| !players.iter().any(|p| p.name == *to)) {
        return no(format!("{to} is not on {name}. Add the player first."));
    }
    let mut events = renames(team, &fixed);
    if name != old.name || players != old.players || tags != old.tags {
        events.push(Event::TeamChanged { team, school, name, players, tags: tags.to_vec() });
    }
    Ok(events)
}

/// The changes of name, in an order that keeps players apart. They were all made at once, so where one player
/// takes a name that another is giving up, as when two are swapped, everyone goes by a stand-in name first.
fn renames(team: TeamId, fixed: &[(String, String)]) -> Vec<Event> {
    let same = |a: &str, b: &str| a.to_lowercase() == b.to_lowercase();
    let crossed = fixed.iter().enumerate().any(|(i, (_, to))| fixed.iter().enumerate().any(|(k, (from, _))| i != k && same(from, to)));
    let fix = |from: String, to: String| Event::PlayerFixed { fix: NameFix { team, from, to } };
    if !crossed {
        return fixed.iter().map(|(from, to)| fix(from.clone(), to.clone())).collect();
    }
    // Nobody can type this character, so it is never somebody's name.
    let meanwhile = |i: usize| format!("\u{1}{i}");
    let away = fixed.iter().enumerate().map(|(i, (from, _))| fix(from.clone(), meanwhile(i)));
    let back = fixed.iter().enumerate().map(|(i, (_, to))| fix(meanwhile(i), to.clone()));
    away.chain(back).collect()
}

fn join_late(t: &Tournament, name: &str, players: &[Player], place: &LatePlace) -> Decision {
    let name = name.split_whitespace().collect::<Vec<_>>().join(" ");
    if name.is_empty() {
        return no("Give the team a name.");
    }
    if t.teams.iter().any(|x| x.name.eq_ignore_ascii_case(&name)) {
        return no(format!("There is already a team called {name}."));
    }
    if t.teams.len() >= MAX_TEAMS {
        return no(format!("QBSheet can run up to {MAX_TEAMS} teams."));
    }
    let same = |spot: &LateSpot| match (&spot.place, place) {
        (LatePlace::Team { team: a, .. }, LatePlace::Team { team: b, round }) => a == b && spot.rounds.contains(round),
        (LatePlace::Group { stage: a, group: x, .. }, LatePlace::Group { stage: b, group: y, round }) => {
            (a, x) == (b, y) && spot.rounds.contains(round)
        }
        _ => false,
    };
    if !late::spots(t).iter().any(same) {
        return no("That place is no longer open. Look again.");
    }
    let mut teams = enter(t, vec![NewTeam { school: String::new(), name, players: players.to_vec(), tags: vec![], division: None }])?;
    teams[0].division = match place {
        LatePlace::Team { team, .. } => t.team(*team).and_then(|x| x.division),
        LatePlace::Group { stage, .. } => t.stage(*stage).and_then(|s| s.division),
    };
    let id = teams[0].id;
    let mut events = vec![Event::TeamsAdded { teams }];
    match place {
        LatePlace::Team { team, round } => {
            for s in &t.stages {
                for (g, group) in s.groups.iter().enumerate() {
                    if group.teams.is_some() && group.has(*team) && s.rounds.1 >= *round {
                        let kept = t
                            .games
                            .iter()
                            .filter(|g| g.stage == s.id && g.round >= *round && !late::untouched(t, g))
                            .filter(|g| t.sides(g).is_some_and(|x| x.contains(team)))
                            .map(|g| g.id)
                            .collect();
                        let stand_in = StandIn { round: *round, old: *team, new: id, kept };
                        events.push(Event::StoodIn { stage: s.id, group: g, stand_in });
                    }
                }
            }
            events.extend(late::rooms_for_returned(t, &events).map_err(Refusal::new)?);
        }
        LatePlace::Group { stage, group, round } => {
            for x in late::seats(t, *stage, *group, *round, id, id + 1).map_err(Refusal::new)? {
                events.push(Event::SeatAdded { stage: x.stage, group: x.group, slot: x.slot, team: x.team, games: x.games });
            }
        }
    }
    Ok(events)
}

fn set_reading(t: &Tournament, game: GameId, reading: Option<&Reading>, force: bool) -> Decision {
    let g = find(t, game)?;
    let tidy = |n: &String| -> String { n.trim().chars().take(60).collect() };
    let reading = reading.map(|r| Reading {
        packet: r.packet.as_ref().map(tidy).filter(|p| !p.is_empty()),
        also: r.also.iter().map(tidy).filter(|p| !p.is_empty()).collect(),
        agreed: r.agreed,
    });
    let reading = reading.filter(|r| *r != Reading::default());
    if t.read.get(&game) == reading.as_ref() {
        return Ok(vec![]);
    }
    if let Some(packet) = reading.as_ref().filter(|r| !r.agreed).and_then(|r| r.packet.as_deref()).filter(|_| !force) {
        let name = |id: TeamId| t.team(id).map_or(String::new(), |x| x.name.clone());
        let before: Vec<String> =
            t.heard_before(g, packet).iter().map(|(id, round)| format!("{} heard {packet} in round {round}.", name(*id))).collect();
        if !before.is_empty() {
            return Err(Refusal::ask_first(before.join(" ")));
        }
    }
    ok(Event::ReadingSet { game, reading })
}

fn remove_team(t: &Tournament, team: TeamId, force: bool) -> Decision {
    let Some(found) = t.team(team) else { return no("That team is gone.") };
    if !t.in_play() {
        new_schedule(t, &[found.division], force)?;
        return replan(t, vec![Event::TeamRemoved { team }], &[found.division]);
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
    // Closed rooms are not counted. They stay, because games were played in them.
    let mut rooms = t.rooms.clone();
    let closed = rooms.iter().filter(|r| r.closed).count();
    if count + closed < rooms.len() {
        let gone: Vec<RoomId> = t.open_rooms().skip(count).map(|r| r.id).collect();
        rooms.retain(|r| !gone.contains(&r.id));
        if (t.in_play() || t.any_arranged()) && t.games.iter().any(|g| g.room.is_some_and(|r| gone.contains(&r))) {
            return no("Games are scheduled in those rooms. To stop using a room, close it under Rooms.");
        }
    }
    let change = Event::RoomsSet { rooms: numbered_rooms(t, rooms, count + closed, t.next_id) };
    // Once games have started, a new room is only somewhere to move one to.
    if t.in_play() || t.any_arranged() { ok(change) } else { replan(t, vec![change], &t.fields()) }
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
        rooms.push(Room { id, name, closed: false });
        id += 1;
    }
    rooms
}

/// Its unplayed games go to rooms that are free in those rounds, all to one if that can be done, so people move
/// once. A game that has begun there ends there.
fn close_room(t: &Tournament, room: RoomId, closed: bool, force: bool) -> Decision {
    let mut rooms = t.rooms.clone();
    let Some(this) = rooms.iter_mut().find(|r| r.id == room) else { return no("That room is gone.") };
    if this.closed == closed {
        return Ok(vec![]);
    }
    if closed && t.open_rooms().count() == 1 {
        return no(format!("{} is the only room.", this.name));
    }
    this.closed = closed;
    let name = this.name.clone();
    let change = Event::RoomsSet { rooms };
    if !closed {
        return ok(change);
    }
    let here = t.games.iter().filter(|g| g.room == Some(room) && crate::late::untouched(t, g));
    // A late team can still take over a game that is off, so it should not be left behind either.
    let (off, on): (Vec<&Game>, Vec<&Game>) = here.partition(|g| t.is_off(g));
    let empty = |r: RoomId, g: &Game| t.is_free(r, g.round);
    let mut others: Vec<&Room> = t.open_rooms().filter(|r| r.id != room).collect();
    others.sort_by_key(|r| on.iter().filter(|g| !empty(r.id, g)).count());
    let (mut moves, mut full): (Vec<(GameId, RoomId)>, Vec<u32>) = (vec![], vec![]);
    let mut told: Vec<(&Room, Vec<u32>)> = vec![];
    for g in &on {
        let Some(to) = others.iter().find(|r| empty(r.id, g)) else {
            full.push(g.round);
            continue;
        };
        moves.push((g.id, to.id));
        match told.iter_mut().find(|x| x.0.id == to.id) {
            Some(x) => x.1.push(g.round),
            None => told.push((to, vec![g.round])),
        }
    }
    if !full.is_empty() {
        return no(format!("Every other room has a game in {}. Add a room in Setup, under Format, then close this one.", rounds_in_words(full)));
    }
    if !told.is_empty() && !force {
        let mut ask: Vec<String> =
            told.into_iter().map(|(r, rounds)| format!("{name}’s games in {} go to {}.", rounds_in_words(rounds), r.name)).collect();
        if t.games.iter().any(|g| g.room == Some(room) && t.begun.contains_key(&g.id) && !t.results.contains_key(&g.id)) {
            ask.push("The game being played there now can finish first.".into());
        }
        return Err(Refusal::ask_first(ask.join(" ")));
    }
    for g in off {
        let unused = |r: &&&Room| !t.games.iter().any(|x| x.round == g.round && x.room == Some(r.id)) && !moves.iter().any(|m| m.1 == r.id && t.game(m.0).is_some_and(|x| x.round == g.round));
        if let Some(to) = others.iter().find(unused) {
            moves.push((g.id, to.id));
        }
    }
    let moved = (!moves.is_empty()).then_some(Event::GamesMoved { moves });
    Ok(moved.into_iter().chain([change]).collect())
}

/// "round 4", "rounds 4 and 5", "rounds 4, 5 and 6"
fn rounds_in_words(mut rounds: Vec<u32>) -> String {
    rounds.sort_unstable();
    rounds.dedup();
    let words: Vec<String> = rounds.iter().map(u32::to_string).collect();
    match words.split_last() {
        Some((last, rest)) if !rest.is_empty() => format!("rounds {} and {last}", rest.join(", ")),
        _ => format!("round {}", words.join("")),
    }
}

fn start_round(t: &Tournament, round: u32) -> Decision {
    let games: Vec<&Game> = t.games.iter().filter(|g| g.round == round).collect();
    if games.is_empty() {
        return no(format!("There is no round {round}."));
    }
    if t.started.contains(&round) {
        return Ok(vec![]);
    }
    // Once a round has started, no division can get a schedule any more.
    if t.started.is_empty() {
        for d in &t.divisions {
            let teams = t.teams.iter().filter(|x| !x.dropped && x.division == Some(d.id)).count();
            if teams > 0 && !t.stages.iter().any(|s| s.division == Some(d.id)) {
                return no(if teams == 1 {
                    format!("{} has one team. Add another, or move that one, first.", d.name)
                } else {
                    format!("Choose a format for {} first.", d.name)
                });
            }
        }
    }
    if games.iter().any(|g| t.sides(g).is_none()) {
        return no(if games.iter().any(|g| t.stage(g.stage).is_some_and(|s| s.decides(g.group) && s.groups[g.group].teams.is_some())) {
            "Finish the round before this one first. Its results decide who plays."
        } else {
            "Confirm the brackets first, so this round knows who is playing."
        });
    }
    if crate::view::unchecked(t, round) {
        return no("Finish the games the brackets came from first.");
    }
    ok(Event::RoundStarted { round })
}

fn later_games_depend(t: &Tournament, g: &Game) -> Decision {
    if !t.built_on(g.stage) {
        return Err(Refusal::ask_first(
            "The next round was dealt using this result. Changing it updates the standings but does not move any teams.",
        ));
    }
    let next = t.stages.iter().find(|s| s.groups.iter().any(|x| x.slots.iter().any(|slot| slot.source() == Some(g.stage))));
    let name = next.map_or("The next stage".to_string(), |s| format!("The {}", s.name.to_lowercase()));
    if next.is_some_and(|s| t.can_refill(s)) {
        return Err(Refusal::ask_first(format!(
            "{name} was filled in using this result. If this changes who goes where, Director asks about the brackets again."
        )));
    }
    Err(Refusal::ask_first(format!(
        "{name} was filled in using this result. Changing it updates the standings but does not move any teams."
    )))
}

/// What a bracket does with a game that both teams forfeited.
pub(crate) const BOTH_FORFEIT: &str = "The bracket still needs one of them, so the higher seed goes on.";

fn enter_result(
    t: &Tournament,
    game: GameId,
    points: [i32; 2],
    outcome: Outcome,
    sheet: Option<&Scoresheet>,
    force: bool,
) -> Decision {
    let g = find(t, game)?;
    if t.sides(g).is_none() {
        return no("This game does not have its teams yet.");
    }
    if !real(points) || sheet.is_some_and(Scoresheet::is_nonsense) {
        return no("Check the score. It is outside anything a real game reaches.");
    }
    let played = outcome == Outcome::Played;
    let points = if played { points } else { [0, 0] };
    let old = t.results.get(&game);
    let sheet = sheet.filter(|_| played);
    let names = side_names(t, g);
    if let Some(i) = sheet.and_then(Scoresheet::unnamed) {
        return no(format!("A line for {} has numbers but no name. Type the name, or clear the line.", names[i]));
    }
    let rules = t.begun.get(&game).map_or(&t.rules, |b| &b.rules);
    let result = GameResult {
        points,
        outcome,
        source: Source::Director,
        tossups: sheet.map(|s| s.tossups),
        qbj: sheet.map(|s| s.write(points, rules, &names, old)),
    };
    if let Some(old) = old {
        if old.agrees_with(&result) && (sheet.is_none() || old.qbj == result.qbj) {
            let held = t.held.iter().any(|h| h.game == game);
            return Ok(if held { vec![Event::HeldDropped { game }] } else { vec![] });
        }
    }
    if !force {
        // Saying yes covers everything, so everything is asked at once.
        let mut ask = sheet.map_or(vec![], |s| s.problems(points, rules, &names));
        if old.is_some_and(|o| !o.agrees_with(&result)) && t.relied_on(g) {
            if let Err(r) = later_games_depend(t, g) {
                ask.push(r.message);
            }
        }
        if outcome == Outcome::BothForfeit && t.sends_one_on(g) {
            ask.push(BOTH_FORFEIT.into());
        }
        if !ask.is_empty() {
            return Err(Refusal::ask_first(ask.join(" ")));
        }
    }
    let mut events = vec![Event::ResultSet { game, result }];
    // Somebody typed here has played, so the next room should have their name.
    for (side, team) in t.sides(g).iter().flatten().zip(sheet.iter().flat_map(|s| &s.teams)) {
        let new = team.players.iter().filter(|p| p.heard > 0 && !p.name.trim().is_empty()).map(|p| p.name.clone()).collect();
        events.extend(decide(t, &Command::RecordPlayers { team: *side, players: new })?);
    }
    Ok(events)
}

/// A room or a file can say anything. A box score with numbers no game could have is left out, and only
/// the score is kept.
pub(crate) fn bounded(mut result: GameResult) -> GameResult {
    let many = result.tossups.is_some_and(|n| n > 1000);
    if many || result.qbj.as_ref().is_some_and(|q| !crate::boxes::believable(q)) {
        (result.tossups, result.qbj) = (None, None);
    }
    result
}

fn real(points: [i32; 2]) -> bool {
    points.iter().all(|p| (-2000..=5000).contains(p))
}

/// A file says a game is over, but nobody vouches for it. Always ask, unless it says nothing new.
fn record_import(t: &Tournament, game: GameId, result: GameResult, open: Vec<Protest>, why: HoldReason) -> Decision {
    let g = find(t, game)?;
    if t.sides(g).is_none() {
        return no("This game does not have its teams yet.");
    }
    if !real(result.points) {
        return no("Its score is outside anything a real game reaches.");
    }
    let result = t.sides(g).map_or_else(|| result.clone(), |s| t.with_right_names(s, result.clone()));
    let open = unsettled(t, game, open);
    let says_more =
        |r: &GameResult| !r.agrees_with(&result) || (r.qbj.is_none() && result.qbj.is_some()) || r.changes_stats(&result);
    let known = t.results.get(&game).into_iter().chain(t.held.iter().filter(|h| h.game == game).map(|h| &h.result));
    if !known.into_iter().all(says_more) {
        return Ok(vec![]);
    }
    ok(Event::ResultHeld { held: Held { game, reason: why, result, protest: !open.is_empty(), protests: open } })
}

/// Make these the protests one scoresheet has open in a counted game, if that changes anything. Those of other
/// scoresheets stay, so a second device's score does not settle them.
fn protests_now(t: &Tournament, game: GameId, log: &str, open: Vec<Protest>) -> Option<Event> {
    let now = t.protests.get(&game).and_then(|by_log| by_log.get(log));
    let same = now.map_or(open.is_empty(), |now| *now == open);
    (!same).then(|| Event::ProtestsSet { game, log: log.into(), protests: open })
}

/// Every protest open in a game.
fn protests_in(t: &Tournament, game: GameId) -> Vec<Protest> {
    t.protests.get(&game).into_iter().flat_map(|by_log| by_log.values().flatten().cloned()).collect()
}

/// Without the ones the director has already ruled on. A scoresheet that is fixed or sent again still holds them.
fn unsettled(t: &Tournament, game: GameId, mut open: Vec<Protest>) -> Vec<Protest> {
    if let Some(ruled) = t.settled.get(&game) {
        open.retain(|p| !ruled.contains(p));
    }
    open
}

/// A scoresheet can say a team forfeited, whatever the points had reached.
fn forfeited(result: GameResult) -> GameResult {
    let lost = |i: usize| {
        let said = result.qbj.as_ref().and_then(|q| q.pointer(&format!("/match_teams/{i}/forfeit_loss")));
        said.and_then(|v| v.as_bool()) == Some(true)
    };
    let outcome = match (lost(0), lost(1)) {
        (true, false) => Outcome::FirstForfeits,
        (false, true) => Outcome::SecondForfeits,
        (true, true) => Outcome::BothForfeit,
        (false, false) => return result,
    };
    GameResult { outcome, points: [0, 0], tossups: None, ..result }
}

/// Where a room's final belongs: its own game, or the one this scoresheet's score went to before.
fn place_of<'a>(t: &'a Tournament, game: GameId, log: &str, teams: Option<[TeamId; 2]>) -> Option<(&'a Game, bool)> {
    let own = t.game(game).filter(|g| t.sides(g).is_some_and(|s| teams.is_none_or(|x| x == s)));
    if let Some(g) = own {
        return Some((g, false));
    }
    let g = t.game(*t.placed.get(log)?)?;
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
    open: Vec<Protest>,
) -> Decision {
    let Some((g, flip)) = place_of(t, game, log, teams) else {
        let stray = Stray { log: log.into(), teams, names: names_of(t, teams, &result), protest: !open.is_empty(), protests: open, result };
        return Ok(if t.strays.contains(&stray) { vec![] } else { vec![Event::ResultStray { stray }] });
    };
    let game = g.id;
    let result = if flip { result.flipped() } else { result };
    let open = unsettled(t, game, if flip { flip_protests(open) } else { open });
    let result = t.sides(g).map_or_else(|| result.clone(), |s| t.with_right_names(s, result.clone()));
    let hold = |reason| {
        ok(Event::ResultHeld { held: Held { game, reason, result: result.clone(), protest: !open.is_empty(), protests: open.clone() } })
    };
    // What this scoresheet sent before, if a person still has to look at it.
    let waiting = t.held.iter().find(|h| h.game == game && h.result.source == result.source);
    let withdraw = || Ok(waiting.map(|_| Event::HeldWithdrawn { game, log: log.into() }).into_iter().collect());
    if let Some(old) = t.results.get(&game) {
        if *old == result {
            let changed = protests_now(t, game, log, open);
            return withdraw().map(|mut events: Vec<Event>| {
                events.extend(changed);
                events
            });
        }
        let agrees = old.agrees_with(&result);
        let correction = old.source == result.source;
        if !agrees && !correction {
            return hold(HoldReason::Conflict);
        }
        if !agrees && t.relied_on(g) {
            return hold(HoldReason::LateChange);
        }
        if agrees && !correction && old.qbj.is_some() {
            // A second device agrees. Keep the first box score.
            return withdraw();
        }
    }
    // Another device's score is already waiting for a person, so this one waits beside it.
    let mut rivals = t
        .held
        .iter()
        .filter(|h| h.game == game && h.result.source != result.source && !h.reason.is_imported())
        .peekable();
    if rivals.peek().is_some() {
        // A second device saying the same adds nothing, unless it said something else before.
        let repeats = waiting.is_none() && rivals.any(|h| h.result.agrees_with(&result));
        return if repeats { Ok(vec![]) } else { hold(HoldReason::Conflict) };
    }
    // The director already said to count this scoresheet while its protest is open.
    let counting = t.protests.get(&game).is_some_and(|by_log| by_log.contains_key(log))
        && t.results.get(&game).is_some_and(|r| r.source == result.source);
    if !open.is_empty() && !counting {
        return hold(HoldReason::Protest);
    }
    // Two teams that both forfeited both lose, which is only a question where one of them has to go on.
    if result.winner().is_none() && (result.outcome == Outcome::Played || t.sends_one_on(g)) {
        return hold(HoldReason::Tied);
    }
    let changed = protests_now(t, game, log, open);
    Ok([Event::ResultSet { game, result }].into_iter().chain(changed).collect())
}

fn confirm_brackets(t: &Tournament, stage: StageId, groups: &[Vec<TeamId>]) -> Decision {
    let Some(s) = t.stage(stage) else { return no("That stage is gone.") };
    let set = s.groups.iter().any(|g| g.teams.is_some());
    if t.games.iter().any(|g| g.stage == stage && t.results.contains_key(&g.id)) || set && !t.can_refill(s) {
        return no("Games in these brackets have already started.");
    }
    for from in s.groups.iter().flat_map(|g| &g.slots) {
        if let Some(from) = from.source() {
            if !t.stage_done(from) {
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
    if groups.iter().flatten().any(|id| t.team(*id).is_some_and(|x| x.division != s.division)) {
        return no("Those teams are in different divisions, which do not play each other.");
    }
    let ranked = crate::view::ranked(&t.field(s.division), stage).unwrap_or_default();
    ok(Event::BracketsSet { stage, groups: groups.to_vec(), ranked })
}

fn move_game(t: &Tournament, game: GameId, room: RoomId) -> Decision {
    let g = find(t, game)?;
    match t.room(room) {
        None => return no("That room is gone."),
        Some(r) if r.closed && g.room != Some(room) => return no(format!("{} is closed.", r.name)),
        Some(_) => {}
    }
    if t.results.contains_key(&game) {
        return no("This game is already over.");
    }
    let mut moves = vec![(game, room)];
    if let Some(other) = t.games.iter().find(|x| x.round == g.round && x.id != game && x.room == Some(room)) {
        if t.results.contains_key(&other.id) {
            // That room is free again.
        } else if let Some(old) = g.room.filter(|r| t.room(*r).is_some_and(|r| !r.closed)) {
            moves.push((other.id, old));
        } else {
            return no("That room already has a game in this round.");
        }
    }
    ok(Event::GamesMoved { moves })
}

const BEGUN: &str = "A room has started this game. If it finishes, Director will ask you what to do with its score.";

/// A game that can still be changed: on the schedule, not from a card system, and with no score.
fn not_played(t: &Tournament, game: GameId, force: bool) -> Result<&Game, Refusal> {
    let g = find(t, game)?;
    if t.stage(g.stage).is_some_and(|s| s.decides(g.group)) && !g.tiebreaker {
        return no("Results decide who plays whom here, so its games cannot be moved or removed.");
    }
    if t.results.contains_key(&game) || t.held.iter().any(|h| h.game == game) {
        return no("This game already has a score. Erase it first.");
    }
    if t.begun.contains_key(&game) && !force {
        return Err(Refusal::ask_first(BEGUN));
    }
    Ok(g)
}

/// Everything unusual about these two playing in this round, except in the games being changed.
fn unusual(t: &Tournament, round: u32, teams: [TeamId; 2], changing: &[GameId]) -> Vec<String> {
    let name = |id: TeamId| t.team(id).map_or(String::new(), |x| x.name.clone());
    let others = || t.games.iter().filter(|g| !changing.contains(&g.id) && !g.tiebreaker);
    let mut out: Vec<String> = teams
        .iter()
        .filter(|x| others().any(|g| g.round == round && t.sides(g).is_some_and(|s| s.contains(x))))
        .map(|x| format!("{} already has a game in round {round}.", name(*x)))
        .collect();
    let meets = |g: &&Game| t.sides(g).is_some_and(|s| teams.iter().all(|x| s.contains(x)));
    if let Some(g) = others().find(meets) {
        out.push(format!("{} and {} also play each other in round {}.", name(teams[0]), name(teams[1]), g.round));
    }
    out
}

fn ask_about(what: Vec<String>, force: bool) -> Result<(), Refusal> {
    if what.is_empty() || force { Ok(()) } else { Err(Refusal::ask_first(what.join(" "))) }
}

fn free_room(t: &Tournament, round: u32, wanted: Option<RoomId>) -> Result<RoomId, Refusal> {
    let free = |r: &RoomId| t.is_free(*r, round);
    let found = wanted.filter(free).or_else(|| t.open_rooms().map(|r| r.id).find(free));
    found.ok_or_else(|| Refusal::new(format!("Every room has a game in round {round}. Add a room, or choose another round.")))
}

fn add_game(
    t: &Tournament,
    round: u32,
    teams: [TeamId; 2],
    room: Option<RoomId>,
    tiebreaker: bool,
    force: bool,
) -> Decision {
    if teams[0] == teams[1] || teams.iter().any(|x| t.team(*x).is_none_or(|x| x.dropped)) {
        return no("Choose two different teams that are still here.");
    }
    same_division(t, teams)?;
    let whole = t;
    let t = &*whole.field(whole.team(teams[0]).and_then(|x| x.division));
    let last = t.last_round();
    let Some(stage) = t.stages.iter().find(|s| (s.rounds.0..=s.rounds.1).contains(&round)).or(t.stages.last()) else {
        return no("Choose a format first.");
    };
    if round == 0 || round > last + 1 || round > MAX_ROUNDS || round > last && tiebreaker {
        return no(format!("There is no round {round}."));
    }
    if !tiebreaker && (0..stage.groups.len()).any(|g| stage.decides(g)) {
        return no("Results decide who plays whom in this stage, so a game cannot be added.");
    }
    if stage.groups.iter().any(|g| g.teams.is_none()) {
        return no("Confirm the brackets first, so this round knows who is playing.");
    }
    if t.built_on(stage.id) {
        return no(format!("The next stage was already filled in, so it is too late to add a game to the {}.", stage.name.to_lowercase()));
    }
    if !tiebreaker {
        ask_about(unusual(t, round, teams, &[]), force)?;
    }
    let inside = |x: TeamId| stage.groups.iter().position(|g| g.has(x));
    let group = inside(teams[0]).or(inside(teams[1])).unwrap_or(0);
    // The other divisions' games are in the way too.
    let room = Some(free_room(whole, round, room)?);
    let game = Game { id: t.next_id, stage: stage.id, group, round, room, seats: [0, 0], teams: Some(teams), tiebreaker, if_needed: false };
    let mut events = vec![Event::GameAdded { game }];
    // A round that is over would otherwise never be started for it.
    if round <= whole.last_round() && whole.round_done(round) && !t.started.contains(&round) {
        events.push(Event::RoundStarted { round });
    }
    Ok(events)
}

fn move_round(t: &Tournament, game: GameId, round: u32, force: bool) -> Decision {
    let g = not_played(t, game, force)?;
    if g.round == round {
        return Ok(vec![]);
    }
    let Some(s) = t.stage(g.stage) else { return no("That stage is gone.") };
    let mut own = t.stages.iter().filter(|x| x.division == s.division);
    let last = if own.next_back().is_some_and(|x| x.id == s.id) {
        (t.field(s.division).last_round() + 1).min(MAX_ROUNDS)
    } else {
        s.rounds.1
    };
    if !(s.rounds.0..=last).contains(&round) {
        return no(format!("This game is part of the {}, which is rounds {} to {}.", s.name.to_lowercase(), s.rounds.0, s.rounds.1));
    }
    if let Some(teams) = t.sides(g) {
        ask_about(unusual(t, round, teams, &[game]), force)?;
    }
    ok(Event::RoundChanged { game, round, room: free_room(t, round, g.room)? })
}

fn change_game(
    t: &Tournament,
    game: GameId,
    teams: Option<[TeamId; 2]>,
    round: u32,
    room: Option<RoomId>,
    force: bool,
) -> Decision {
    let g = find(t, game)?;
    let (mut after, mut events) = (t.clone(), vec![]);
    let mut keep = |after: &mut Tournament, made: Vec<Event>| {
        made.iter().for_each(|e| apply(after, e));
        events.extend(made);
    };
    // Each step goes ahead here. What needs asking about is worked out from where they all end up.
    if let (Some(new), Some(old)) = (teams, t.sides(g)) {
        let left = old.iter().filter(|x| !new.contains(x));
        for (a, b) in left.zip(new.iter().filter(|x| !old.contains(x))) {
            let made = trade_teams(&after, g.round, [*a, *b], true)?;
            keep(&mut after, made);
        }
    }
    if round != g.round {
        let made = move_round(&after, game, round, true)?;
        keep(&mut after, made);
    }
    if let Some(room) = room {
        let made = move_game(&after, game, room)?;
        keep(&mut after, made);
    }
    let changed: Vec<(&Game, [TeamId; 2])> = after
        .games
        .iter()
        .filter(|x| t.game(x.id).is_some_and(|was| was.round != x.round || t.sides(was) != after.sides(x)))
        .filter_map(|x| Some((x, after.sides(x)?)))
        .collect();
    let mut odd = vec![];
    if changed.iter().any(|(x, _)| t.begun.contains_key(&x.id)) {
        odd.push(BEGUN.to_string());
    }
    for (x, sides) in &changed {
        for what in unusual(&after, x.round, *sides, &[x.id]) {
            if !odd.contains(&what) {
                odd.push(what);
            }
        }
    }
    ask_about(odd, force)?;
    Ok(events)
}

fn trade_teams(t: &Tournament, round: u32, [a, b]: [TeamId; 2], force: bool) -> Decision {
    if a == b || [a, b].iter().any(|x| t.team(*x).is_none_or(|x| x.dropped)) {
        return no("Choose two different teams that are still here.");
    }
    same_division(t, [a, b])?;
    let plays = |x: TeamId| t.games.iter().find(|g| g.round == round && !g.tiebreaker && t.sides(g).is_some_and(|s| s.contains(&x)));
    let games: Vec<&Game> = [plays(a), plays(b)].into_iter().flatten().collect();
    if games.is_empty() {
        return no(format!("Neither of them has a game in round {round}."));
    }
    if games.len() == 2 && games[0].id == games[1].id {
        return no("They are playing each other.");
    }
    for g in &games {
        not_played(t, g.id, force)?;
    }
    let changing: Vec<GameId> = games.iter().map(|g| g.id).collect();
    let mut odd = vec![];
    let mut traded = vec![];
    for g in games {
        let Some(sides) = t.sides(g) else { continue };
        let sides = sides.map(|x| if x == a { b } else if x == b { a } else { x });
        odd.extend(unusual(t, round, sides, &changing));
        traded.push((g.id, sides));
    }
    ask_about(odd, force)?;
    ok(Event::TeamsTraded { games: traded })
}
