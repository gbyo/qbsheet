//! What each room is told, and what the Rooms screen shows.

use qb_engine::view::Live;
use qb_engine::{Game, RoomId, Rules, Tournament};
use qb_link::proto::{RoomGame, RoomGameState, RoomRules, RoomState, RoomTeam};
use serde::{Deserialize, Serialize};

/// The room's whole day as far as it is known, so it can keep going if it loses contact.
pub fn state(t: &Tournament, live: &Live, room: RoomId) -> RoomState {
    let mut games: Vec<&Game> = t.games.iter().filter(|g| g.room == Some(room)).collect();
    games.sort_by_key(|g| g.round);
    let rules = |r: &Rules| RoomRules {
        tossups: r.tossups,
        tossup: r.tossup,
        power: r.power,
        super_power: r.super_power,
        neg: r.neg,
        bonuses: r.bonuses,
        bouncebacks: r.bouncebacks,
        bonus_parts: r.bonus_parts,
        bonus_part: r.bonus_part,
        overtime: r.overtime,
        overtime_bonuses: r.overtime_bonuses,
        lightning: r.lightning,
        players: r.players,
        timed: r.timed,
    };
    RoomState {
        tournament: t.name.clone(),
        room: t.room(room).map_or(String::new(), |r| r.name.clone()),
        rules: rules(&t.rules),
        games: games
            .into_iter()
            .filter_map(|g| {
                let sides = t.sides(g)?;
                let team = |i: usize| {
                    let x = t.team(sides[i])?;
                    Some(RoomTeam { id: x.id, name: x.name.clone(), players: x.players.iter().map(|p| p.name.clone()).collect() })
                };
                let result = t.results.get(&g.id);
                let state = if t.held.iter().any(|h| h.game == g.id) {
                    RoomGameState::Checking
                } else if result.is_some() {
                    RoomGameState::Accepted
                } else if t.is_off(g) {
                    RoomGameState::Off
                } else if t.again.contains(&g.id) {
                    RoomGameState::Again
                } else if t.started.contains(&g.round) || live.games.contains_key(&g.id) {
                    RoomGameState::Ready
                } else {
                    RoomGameState::Later
                };
                Some(RoomGame {
                    id: g.id,
                    round: g.round,
                    packet: t.packet(g.round).map(str::to_string),
                    teams: [team(0)?, team(1)?],
                    state,
                    points: result.map(|r| r.points),
                    begun: live.games.get(&g.id).is_some_and(|l| l.question > 0),
                    rules: t.begun.get(&g.id).filter(|b| b.rules != t.rules).map(|b| rules(&b.rules)),
                })
            })
            .collect(),
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct RoomsView {
    pub name: String,
    /// What to type on a device without a camera, such as `192.168.7.137:4780`.
    pub address: Option<String>,
    pub rooms: Vec<RoomCard>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct RoomCard {
    pub id: RoomId,
    pub name: String,
    /// The QR code's contents.
    pub link: String,
    pub devices: Vec<RoomDevice>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct RoomDevice {
    pub id: String,
    pub name: String,
    pub connected: bool,
    pub last_heard: Option<i64>,
    pub waiting: bool,
}
