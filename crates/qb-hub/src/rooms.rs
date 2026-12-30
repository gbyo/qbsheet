//! What each room is told, and what the Rooms screen shows.

use std::collections::BTreeMap;

use qb_engine::view::Live;
use qb_engine::{Game, HoldReason, RoomId, Rules, Tournament};
use qb_link::routes::mailbox::MailboxStatus;
use qb_link::proto::{RoomGame, RoomGameState, RoomRules, RoomState, RoomTeam, SendTo};
use serde::{Deserialize, Serialize};

use crate::live::LiveView;

/// How a room keeps score. It only decides what Director shows for the room: a device with a door card can
/// always connect, so changing this in the middle of the day breaks nothing.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
#[serde(rename_all = "kebab-case")]
pub enum Way {
    #[default]
    Qbsheet,
    Paper,
    /// Another program that exports QBJ.
    App,
}

/// The way for every room, and the rooms that differ.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Ways {
    pub all: Way,
    pub rooms: BTreeMap<RoomId, Way>,
}
impl Ways {
    pub fn of(&self, room: RoomId) -> Way {
        self.rooms.get(&room).copied().unwrap_or(self.all)
    }
    pub fn set(&mut self, room: Option<RoomId>, way: Way) {
        match room {
            None => *self = Ways { all: way, rooms: BTreeMap::new() },
            Some(r) if way == self.all => drop(self.rooms.remove(&r)),
            Some(r) => drop(self.rooms.insert(r, way)),
        }
    }
}

/// The room's whole day as far as it is known, so it can keep going if it loses contact.
pub fn state(t: &Tournament, live: &Live, send: &SendTo, room: RoomId) -> RoomState {
    let mut games: Vec<&Game> = t.games.iter().filter(|g| g.room == Some(room)).collect();
    games.sort_by_key(|g| (g.round, g.tiebreaker));
    let rules = |r: &Rules| RoomRules {
        tossups: r.tossups,
        tossup: r.tossup,
        power: r.power,
        super_power: r.super_power,
        more: r.more.clone(),
        neg: r.neg,
        bonuses: r.bonuses,
        bouncebacks: r.bouncebacks,
        bonus_parts: r.bonus_parts,
        bonus_part: r.bonus_part,
        bonus_total: r.bonus_total,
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
                let held = || t.held.iter().filter(|h| h.game == g.id);
                let state = if held().any(|h| !h.reason.is_imported()) {
                    RoomGameState::Checking
                } else if result.is_none() && !t.is_off(g) && t.again.contains(&g.id) {
                    // The room's own score was turned down. A file still waiting does not change that.
                    RoomGameState::Again
                // Another room's device cannot stop this room from scoring its game.
                } else if held().any(|h| h.reason != HoldReason::OtherRoom) {
                    RoomGameState::Checking
                } else if result.is_some() {
                    RoomGameState::Accepted
                } else if t.is_off(g) {
                    RoomGameState::Off
                } else if t.started.contains(&g.round) || live.games.contains_key(&g.id) {
                    RoomGameState::Ready
                } else {
                    RoomGameState::Later
                };
                Some(RoomGame {
                    id: g.id,
                    round: g.round,
                    packet: t.packet(g.round).filter(|_| !g.tiebreaker).map(str::to_string),
                    tiebreaker: g.tiebreaker,
                    teams: [team(0)?, team(1)?],
                    state,
                    points: result.map(|r| r.points),
                    begun: live.games.get(&g.id).is_some_and(|l| l.question > 0),
                    rules: t.begun.get(&g.id).filter(|b| b.rules != t.rules).map(|b| rules(&b.rules)),
                })
            })
            .collect(),
        send: (*send != SendTo::default()).then(|| send.clone()),
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct RoomsView {
    pub name: String,
    /// What to type on a device without a camera when there is no internet, such as `192.168.7.137:4780`.
    pub address: Option<String>,
    /// The internet mailbox. `None` if this Director was started without one.
    pub mailbox: Option<MailboxStatus>,
    /// The director's own copy of it, if they deployed one. The hosted one stays as a spare.
    pub own_mailbox: Option<OwnMailbox>,
    pub live: LiveView,
    /// Where rooms are told to send files.
    pub send: SendTo,
    /// How rooms keep score, unless a room says otherwise.
    pub way: Way,
    pub rooms: Vec<RoomCard>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct OwnMailbox {
    pub host: String,
    pub status: MailboxStatus,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct RoomCard {
    pub id: RoomId,
    pub name: String,
    /// The QR code's contents.
    pub link: String,
    /// What to type at qbsheet.com/join. `None` while that cannot work.
    pub code: Option<String>,
    pub devices: Vec<RoomDevice>,
    pub way: Way,
    /// Its games in a link, for a room that cannot connect at all.
    pub copy: Option<RoomCopyLink>,
    /// What to print on its scoresheets, for a room that uses paper.
    pub paper: Option<RoomState>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct RoomCopyLink {
    pub link: String,
    pub version: u32,
    /// When that version was made. Milliseconds since 1970.
    pub at: i64,
    /// The version the director last copied. An older one than `version` is out of date.
    pub given: Option<u32>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct RoomDevice {
    pub id: String,
    pub name: String,
    pub connected: bool,
    pub last_heard: Option<i64>,
    pub waiting: bool,
    /// See [`qb_engine::view::LiveDevice::number`].
    pub number: Option<String>,
}
