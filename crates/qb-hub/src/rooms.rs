//! What each room is told, and what the Rooms screen shows.

use std::collections::BTreeMap;

use qb_engine::view::{Joining, Live};
use qb_engine::{Game, Job, HoldReason, Protest, RoomId, Rules, Tournament};
use qb_link::routes::mailbox::MailboxStatus;
use qb_link::proto::{RoomCalling, RoomGame, RoomMessage, RoomProtest, RoomGameState, RoomRules, RoomState, RoomTeam, SendTo};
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

/// How rooms that use QBSheet get their games and send results. Like [`Way`], it mostly decides what Director
/// shows: a device with a door card can connect whichever is chosen.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
#[serde(rename_all = "kebab-case")]
pub enum Connect {
    /// Through the internet mailbox, and directly where that works.
    Automatic,
    /// Only on the same Wi-Fi as this computer. The mailbox is off.
    Wifi,
    /// Each room gets its games in a link and sends every result back by hand.
    Links,
}

/// The way for every room, and the rooms that differ.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Ways {
    pub all: Way,
    pub rooms: BTreeMap<RoomId, Way>,
    /// Rooms get links instead of connecting.
    #[serde(default)]
    pub links: bool,
    /// The director has been through the choices, so the screen shows them in short.
    #[serde(default)]
    pub settled: bool,
}
impl Ways {
    pub fn of(&self, room: RoomId) -> Way {
        self.rooms.get(&room).copied().unwrap_or(self.all)
    }
    pub fn set(&mut self, room: Option<RoomId>, way: Way) {
        match room {
            None => (self.all, self.rooms) = (way, BTreeMap::new()),
            Some(r) if way == self.all => drop(self.rooms.remove(&r)),
            Some(r) => drop(self.rooms.insert(r, way)),
        }
    }
}

/// The two are the same fields, so a rule added to both needs nothing here.
pub fn wire_rules(r: &Rules) -> RoomRules {
    serde_json::to_value(r).and_then(serde_json::from_value).expect("the engine's rules are a room's rules")
}
pub fn engine_rules(r: &RoomRules) -> Rules {
    serde_json::to_value(r).and_then(serde_json::from_value).expect("a room's rules are the engine's rules")
}

/// The room's whole day as far as it is known, so it can keep going if it loses contact.
pub fn state(t: &Tournament, live: &Live, send: &SendTo, room: RoomId) -> RoomState {
    let mut games: Vec<&Game> = t.games.iter().filter(|g| g.room == Some(room)).collect();
    games.sort_by_key(|g| (g.round, g.tiebreaker));
    RoomState {
        tournament: t.name.clone(),
        room: t.room(room).map_or(String::new(), |r| r.name.clone()),
        rules: wire_rules(&t.rules),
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
                    division: t.division_name(g).map(str::to_string),
                    packet: t
                        .packet_for(g)
                        .filter(|_| !g.tiebreaker || t.read.get(&g.id).is_some_and(|r| r.packet.is_some()))
                        .map(str::to_string),
                    tiebreaker: g.tiebreaker,
                    teams: [team(0)?, team(1)?],
                    state,
                    points: result.map(|r| r.points),
                    begun: live.games.get(&g.id).is_some_and(|l| l.question > 0),
                    planned: t.planned(g.round).filter(|_| !g.tiebreaker),
                    moderator: t.official(g, Job::Moderator).map(|p| p.name.clone()),
                    scorekeeper: t.official(g, Job::Scorekeeper).map(|p| p.name.clone()),
                    rules: t.begun.get(&g.id).filter(|b| b.rules != t.rules).map(|b| wire_rules(&b.rules)),
                })
            })
            .collect(),
        calls: true,
        call: live.calls.iter().find(|c| c.room == room).map(|c| RoomCalling { reason: c.reason.clone(), at: c.at, coming: c.coming, who: c.who.clone() }),
        send: (*send != SendTo::default()).then(|| send.clone()),
        messages: live
            .messages
            .iter()
            .filter(|m| m.room.is_none_or(|r| r == room))
            .map(|m| RoomMessage { at: m.at, text: m.text.clone(), seen: m.seen.contains(&room) })
            .collect(),
    }
}

/// What a room says its protests are about, fit to store and show.
pub fn engine_protests(sent: Vec<RoomProtest>) -> Vec<Protest> {
    let clip = crate::core::clip;
    let fit = |p: RoomProtest| Protest { question: p.question, team: p.team.filter(|t| *t < 2), about: clip(&p.about, 40), text: clip(&p.text, 500) };
    sent.into_iter().take(20).map(fit).collect()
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
    pub connect: Connect,
    /// The director has been through the choices on this screen.
    pub settled: bool,
    pub joining: Vec<Joining>,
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
    pub closed: bool,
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

#[cfg(test)]
mod tests {
    use super::*;
    use qb_engine::Part;

    #[test]
    fn every_rule_reaches_a_room_and_comes_back() {
        let turns = Part::Turns {
            name: "Directed".into(),
            each: 10,
            answers: 1,
            points: 10,
            rebound: true,
            sweep: 20,
            seconds: Some(5),
            then: "Halftime".into(),
        };
        let rules = Rules {
            super_power: Some(20),
            more: vec![2],
            bonus_total: Some(40),
            halves: true,
            half_minutes: Some(9),
            timeouts: 1,
            timeout_seconds: Some(30),
            subs_at_breaks: true,
            parts: vec![Part::Tossups { count: 15, bonuses: false, then: String::new() }, turns],
            overtime_first_to: Some(2),
            ends_above: Some(500),
            bonus_limit: Some(20),
            ..Rules::default()
        };
        assert_eq!(engine_rules(&wire_rules(&rules)), rules);
        assert_eq!(engine_rules(&wire_rules(&Rules::default())), Rules::default());
    }
}
