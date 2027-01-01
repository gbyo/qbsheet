use serde::{Deserialize, Serialize};
use std::borrow::Cow;
use std::collections::BTreeMap;

use super::desk::{call_help, missing, Missing};
use super::{ordinal, setup, setup::RoundPart, side_names, team_name, Live, LiveDevice, LiveMessage};
use crate::command::Command;
use crate::desk::Job;
use crate::model::*;
use crate::packets::Clash;
use crate::standings::{staying, table, wild_cards, wild_group, Row};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct RunView {
    pub name: String,
    pub day: Vec<DayItem>,
    /// How long a round is planned to take, in minutes, from one start to the next.
    pub each: u32,
    /// The round the day has reached, whichever one is on screen.
    pub current: Option<u32>,
    /// The round on screen.
    pub round: Option<RoundView>,
    /// The one thing to do next, or `None` when that is simply to wait. A decision is only here when a round waits for it.
    pub next: Option<NextStep>,
    /// Every tie and bracket to settle now, the first division's first.
    pub decisions: Vec<Decision>,
    /// Problems outside the round on screen.
    pub elsewhere: Vec<Elsewhere>,
    /// Devices asking to join a room that already has one.
    pub joining: Vec<Joining>,
    /// Finished games that are not on the schedule.
    pub strays: Vec<Ask>,
    /// Games whose packet a team has already heard.
    pub packets: Vec<PacketAsk>,
    /// Rooms that asked for the director, oldest first.
    pub calls: Vec<RoomCall>,
    /// Games that are counted while a protest in them is still open.
    pub protests: Vec<OpenProtest>,
    /// What the director told rooms lately, newest first.
    pub messages: Vec<RunMessage>,
    pub notices: Vec<String>,
    /// What the round on screen still lacks, or the next one once that is over.
    pub before: Option<BeforeRound>,
    pub finished: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct Decision {
    pub division: Option<DivisionName>,
    pub step: NextStep,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct BeforeRound {
    pub round: u32,
    pub missing: Vec<Missing>,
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
    Round {
        round: u32,
        state: DayState,
        finals: u32,
        games: u32,
        needs_you: u32,
        /// Minutes after midnight.
        planned: Option<u32>,
        /// When it was started, in milliseconds since 1970.
        began: Option<i64>,
    },
    Break { name: String, after_round: u32, done: bool, minutes: u32 },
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
    /// Each division that plays this round. None when there is one field.
    pub parts: Vec<RoundPart>,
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
    pub division: Option<DivisionName>,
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
    /// Tossups behind the other rooms, when that is enough for the next round to have to wait for this one.
    pub behind: Option<u32>,
    /// What it reads, when that is not its round's packet.
    pub packet: Option<String>,
    /// Only when the device has gone quiet. Milliseconds since 1970.
    pub last_heard: Option<i64>,
    /// A device has joined this room and is connected now.
    pub device: bool,
    /// Who the director put in this room.
    pub moderator: Option<String>,
    /// Typed by the director rather than sent by the room.
    pub typed: bool,
    /// It counts, but a protest in it is still open.
    pub protested: bool,
    pub ask: Option<Ask>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct OpenProtest {
    pub game: GameId,
    pub round: u32,
    pub room_name: String,
    /// The score as it counts now, with the teams' names.
    pub score: String,
    /// What each protest is about.
    pub details: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct RunMessage {
    pub at: i64,
    pub text: String,
    /// The one room it went to, or `None` for every room.
    pub to: Option<String>,
    /// Rooms that have read it.
    pub seen: u32,
    /// Rooms with a device that have not.
    pub waiting: Vec<String>,
    /// Rooms it cannot reach, because no device has joined them.
    pub without: Vec<String>,
}

/// A question only a person can settle, with every answer ready to send.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct Ask {
    pub question: String,
    /// What the person needs to know to answer it, a line each.
    pub details: Vec<String>,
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
    SettleTie {
        stage: StageId,
        group: usize,
        group_name: String,
        /// In the order the numbers put them.
        teams: Vec<TiedTeam>,
        why: String,
        last_round: u32,
        /// The director's order says to play this one off.
        play: bool,
    },
    /// `protested` is the rounds that have a counted game with an open protest, which could change these.
    /// `now` is who is in them already, when the standings have changed since they were confirmed.
    ConfirmBrackets {
        stage: StageId,
        name: String,
        first_round: u32,
        groups: Vec<BracketGroup>,
        protested: Vec<u32>,
        now: Option<Vec<Vec<TeamId>>>,
    },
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
    /// Empty for the staff code, which is not about a room.
    pub room_name: String,
    /// Who is holding it, as they typed it.
    pub who: Option<String>,
    /// What the staff list says about them, such as "Scorekeeper, Room 4". `None` if they are not on it.
    pub known: Option<String>,
    /// See [`super::LiveDevice::number`].
    pub number: Option<String>,
}

/// A question about one game's packet, with every answer ready to send.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct PacketAsk {
    pub game: GameId,
    pub round: u32,
    pub room_name: String,
    pub ask: Ask,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct RoomCall {
    pub room: RoomId,
    pub room_name: String,
    pub reason: String,
    /// The game to change the packet of, when that is what it is about.
    pub packet: Option<GameId>,
    pub at: i64,
    pub coming: bool,
    /// Who is on the way, if it is not the director.
    pub who: Option<String>,
    /// Who to phone about it.
    pub phone: Vec<String>,
    /// What the director can send, with the command that says it was sent.
    pub send: Vec<Choice>,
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
            planned: t.planned(round),
            began: live.began.get(&round).copied().filter(|_| t.started.contains(&round)),
        });
        if needs_you > 0 && Some(round) != shown {
            let what = if needs_you == 1 { "a result".into() } else { format!("{needs_you} results") };
            elsewhere.push(Elsewhere { round, text: format!("Round {round} has {what} waiting for you") });
        }
        if let Some(b) = t.breaks.iter().find(|b| b.after_round == round) {
            let done = t.round_done(round) && t.started.iter().any(|r| *r > round);
            day.push(DayItem::Break { name: b.name.clone(), after_round: round, done, minutes: b.minutes });
        }
    }
    let fields = t.each_field();
    let decisions: Vec<Decision> = fields
        .iter()
        .filter_map(|(d, field)| Some(Decision { division: d.map(DivisionName::from), step: decision(field)? }))
        .collect();
    let next = next_step(t, live, &decisions);
    let all_in =
        last > 0 && t.games.iter().all(|g| t.is_settled(g)) && t.held.is_empty() && t.strays.is_empty() && t.protests.is_empty();
    let finished = all_in && next.is_none() && decisions.is_empty();
    let after = if let Some(NextStep::StartRound { round, .. }) = &next { Some(*round) } else { None };
    let before = shown.filter(|r| !t.round_done(*r)).into_iter().chain(after).map(|round| BeforeRound { round, missing: missing(t, live, round) });
    let before = before.into_iter().find(|b| !b.missing.is_empty());
    RunView {
        before,
        name: t.name.clone(),
        day,
        each: t.times.each,
        current,
        round: shown.map(|r| round_view(t, &fields, live, r)),
        next,
        decisions,
        elsewhere,
        joining: live
            .devices
            .iter()
            .filter(|d| d.waiting)
            .map(|d| super::joining(t, d))
            .collect(),
        strays: t.strays.iter().map(|s| ask_stray(t, s)).collect(),
        packets: t.clashes().iter().filter_map(|c| ask_packet(t, c)).collect(),
        calls: live
            .calls
            .iter()
            .map(|c| (c, call_help(t, c.room, c.game, &c.reason)))
            .map(|(c, (phone, send))| RoomCall {
                phone,
                send,
                room: c.room,
                room_name: t.room(c.room).map_or(String::new(), |r| r.name.clone()),
                reason: c.reason.clone(),
                packet: c.game.filter(|g| c.packet && t.game(*g).is_some()),
                at: c.at,
                coming: c.coming,
                who: c.who.clone(),
            })
            .collect(),
        protests: t.protests.keys().filter_map(|g| open_protest(t, *g)).collect(),
        messages: live.messages.iter().rev().filter_map(|m| run_message(t, live, m)).collect(),
        notices: live.notices.clone(),
        finished,
    }
}

