//! What each screen shows. The app draws these and decides nothing.

mod awards;
mod desk;
mod qbj;
mod reports;
mod run;
mod setup;
mod yft;

pub use awards::{AwardReport, PlayerAward, PlayerWinner, TeamAward, TeamWinner};
pub use desk::*;
pub use qbj::qbj;
pub use reports::*;
pub use run::*;
pub use setup::*;
pub use yft::yft;

use std::collections::{BTreeMap, BTreeSet};

use serde::{Deserialize, Serialize};

use crate::desk::Job;
use crate::model::*;
use crate::swaps::Style;

/// A game as the room's device reports it, before it is final.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct LiveGame {
    pub points: [i32; 2],
    pub question: u32,
}

/// A scoring device that has joined a room, or wants to.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct LiveDevice {
    pub id: String,
    pub name: String,
    pub room: RoomId,
    pub connected: bool,
    /// Milliseconds since 1970.
    pub last_heard: Option<i64>,
    /// Asking to join: the room already has a device, or this one was not let in by scanning its code.
    pub waiting: bool,
    /// It typed the room's code, and shows this number. The director compares it before letting it in.
    pub number: Option<String>,
    /// Who is holding it, as they typed it or as the staff list has it.
    pub who: Option<String>,
}

/// A room that asked for the director.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct LiveCall {
    pub room: RoomId,
    /// What the scorekeeper chose, such as "A player is missing".
    pub reason: String,
    /// It is about the packet, so Director can offer to change it.
    pub packet: bool,
    pub game: Option<GameId>,
    /// Milliseconds since 1970.
    pub at: i64,
    /// Somebody told the room that they are on the way.
    pub coming: bool,
    /// Who, if it is not the director.
    #[serde(default)]
    pub who: Option<String>,
    /// It needs a ruling, so only somebody directing can say that it is done with, or the room itself.
    #[serde(default)]
    pub ruling: bool,
}

/// Something the director told rooms.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct LiveMessage {
    /// Milliseconds since 1970. No two have the same.
    pub at: i64,
    pub text: String,
    /// `None` for every room.
    pub room: Option<RoomId>,
    /// Rooms where somebody has read it.
    #[serde(default)]
    pub seen: BTreeSet<RoomId>,
}

/// What the hub knows about rooms right now. None of it is saved in the tournament.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct Live {
    pub games: BTreeMap<GameId, LiveGame>,
    pub devices: Vec<LiveDevice>,
    /// Things a room sent that could not be placed, in plain words.
    pub notices: Vec<String>,
    /// Oldest first.
    #[serde(default)]
    pub calls: Vec<LiveCall>,
    /// What the director told rooms lately, oldest first.
    #[serde(default)]
    pub messages: Vec<LiveMessage>,
    /// When each round was started, in milliseconds since 1970.
    #[serde(default)]
    pub began: BTreeMap<u32, i64>,
}

/// The name a scoresheet gives for this job, or the one the director gave it to. A forfeit had nobody.
fn official(t: &Tournament, game: &Game, result: &GameResult, job: Job) -> Option<String> {
    let key = if job == Job::Moderator { "moderator" } else { "scorekeeper" };
    let said = result.qbj.as_ref().and_then(|q| q.get(key)).and_then(serde_json::Value::as_str).map(str::trim).filter(|x| !x.is_empty());
    let given = || t.official(game, job).filter(|_| result.outcome == Outcome::Played).map(|p| p.name.clone());
    said.map(str::to_string).or_else(given)
}

fn team_name(t: &Tournament, id: TeamId) -> String {
    t.team(id).map_or_else(|| "Unknown team".into(), |x| x.name.clone())
}

/// "1st in Pool A", or the group's own place when the field is one group.
pub fn slot_label(t: &Tournament, slot: &Slot) -> String {
    match slot {
        Slot::Team { team } => team_name(t, *team),
        Slot::Place { stage, group, place } => {
            let nth = ordinal(*place);
            match t.stage(*stage) {
                Some(s) if s.groups.len() > 1 => format!("{nth} in {}", s.groups[*group].name),
                _ => format!("{nth} place"),
            }
        }
        Slot::Wild { place, nth, .. } => {
            format!("Wild card {nth} ({} place)", ordinal(*place))
        }
    }
}

pub fn ordinal(n: usize) -> String {
    let suffix = match (n % 10, n % 100) {
        (_, 11..=13) => "th",
        (1, _) => "st",
        (2, _) => "nd",
        (3, _) => "rd",
        _ => "th",
    };
    format!("{n}{suffix}")
}

/// The two names on a game, using places where the teams are not known yet.
pub fn side_names(t: &Tournament, game: &Game) -> [String; 2] {
    if let Some([a, b]) = t.sides(game) {
        return [team_name(t, a), team_name(t, b)];
    }
    if t.stage(game.stage).is_some_and(|s| s.cards) {
        return game.seats.map(|seat| format!("Card {}", seat + 1));
    }
    let group = t.stage(game.stage).and_then(|s| s.groups.get(game.group));
    let style = group.map(|g| g.style).unwrap_or_default();
    if style == Style::Swiss {
        return ["To be decided".into(), "To be decided".into()];
    }
    if style.is_bracket() {
        return game.seats.map(|seat| {
            let before = t
                .games
                .iter()
                .filter(|x| x.stage == game.stage && x.group == game.group && x.round < game.round && x.seats.contains(&seat) && !x.tiebreaker)
                .max_by_key(|x| x.round);
            let Some(before) = before else {
                return group.map_or(String::new(), |g| match g.teams.as_ref().and_then(|m| m.get(seat)) {
                    Some(id) => team_name(t, *id),
                    None => g.slots.get(seat).map_or(String::new(), |s| slot_label(t, s)),
                });
            };
            let how = if seat == before.seats[0].min(before.seats[1]) { "Winner" } else { "Loser" };
            let room = before.room.and_then(|r| t.room(r)).map_or(String::new(), |r| format!(", {}", r.name));
            match t.sides(before) {
                Some([a, b]) => format!("{how} of {} and {}", team_name(t, a), team_name(t, b)),
                None => format!("{how} of round {}{room}", before.round),
            }
        });
    }
    let slot = |seat: usize| {
        t.stage(game.stage)
            .and_then(|s| s.groups.get(game.group))
            .and_then(|g| g.slots.get(seat))
            .map_or_else(|| "To be decided".into(), |s| slot_label(t, s))
    };
    [slot(game.seats[0]), slot(game.seats[1])]
}
