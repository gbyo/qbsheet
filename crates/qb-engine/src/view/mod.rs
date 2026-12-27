//! What each screen shows. The app draws these and decides nothing.

mod run;
mod setup;
mod standings;

pub use run::*;
pub use setup::*;
pub use standings::*;

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use crate::model::*;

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
    /// Asking to join a room that already has a device.
    pub waiting: bool,
}

/// What the hub knows about rooms right now. None of it is saved in the tournament.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct Live {
    pub games: BTreeMap<GameId, LiveGame>,
    pub devices: Vec<LiveDevice>,
    /// Things a room sent that could not be placed, in plain words.
    pub notices: Vec<String>,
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
    let slot = |seat: usize| {
        t.stage(game.stage)
            .and_then(|s| s.groups.get(game.group))
            .and_then(|g| g.slots.get(seat))
            .map_or_else(|| "To be decided".into(), |s| slot_label(t, s))
    };
    [slot(game.seats[0]), slot(game.seats[1])]
}
