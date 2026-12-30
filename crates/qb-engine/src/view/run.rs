use serde::{Deserialize, Serialize};

use super::{ordinal, setup::byes, side_names, team_name, Live, LiveDevice};
use crate::command::Command;
use crate::model::*;
use crate::standings::{table, wild_cards, wild_group};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct RunView {
    pub name: String,
    pub day: Vec<DayItem>,
    /// The round the day has reached, whichever one is on screen.
    pub current: Option<u32>,
    /// The round on screen.
    pub round: Option<RoundView>,
    /// The one thing to do next, or `None` when that is simply to wait.
    pub next: Option<NextStep>,
    /// Problems outside the round on screen.
    pub elsewhere: Vec<Elsewhere>,
    /// Devices asking to join a room that already has one.
    pub joining: Vec<Joining>,
    /// Finished games that are not on the schedule.
    pub strays: Vec<Ask>,
    pub notices: Vec<String>,
    pub finished: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
#[serde(rename_all = "kebab-case")]
pub enum DayState {
    Done,
    Playing,
    /// The next round to start.
    Next,
    Later,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
#[serde(tag = "kind", rename_all = "kebab-case")]
pub enum DayItem {
    Round { round: u32, state: DayState, finals: u32, games: u32, needs_you: u32 },
    Break { name: String, after_round: u32, done: bool },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct RoundView {
    pub round: u32,
    pub stage: String,
    pub packet: Option<String>,
    pub state: DayState,
    pub games: Vec<RunGame>,
    /// Rooms with no game this round, so one can be moved there.
    pub free_rooms: Vec<Room>,
    pub byes: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
#[serde(rename_all = "kebab-case")]
pub enum GameState {
    /// Its teams depend on earlier results.
    Undecided,
    Waiting,
    Playing,
    /// Was playing; the device has gone quiet. The room is probably fine.
    NoContact,
    NeedsYou,
    /// The director turned down or erased its score.
    Again,
    Final,
    /// A team left, so nobody plays.
    Off,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct RunGame {
    pub id: GameId,
    pub room: Option<RoomId>,
    pub room_name: String,
    pub group: String,
    pub names: [String; 2],
    pub state: GameState,
    pub points: Option<[i32; 2]>,
    pub winner: Option<usize>,
    pub forfeit: bool,
    /// Tossups finished so far.
    pub question: Option<u32>,
    /// How many tossups this game has, or `None` when the clock decides.
    pub tossups: Option<u32>,
    /// Well behind the other rooms, so the next round may have to wait for this one.
    pub behind: bool,
    /// Only when the device has gone quiet. Milliseconds since 1970.
    pub last_heard: Option<i64>,
    /// A device has joined this room and is connected now.
    pub device: bool,
    /// Typed by the director rather than sent by the room.
    pub typed: bool,
    pub ask: Option<Ask>,
}

/// A question only a person can settle, with every answer ready to send.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct Ask {
    pub question: String,
    pub choices: Vec<Choice>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct Choice {
    pub label: String,
    pub command: Command,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
#[serde(tag = "kind", rename_all = "kebab-case")]
pub enum NextStep {
    /// `open` lists rooms still playing an earlier round, which is fine but worth knowing.
    StartRound { round: u32, after: Option<String>, open: Vec<String> },
    SettleTie { stage: StageId, group: usize, group_name: String, teams: Vec<TiedTeam>, why: String, last_round: u32 },
    ConfirmBrackets { stage: StageId, name: String, first_round: u32, groups: Vec<BracketGroup> },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct TiedTeam {
    pub team: TeamId,
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct BracketGroup {
    pub name: String,
    pub seats: Vec<BracketSeat>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct BracketSeat {
    pub team: TeamId,
    pub name: String,
    /// "1st in Pool A, 4–0"
    pub from: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct Elsewhere {
    pub round: u32,
    pub text: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct Joining {
    pub device: String,
    pub name: String,
    pub room_name: String,
    /// See [`super::LiveDevice::number`].
    pub number: Option<String>,
}

fn round_state(t: &Tournament, live: &Live, round: u32) -> DayState {
    if t.round_done(round) {
        return DayState::Done;
    }
    let any = t
        .games
        .iter()
        .filter(|g| g.round == round)
        .any(|g| t.results.contains_key(&g.id) || live.games.contains_key(&g.id) || t.begun.contains_key(&g.id) || t.held.iter().any(|h| h.game == g.id));
    if t.started.contains(&round) || any {
        return DayState::Playing;
    }
    let first_idle = (1..=t.last_round()).find(|r| !t.round_done(*r) && !t.started.contains(r));
    if first_idle == Some(round) { DayState::Next } else { DayState::Later }
}

/// The round worth looking at: the latest one under way, else the next one, else the last.
pub fn current_round(t: &Tournament, live: &Live) -> Option<u32> {
    let last = t.last_round();
    if last == 0 {
        return None;
    }
    let state = |r: &u32| round_state(t, live, *r);
    (1..=last)
        .rev()
        .find(|r| state(r) == DayState::Playing)
        .or_else(|| {
            // Between rounds, stay on the one that just finished until the next begins.
            (1..=last).rev().find(|r| state(r) == DayState::Done && t.started.contains(r))
        })
        .or_else(|| (1..=last).find(|r| state(r) != DayState::Done))
        .or(Some(last))
}

pub fn run(t: &Tournament, live: &Live, show: Option<u32>) -> RunView {
    let last = t.last_round();
    let current = current_round(t, live);
    let shown = show.filter(|r| (1..=last).contains(r)).or(current);
    let mut day = vec![];
    let mut elsewhere = vec![];
    for round in 1..=last {
        let games: Vec<&Game> = t.games.iter().filter(|g| g.round == round).collect();
        let needs_you = games.iter().filter(|g| t.held.iter().any(|h| h.game == g.id)).count() as u32;
        day.push(DayItem::Round {
            round,
            state: round_state(t, live, round),
            finals: games.iter().filter(|g| t.is_settled(g)).count() as u32,
            games: games.len() as u32,
            needs_you,
        });
        if needs_you > 0 && Some(round) != shown {
            let what = if needs_you == 1 { "a result".into() } else { format!("{needs_you} results") };
            elsewhere.push(Elsewhere { round, text: format!("Round {round} has {what} waiting for you") });
        }
        if let Some(b) = t.breaks.iter().find(|b| b.after_round == round) {
            let done = t.round_done(round) && t.started.iter().any(|r| *r > round);
            day.push(DayItem::Break { name: b.name.clone(), after_round: round, done });
        }
    }
    let finished = last > 0 && t.games.iter().all(|g| t.is_settled(g)) && t.held.is_empty() && t.strays.is_empty();
    RunView {
        name: t.name.clone(),
        day,
        current,
        round: shown.map(|r| round_view(t, live, r)),
        next: next_step(t, live),
        elsewhere,
        joining: live
            .devices
            .iter()
            .filter(|d| d.waiting)
            .map(|d| Joining {
                device: d.id.clone(),
                name: d.name.clone(),
                room_name: t.room(d.room).map_or(String::new(), |r| r.name.clone()),
                number: d.number.clone(),
            })
            .collect(),
        strays: t.strays.iter().map(|s| ask_stray(t, s)).collect(),
        notices: live.notices.clone(),
        finished,
    }
}

fn round_view(t: &Tournament, live: &Live, round: u32) -> RoundView {
    let mut games: Vec<&Game> = t.games.iter().filter(|g| g.round == round).collect();
    // In room order even after a game is moved, so each room stays where it was last seen.
    games.sort_by_key(|g| t.rooms.iter().position(|r| Some(r.id) == g.room).unwrap_or(usize::MAX));
    let stage = games.first().and_then(|g| t.stage(g.stage)).map_or(String::new(), |s| s.name.clone());
    let mut shown: Vec<RunGame> = games.into_iter().map(|g| run_game(t, live, g)).collect();
    mark_behind(&mut shown, t.rules.tossups);
    RoundView {
        round,
        stage: match t.stages.len() {
            0 | 1 => String::new(),
            _ => stage,
        },
        packet: t.packet(round).map(str::to_string),
        state: round_state(t, live, round),
        byes: byes(t, round),
        free_rooms: t.rooms.iter().filter(|r| !shown.iter().any(|g| g.room == Some(r.id))).cloned().collect(),
        games: shown,
    }
}

/// How far behind the middle room a game may fall before it is worth a look.
const BEHIND: u32 = 5;

fn mark_behind(games: &mut [RunGame], tossups: u32) {
    let done = |g: &RunGame| match g.state {
        GameState::Off | GameState::Undecided => None,
        GameState::Final | GameState::NeedsYou | GameState::Again => Some(g.tossups.unwrap_or(tossups)),
        _ => Some(g.question.unwrap_or(0)),
    };
    let mut all: Vec<u32> = games.iter().filter_map(done).collect();
    if all.len() < 3 {
        return;
    }
    all.sort_unstable();
    let middle = all[all.len() / 2];
    for g in games.iter_mut().filter(|g| matches!(g.state, GameState::Playing | GameState::Waiting)) {
        g.behind = g.question.unwrap_or(0) + BEHIND <= middle;
    }
}

fn run_game(t: &Tournament, live: &Live, g: &Game) -> RunGame {
    let result = t.results.get(&g.id);
    let held: Vec<&Held> = t.held.iter().filter(|h| h.game == g.id).collect();
    let playing = live.games.get(&g.id);
    let device: Option<&LiveDevice> = live
        .devices
        .iter()
        .filter(|d| Some(d.room) == g.room && !d.waiting)
        .max_by_key(|d| (d.connected, d.last_heard));
    let connected = device.is_some_and(|d| d.connected);
    let rules = t.begun.get(&g.id).map_or(&t.rules, |b| &b.rules);
    let state = if !held.is_empty() {
        GameState::NeedsYou
    } else if result.is_some() {
        GameState::Final
    } else if t.is_off(g) {
        GameState::Off
    } else if t.sides(g).is_none() {
        GameState::Undecided
    } else if t.again.contains(&g.id) {
        GameState::Again
    } else if playing.is_some() || t.begun.contains_key(&g.id) {
        if connected { GameState::Playing } else { GameState::NoContact }
    } else {
        GameState::Waiting
    };
    let names = side_names(t, g);
    let stage = t.stage(g.stage);
    RunGame {
        id: g.id,
        room: g.room,
        room_name: g.room.and_then(|r| t.room(r)).map_or(String::new(), |r| r.name.clone()),
        group: match stage {
            _ if g.tiebreaker => "Tiebreaker".into(),
            _ if g.if_needed => "If needed".into(),
            Some(s) if s.groups.len() > 1 => s.groups[g.group].name.clone(),
            _ => String::new(),
        },
        state,
        points: match (result, held.last(), playing) {
            _ if state == GameState::Again => None,
            (Some(r), _, _) if r.outcome == Outcome::Played => Some(r.points),
            (Some(_), _, _) => None,
            (_, Some(h), _) => Some(h.result.points),
            (_, _, Some(l)) => Some(l.points),
            _ => None,
        },
        winner: result.and_then(GameResult::winner),
        forfeit: result.is_some_and(|r| r.outcome != Outcome::Played),
        question: playing.map(|l| l.question).filter(|_| result.is_none()),
        tossups: (!rules.timed).then_some(rules.tossups),
        behind: false,
        last_heard: device.filter(|d| !d.connected).and_then(|d| d.last_heard),
        device: connected,
        typed: result.is_some_and(|r| r.source == Source::Director),
        ask: (!held.is_empty()).then(|| ask(&held, result, &names)),
        names,
    }
}

fn score(points: [i32; 2]) -> String {
    // A dash beside a minus sign cannot be read.
    let between = if points.iter().any(|p| *p < 0) { " to " } else { "–" };
    format!("{}{between}{}", points[0], points[1]).replace('-', "−")
}

/// The question one waiting score puts to the director. `no` is what turning it down does.
fn one_ask(held: &Held, current: Option<&GameResult>, names: &[String; 2], no: Command) -> Ask {
    let new = written(&held.result, names);
    let old = current.map_or(String::new(), |r| written(r, names));
    let mut accept = format!("Use {new}");
    let mut keep = current.map_or("Wait for a new score".into(), |_| format!("Keep {old}"));
    let question = match held.reason {
        HoldReason::Conflict => format!("Two different scores arrived: {old} and {new}."),
        HoldReason::Tied => {
            accept = "Accept the tie".into();
            format!("The room sent a tie, {new}.")
        }
        HoldReason::LateChange => {
            format!("The room corrected its score from {old} to {new}, but the brackets already used it.")
        }
        HoldReason::Protest => format!("The room sent {new} with a protest that is not settled."),
        HoldReason::Unknown | HoldReason::Altered | HoldReason::OtherApp | HoldReason::OtherRoom => {
            let mut what = match held.reason {
                HoldReason::Unknown => format!("An imported result says {new}. Director cannot tell which device made it."),
                HoldReason::Altered => format!("A file was edited after Scorer saved it. Scorer’s score was {new}."),
                HoldReason::OtherRoom => format!("A device from another room says {new}."),
                _ => format!("A file from another app says {new}."),
            };
            if held.protest {
                what.push_str(" It has a protest that is not settled.");
            }
            match current {
                Some(r) if !r.agrees_with(&held.result) => format!("{what} The score here is {old}."),
                Some(r) if r.changes_stats(&held.result) => {
                    accept = "Use these statistics".into();
                    keep = "Don’t use it".into();
                    format!("{what} It has the same score, but different player statistics.")
                }
                Some(_) => {
                    accept = "Add statistics".into();
                    keep = "Don’t use it".into();
                    format!("{what} It has the same score and adds player statistics.")
                }
                None => {
                    keep = "Don’t use it".into();
                    what
                }
            }
        }
    };
    let log = match &held.result.source {
        Source::Room { log } => Some(log.clone()),
        Source::Director | Source::File => None,
    };
    let yes = Choice { label: accept, command: Command::SettleHeld { game: held.game, take: log } };
    Ask { question, choices: vec![yes, Choice { label: keep, command: no }] }
}

/// The same question about one file, where turning it down leaves any other scores waiting.
pub fn ask_about(held: &Held, current: Option<&GameResult>, names: &[String; 2]) -> Option<Ask> {
    let Source::Room { log } = &held.result.source else { return None };
    Some(one_ask(held, current, names, Command::RefuseHeld { game: held.game, log: log.clone() }))
}

fn written(r: &GameResult, names: &[String; 2]) -> String {
    match r.outcome {
        Outcome::Played => score(r.points),
        Outcome::FirstForfeits => format!("a forfeit by {}", names[0]),
        Outcome::SecondForfeits => format!("a forfeit by {}", names[1]),
    }
}

fn ask(held: &[&Held], current: Option<&GameResult>, names: &[String; 2]) -> Ask {
    let written = |r: &GameResult| written(r, names);
    let game = held[0].game;
    let take = |h: &Held, label: String| {
        let log = match &h.result.source {
            Source::Room { log } => Some(log.clone()),
            Source::Director | Source::File => None,
        };
        Choice { label, command: Command::SettleHeld { game, take: log } }
    };
    if let [one] = held {
        return one_ask(one, current, names, Command::SettleHeld { game, take: None });
    }
    // Two scoresheets can have come to the same score. It is offered once, from the latest.
    let mut offered: Vec<&Held> = vec![];
    for h in held {
        match offered.iter_mut().find(|x| x.result.agrees_with(&h.result)) {
            Some(same) => *same = h,
            None => offered.push(h),
        }
    }
    let mut choices: Vec<Choice> = offered.iter().map(|h| take(h, format!("Use {}", written(&h.result)))).collect();
    let keep = current.map_or("Wait for a new score".into(), |r| format!("Keep {}", written(r)));
    choices.push(Choice { label: keep, command: Command::SettleHeld { game, take: None } });
    let protest = if held.iter().any(|h| h.protest) { " One has a protest that is not settled." } else { "" };
    let mut scores: Vec<String> = current.into_iter().map(written).collect();
    scores.extend(offered.iter().map(|h| written(&h.result)));
    let last = scores.pop().unwrap_or_default();
    let question = if scores.is_empty() {
        format!("Two scoresheets now say {last}.{protest}")
    } else {
        format!("Different scores arrived: {} and {last}.{protest}", scores.join(", "))
    };
    Ask { question, choices }
}

/// The question a game that fits nowhere puts to the director.
pub fn ask_stray(t: &Tournament, s: &Stray) -> Ask {
    let [a, b] = &s.names;
    let [x, y] = s.result.points.map(|p| p.to_string().replace('-', "−"));
    let protest = if s.protest { " It has a protest that is not settled." } else { "" };
    let place = |game| Command::PlaceStray { log: s.log.clone(), game };
    let home = t.home_for(s).map(|(g, _)| Choice { label: format!("Use it for round {}", g.round), command: place(Some(g.id)) });
    Ask {
        question: format!("A room finished {a} {x}, {b} {y}, but that game is not on the schedule.{protest}"),
        choices: home.into_iter().chain([Choice { label: "Leave it out".into(), command: place(None) }]).collect(),
    }
}

fn next_step(t: &Tournament, live: &Live) -> Option<NextStep> {
    let round = (1..=t.last_round()).find(|r| !t.started.contains(r) && !t.round_done(*r))?;
    let undecided = t.stages.iter().find(|s| round >= s.rounds.0 && s.groups.iter().any(|g| g.teams.is_none()));
    if let Some(stage) = undecided {
        return brackets(t, stage);
    }
    // One early result does not start a round for everyone else. Only stop offering when nobody is waiting.
    let begun = |g: &Game| t.is_settled(g) || live.games.contains_key(&g.id) || t.held.iter().any(|h| h.game == g.id);
    // In a card system, who plays depends on the round before.
    let known = t.games.iter().filter(|g| g.round == round).all(|g| t.sides(g).is_some());
    if !known || t.games.iter().filter(|g| g.round == round).all(begun) {
        return None;
    }
    let open = t
        .games
        .iter()
        .filter(|g| g.round < round && !t.is_settled(g))
        .filter_map(|g| g.room.and_then(|r| t.room(r)).map(|r| r.name.clone()))
        .collect();
    Some(NextStep::StartRound {
        round,
        after: t.breaks.iter().find(|b| b.after_round + 1 == round).map(|b| b.name.clone()),
        open,
    })
}

/// Fill the next stage from the standings, or say which tie stands in the way.
fn brackets(t: &Tournament, stage: &Stage) -> Option<NextStep> {
    let slots: Vec<&Slot> = stage.groups.iter().flat_map(|g| &g.slots).collect();
    if slots.iter().filter_map(|s| s.source()).any(|s| !t.stage_done(s)) {
        return None;
    }

    // A tie only matters if it crosses from one bracket to another. Wild cards are a destination too.
    #[derive(PartialEq)]
    enum Home {
        Bracket(usize),
        Wild,
    }
    let home = |s: StageId, g: usize, p: usize| {
        let wild = |x: &&Slot| matches!(x, Slot::Wild { stage, groups, place, .. } if *stage == s && *place == p && groups.contains(&g));
        let seat = |b: &Group| b.slots.contains(&Slot::Place { stage: s, group: g, place: p });
        if slots.iter().any(wild) { Some(Home::Wild) } else { stage.groups.iter().position(seat).map(Home::Bracket) }
    };
    let mut groups: Vec<(StageId, usize)> = slots
        .iter()
        .flat_map(|s| match s {
            Slot::Place { stage, group, .. } => vec![(*stage, *group)],
            Slot::Wild { stage, groups, .. } => groups.iter().map(|g| (*stage, *g)).collect(),
            Slot::Team { .. } => vec![],
        })
        .collect();
    groups.sort_unstable();
    groups.dedup();
    for (s, g) in groups {
        let rows = table(t, s, g)?;
        let mut i = 0;
        while i < rows.len() {
            let same = rows[i..].iter().take_while(|r| r.rank == rows[i].rank).count();
            let level = &rows[i..i + same];
            let homes: Vec<_> = (0..same).map(|k| home(s, g, i + k + 1)).collect();
            if same > 1 && level.iter().all(|r| r.level) && homes.iter().any(|h| *h != homes[0]) {
                let name = t.stage(s)?.groups[g].name.clone();
                return Some(NextStep::SettleTie {
                    stage: s,
                    group: g,
                    why: format!(
                        "These teams have the same record and the same points per game, and {} decides who goes where.",
                        ordinal(i + 1)
                    ),
                    group_name: name,
                    last_round: t.stage(s)?.rounds.1,
                    teams: level.iter().map(|r| TiedTeam { team: r.team, name: team_name(t, r.team) }).collect(),
                });
            }
            i += same;
        }
    }

    // The same for wild cards: level teams matter when they would land in different brackets.
    for slot in &slots {
        let Slot::Wild { stage: s, groups, place, nth: 1 } = slot else { continue };
        let rows = wild_cards(t, *s, groups, *place)?;
        let to = |nth: usize| {
            let seat = Slot::Wild { stage: *s, groups: groups.clone(), place: *place, nth };
            stage.groups.iter().position(|b| b.slots.contains(&seat))
        };
        for i in 0..rows.len() {
            let level: Vec<usize> = (0..rows.len()).filter(|k| rows[*k].level && rows[*k].rank == rows[i].rank).collect();
            if level.len() > 1 && level[0] == i && level.iter().any(|k| to(k + 1) != to(i + 1)) {
                return Some(NextStep::SettleTie {
                    stage: *s,
                    group: wild_group(t.stage(*s)?, *place),
                    group_name: format!("{}-place teams", ordinal(*place)),
                    teams: level.iter().map(|k| TiedTeam { team: rows[*k].team, name: team_name(t, rows[*k].team) }).collect(),
                    last_round: t.stage(*s)?.rounds.1,
                    why: "These teams are competing for a wild card, and their numbers are exactly the same.".into(),
                });
            }
        }
    }

    let groups = stage
        .groups
        .iter()
        .map(|b| {
            let seats = b.slots.iter().map(|slot| match slot {
                Slot::Team { team } => Some(BracketSeat { team: *team, name: team_name(t, *team), from: String::new() }),
                Slot::Place { stage: s, group: g, place } => {
                    let rows = table(t, *s, *g)?;
                    let row = rows.get(place - 1)?;
                    Some(BracketSeat {
                        team: row.team,
                        name: team_name(t, row.team),
                        from: format!("{}, {}–{}", super::slot_label(t, slot), row.wins, row.losses),
                    })
                }
                Slot::Wild { stage: s, groups, place, nth } => {
                    let row = wild_cards(t, *s, groups, *place)?.into_iter().nth(nth - 1)?;
                    Some(BracketSeat {
                        team: row.team,
                        name: team_name(t, row.team),
                        from: format!("wild card, {} place, {}–{}", ordinal(*place), row.wins, row.losses),
                    })
                }
            });
            Some(BracketGroup { name: b.name.clone(), seats: seats.collect::<Option<Vec<_>>>()? })
        })
        .collect::<Option<Vec<_>>>()?;
    Some(NextStep::ConfirmBrackets { stage: stage.id, name: stage.name.clone(), first_round: stage.rounds.0, groups })
}