fn round_view(t: &Tournament, fields: &[(Option<&Division>, Cow<'_, Tournament>)], live: &Live, round: u32) -> RoundView {
    let mut games: Vec<&Game> = t.games.iter().filter(|g| g.round == round).collect();
    // In room order even after a game is moved, so each room stays where it was last seen.
    games.sort_by_key(|g| t.rooms.iter().position(|r| Some(r.id) == g.room).unwrap_or(usize::MAX));
    let stage = games.first().and_then(|g| t.stage(g.stage)).map_or(String::new(), |s| s.name.clone());
    let mut shown: Vec<RunGame> = games.into_iter().map(|g| run_game(t, live, g)).collect();
    mark_behind(&mut shown, t.rules.tossups);
    let mut parts = setup::parts(fields, round);
    for (d, _) in fields.iter().filter(|(_, x)| x.stages.len() < 2) {
        parts.iter_mut().filter(|p| d.is_some_and(|d| d.id == p.division.id)).for_each(|p| p.stage.clear());
    }
    let one = t.divisions.is_empty();
    RoundView {
        round,
        stage: match t.stages.len() {
            _ if !one => setup::agreed(&parts, |p| &p.stage),
            0 | 1 => String::new(),
            _ => stage,
        },
        packet: if one { t.packet(round).map(str::to_string) } else { Some(setup::agreed(&parts, |p| &p.packet)).filter(|p| !p.is_empty()) },
        state: round_state(t, live, round),
        byes: setup::byes(t, round),
        parts,
        free_rooms: t.open_rooms().filter(|r| !shown.iter().any(|g| g.room == Some(r.id))).cloned().collect(),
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
        g.behind = Some(middle.saturating_sub(g.question.unwrap_or(0))).filter(|n| *n >= BEHIND);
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
        division: t.division_of(g).and_then(|d| t.division(d)).map(DivisionName::from),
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
        behind: None,
        packet: t.packet_for(g).filter(|p| t.round_packet(g) != Some(*p)).map(str::to_string),
        last_heard: device.filter(|d| !d.connected).and_then(|d| d.last_heard),
        device: connected,
        moderator: t.official(g, Job::Moderator).map(|p| p.name.clone()),
        typed: result.is_some_and(|r| r.source == Source::Director),
        protested: t.protests.contains_key(&g.id),
        ask: (!held.is_empty()).then(|| ask(&held, result, &names)),
        names,
    }
}

fn open_protest(t: &Tournament, game: GameId) -> Option<OpenProtest> {
    let (g, result) = (t.game(game)?, t.results.get(&game)?);
    let names = side_names(t, g);
    let [x, y] = result.points.map(|p| p.to_string().replace('-', "−"));
    Some(OpenProtest {
        game,
        round: g.round,
        room_name: g.room.and_then(|r| t.room(r)).map_or(String::new(), |r| r.name.clone()),
        score: match result.outcome {
            Outcome::Played => format!("{} {x}, {} {y}", names[0], names[1]),
            _ => sentence(&written(result, &names)),
        },
        details: about(&still_open(t.protests.get(&game)?), &names),
    })
}

fn sentence(text: &str) -> String {
    let mut letters = text.chars();
    letters.next().map_or(String::new(), |c| c.to_uppercase().chain(letters).collect())
}

/// Two devices that sent the same protest raised it once.
fn still_open(by_log: &BTreeMap<String, Vec<Protest>>) -> Vec<Protest> {
    let mut all: Vec<Protest> = vec![];
    for p in by_log.values().flatten() {
        if !all.contains(p) {
            all.push(p.clone());
        }
    }
    all
}

/// A line for each protest: who, which question, and what they say.
fn about(protests: &[Protest], names: &[String; 2]) -> Vec<String> {
    protests
        .iter()
        .map(|p| {
            let who = p.team.and_then(|i| names.get(usize::from(i)));
            if who.is_none() && p.text.is_empty() {
                return "The room did not say what the protest is about.".into();
            }
            let place = (p.question > 0).then(|| format!("question {}", p.question));
            let kind = (!p.about.is_empty()).then(|| p.about.to_lowercase());
            let what: Vec<String> = who.cloned().into_iter().chain(place).chain(kind).collect();
            [sentence(&what.join(", ")), p.text.clone()].into_iter().filter(|x| !x.is_empty()).collect::<Vec<_>>().join(": ")
        })
        .collect()
}

fn run_message(t: &Tournament, live: &Live, m: &LiveMessage) -> Option<RunMessage> {
    let to = match m.room {
        Some(r) => Some(t.room(r)?.name.clone()),
        None => None,
    };
    let rooms = || t.open_rooms().filter(|r| m.room.is_none_or(|x| x == r.id) && !m.seen.contains(&r.id));
    let device = |r: &&Room| live.devices.iter().any(|d| d.room == r.id && !d.waiting);
    let names = |has: bool| rooms().filter(|r| device(r) == has).map(|r| r.name.clone()).collect();
    let seen = t.rooms.iter().filter(|r| m.seen.contains(&r.id)).count() as u32;
    Some(RunMessage { at: m.at, text: m.text.clone(), to, seen, waiting: names(true), without: names(false) })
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
        HoldReason::Tied if held.result.outcome == Outcome::BothForfeit => {
            accept = "Accept it".into();
            format!("The room sent {new}. {}", crate::decide::BOTH_FORFEIT)
        }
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
    let take = |settled| Command::SettleHeld { game: held.game, take: log.clone(), settled };
    let mut choices = vec![Choice { label: accept, command: take(false) }, Choice { label: keep, command: no }];
    if held.reason == HoldReason::Protest {
        choices[0].label = "Count it for now".into();
        choices.insert(1, Choice { label: format!("Settled, use {new}"), command: take(true) });
    }
    Ask { question, details: about(&open_protests(held.protest, &held.protests), names), choices }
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
        Outcome::BothForfeit => "a forfeit by both teams".into(),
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
        Choice { label, command: Command::SettleHeld { game, take: log, settled: false } }
    };
    if let [one] = held {
        return one_ask(one, current, names, Command::SettleHeld { game, take: None, settled: false });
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
    choices.push(Choice { label: keep, command: Command::SettleHeld { game, take: None, settled: false } });
    let protest = if held.iter().any(|h| h.protest) { " One has a protest that is not settled." } else { "" };
    let mut scores: Vec<String> = current.into_iter().map(written).collect();
    scores.extend(offered.iter().map(|h| written(&h.result)));
    let last = scores.pop().unwrap_or_default();
    let question = if scores.is_empty() {
        format!("Two scoresheets now say {last}.{protest}")
    } else {
        format!("Different scores arrived: {} and {last}.{protest}", scores.join(", "))
    };
    let details = held.iter().flat_map(|h| about(&open_protests(h.protest, &h.protests), names)).collect();
    Ask { question, details, choices }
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
        details: about(&open_protests(s.protest, &s.protests), &s.names),
        choices: home.into_iter().chain([Choice { label: "Leave it out".into(), command: place(None) }]).collect(),
    }
}

/// What to do about a game whose packet one of its teams has heard.
fn ask_packet(t: &Tournament, c: &Clash) -> Option<PacketAsk> {
    let g = t.game(c.game)?;
    let old = t.read.get(&g.id).cloned().unwrap_or_default();
    let set = |reading: Reading| Command::SetReading { game: g.id, reading: Some(reading), force: true };
    let who = match &c.heard[..] {
        [(a, x), (b, y)] if x == y => format!("{} and {} both heard {} in round {x}.", team_name(t, *a), team_name(t, *b), c.packet),
        many => many.iter().map(|(id, r)| format!("{} heard {} in round {r}.", team_name(t, *id), c.packet)).collect::<Vec<_>>().join(" "),
    };
    let spares = t.spares_for(g);
    let mut choices: Vec<Choice> = spares
        .into_iter()
        .take(4)
        .map(|p| Choice { label: format!("Use {p}"), command: set(Reading { packet: Some(p), ..old.clone() }) })
        .collect();
    choices.push(Choice { label: format!("Read {} anyway", c.packet), command: set(Reading { agreed: true, ..old }) });
    let names = side_names(t, g);
    let what = if g.tiebreaker { "tiebreaker".to_string() } else { format!("round {} game", g.round) };
    let question = format!("{who} The {what} between {} and {} needs another packet.", names[0], names[1]);
    let room_name = g.room.and_then(|r| t.room(r)).map_or(String::new(), |r| r.name.clone());
    Some(PacketAsk { game: g.id, round: g.round, room_name, ask: Ask { question, details: vec![], choices } })
}

/// Teams still tied for first at the end, when the director wants that played off.
fn title(t: &Tournament) -> Option<NextStep> {
    let stage = t.stages.last().filter(|s| t.stage_done(s.id))?;
    let mut tops = (0..stage.groups.len()).filter(|g| stage.groups[*g].tier == 0);
    let (Some(g), None) = (tops.next(), tops.next()) else { return None };
    let rows = table(t, stage.id, g)?;
    let tied = tied_from(&rows, 0)?;
    rows[0].play?;
    Some(settle(t, stage, g, &rows[tied], "They finished with the same record, so nobody has won yet.".into(), true))
}

/// The rows a person has to order, starting with this one: level by every number, or meant to be played off.
fn tied_from(rows: &[Row], i: usize) -> Option<std::ops::Range<usize>> {
    let play = rows[i].play.map(|p| rows[i..].iter().take_while(|r| r.play == Some(p)).count());
    let level = rows[i].level.then(|| rows[i..].iter().take_while(|r| r.rank == rows[i].rank).count());
    play.max(level).filter(|n| *n > 1).map(|n| i..i + n)
}

fn settle(t: &Tournament, stage: &Stage, group: usize, rows: &[Row], why: String, play: bool) -> NextStep {
    NextStep::SettleTie {
        stage: stage.id,
        group,
        group_name: stage.groups[group].name.clone(),
        teams: rows.iter().map(|r| TiedTeam { team: r.team, name: team_name(t, r.team) }).collect(),
        why,
        last_round: stage.rounds.1,
        play,
    }
}

/// The first round nobody has started, and the stage that has to be filled in before it can be.
fn waiting(t: &Tournament) -> Option<(u32, Option<&Stage>)> {
    let round = (1..=t.last_round()).find(|r| !t.started.contains(r) && !t.round_done(*r))?;
    Some((round, t.stages.iter().find(|s| round >= s.rounds.0 && s.groups.iter().any(|g| g.teams.is_none()))))
}

/// What one field has for the director to settle. Its title is settled when it is over, whatever the others do.
fn decision(t: &Tournament) -> Option<NextStep> {
    match waiting(t) {
        Some((_, Some(stage))) => brackets(t, stage),
        Some((_, None)) => changed_brackets(t).map(|x| x.1),
        None => title(t),
    }
}

fn next_step(t: &Tournament, live: &Live, decisions: &[Decision]) -> Option<NextStep> {
    let Some((round, undecided)) = waiting(t) else { return decisions.first().map(|d| d.step.clone()) };
    if let Some(stage) = undecided {
        // The rounds are everybody's, so one division's brackets hold up the start for all of them.
        let same = |d: &&Decision| d.division.as_ref().is_none_or(|x| Some(x.id) == stage.division);
        return decisions.iter().find(same).map(|d| d.step.clone());
    }
    // Starting it would settle on the old brackets without anybody choosing to.
    if let Some((_, step)) = t.each_field().iter().filter_map(|(_, field)| changed_brackets(field)).find(|x| x.0 == round) {
        return Some(step);
    }
    if unchecked(t, round) {
        return None;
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
        let rows = staying(t, s, g)?;
        for i in 0..rows.len() {
            let Some(tied) = tied_from(&rows, i) else { continue };
            let homes: Vec<_> = tied.clone().map(|k| home(s, g, k + 1)).collect();
            if homes.iter().all(|h| *h == homes[0]) {
                continue;
            }
            let play = rows[i].play.is_some();
            let same = if play { "These teams have the same record" } else { "Everything you compare is the same for these teams" };
            return Some(settle(t, t.stage(s)?, g, &rows[tied], format!("{same}, and {} decides who goes where.", ordinal(i + 1)), play));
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
            let Some(tied) = tied_from(&rows, i) else { continue };
            if tied.clone().all(|k| to(k + 1) == to(i + 1)) {
                continue;
            }
            let play = rows[i].play.is_some();
            let same = if play { "have the same record" } else { "are level on everything you compare" };
            return Some(NextStep::SettleTie {
                stage: *s,
                group: wild_group(t.stage(*s)?, *place),
                group_name: format!("{}-place teams", ordinal(*place)),
                teams: rows[tied].iter().map(|r| TiedTeam { team: r.team, name: team_name(t, r.team) }).collect(),
                last_round: t.stage(*s)?.rounds.1,
                why: format!("These teams {same}, and are competing for a wild card."),
                play,
            });
        }
    }

    let groups = stage
        .groups
        .iter()
        .map(|b| {
            let seats = b.slots.iter().map(|slot| match slot {
                Slot::Team { team } => Some(BracketSeat { team: *team, name: team_name(t, *team), from: String::new() }),
                Slot::Place { stage: s, group: g, place } => {
                    let rows = staying(t, *s, *g)?;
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
    let earlier = |g: &&Game| g.round < stage.rounds.0 && t.protests.contains_key(&g.id);
    let mut protested: Vec<u32> = t.games.iter().filter(earlier).map(|g| g.round).collect();
    protested.sort_unstable();
    protested.dedup();
    Some(NextStep::ConfirmBrackets { stage: stage.id, name: stage.name.clone(), first_round: stage.rounds.0, groups, protested, now: None })
}

/// Who the standings put in each of a stage's groups. `None` while a game or a tie leaves that open.
pub fn ranked(t: &Tournament, stage: StageId) -> Option<Vec<Vec<TeamId>>> {
    match brackets(t, t.stage(stage)?)? {
        NextStep::ConfirmBrackets { groups, .. } => Some(groups.iter().map(|g| g.seats.iter().map(|s| s.team).collect()).collect()),
        _ => None,
    }
}

/// Confirmed brackets that are still compared with the standings.
fn rechecked(t: &Tournament, s: &Stage) -> bool {
    s.groups.iter().all(|g| g.teams.is_some() && g.stand_ins.is_empty()) && s.groups.iter().any(|g| !g.ranked.is_empty()) && t.can_refill(s)
}

/// Starting this round would settle brackets that cannot be compared now, because a game they came from is open.
pub(crate) fn unchecked(t: &Tournament, round: u32) -> bool {
    let mut here = t.stages.iter().filter(|s| (s.rounds.0..=s.rounds.1).contains(&round) && rechecked(t, s));
    here.any(|s| s.groups.iter().flat_map(|g| &g.slots).filter_map(Slot::source).any(|from| !t.stage_done(from)))
}

/// Brackets the director has confirmed, whose standings then changed: a score was corrected or a team left.
/// Asked until the director answers or a round in them starts. The first of those rounds comes with it.
fn changed_brackets(t: &Tournament) -> Option<(u32, NextStep)> {
    t.stages.iter().filter(|s| rechecked(t, s)).find_map(|s| {
        let mut step = brackets(t, s)?;
        let NextStep::ConfirmBrackets { groups, now, .. } = &mut step else { return Some((s.rounds.0, step)) };
        let moved = s.groups.iter().enumerate().zip(groups.iter()).any(|((i, was), new)| {
            let new: Vec<TeamId> = new.seats.iter().map(|x| x.team).collect();
            // Where everybody in a group plays everybody else, their order in it changes nothing.
            if s.decides(i) { was.ranked != new } else { was.ranked.len() != new.len() || !was.ranked.iter().all(|x| new.contains(x)) }
        });
        *now = Some(s.groups.iter().map(|g| g.teams.clone().unwrap_or_default()).collect());
        moved.then_some((s.rounds.0, step))
    })
}

