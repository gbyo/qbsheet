//! The messages. Each is one JSON object.

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::staff::{StaffAct, StaffState};

pub const VERSION: u32 = 1;

/// How far one game log goes.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct Head {
    pub log: String,
    pub seq: u64,
    pub hash: String,
}

/// One entry of a game log. `body` is a JSON list of [`Op`]s, kept as text so its hash never depends on
/// how some library orders keys.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct WireEntry {
    pub seq: u64,
    pub hash: String,
    pub body: String,
}

/// What a scorekeeper's action did to the game.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
#[serde(tag = "op", rename_all = "kebab-case")]
pub enum Op {
    /// A scoring event. `after` is the id of the event it follows, or `None` for the start.
    Add { event: serde_json::Value, after: Option<String> },
    Replace { event: serde_json::Value },
    Remove { id: String },
    /// The scoresheet was opened: who is playing, by which rules. First in every log.
    /// `at` is when this attempt at the game began, on the device's clock and in milliseconds since 1970.
    /// A device carrying on from another puts it later than the one it follows. Of several logs for a
    /// game, the latest to begin is the one being scored, whatever order they arrive in.
    Begin {
        teams: [u32; 2],
        rules: RoomRules,
        #[serde(default)]
        at: u64,
    },
    /// Players typed in the room for one team.
    Roster { team: u32, players: Vec<String> },
    /// Where the game stands, for Director's Run screen.
    Summary { points: [i32; 2], question: u32 },
    Final { points: [i32; 2], tossups: Option<u32>, #[serde(default)] protest: bool, qbj: serde_json::Value },
    /// Something a newer Scorer sends. Stored, and otherwise ignored.
    #[serde(other)]
    Unknown,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
#[serde(tag = "t", rename_all = "kebab-case")]
pub enum FromScorer {
    Hello {
        v: u32,
        device: String,
        name: String,
        room: u32,
        /// From the room card, the first time.
        secret: Option<String>,
        /// Given to this device when it joined.
        key: Option<String>,
        logs: Vec<Head>,
        /// Who is holding it, as they typed it, for the director to see.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "types", ts(optional))]
        who: Option<String>,
    },
    Push { log: String, game: u32, entries: Vec<WireEntry> },
    /// The device that was scoring this game is gone, and this one carries on. Ask for what it recorded.
    Copy { game: u32 },
    /// Another device's result, read from the codes on its screen. The text is as that device would copy it.
    Hand { text: String },
    /// Ask the director to come. `at` is when the scorekeeper pressed it, and names the call.
    Call { reason: String, #[serde(default)] packet: bool, game: Option<u32>, at: i64 },
    /// The room does not need the director any more.
    CallOff,
    /// Something done on a staff device. `id` names it, however often it is sent.
    Act { id: String, act: StaffAct },
    /// A staff device wants to score in this room.
    Go { room: u32 },
    Ping,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
#[serde(rename_all = "kebab-case")]
pub enum Refused {
    /// The card or key is not from this tournament, or the director removed the device.
    NotAllowed,
    /// This Scorer is too old or too new.
    Version,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
#[serde(tag = "t", rename_all = "kebab-case")]
pub enum FromDirector {
    /// `key` replaces the card's secret from now on. `addresses` and `certificate` are how to find
    /// Director next time, which may differ from the card. `at` is as for [`Left`]. `host` is the
    /// director's own copy of the mailbox, to try before the one QBSheet hosts.
    Welcome {
        key: String,
        logs: Vec<Head>,
        addresses: Vec<String>,
        certificate: String,
        room: RoomState,
        at: i64,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "types", ts(optional))]
        host: Option<String>,
    },
    /// This room already has a device, so the director is being asked.
    Wait,
    No { why: Refused },
    /// Everything up to `seq` is on Director's disk.
    Ack { log: String, seq: u64, hash: String },
    /// Director holds something different at `seq`. Continue in a new log; both are kept.
    Fork { log: String, seq: u64 },
    Room {
        room: RoomState,
        at: i64,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "types", ts(optional))]
        host: Option<String>,
    },
    /// The bodies of the log Director last heard from for a game, in order. Empty if there is none.
    Copy { game: u32, entries: Vec<String> },
    /// What became of a result this device handed over, in words for the person holding it. `kept` is false
    /// if Director could not use it.
    Handed { title: String, score: Option<String>, text: String, kept: bool },
    /// What a staff device shows. Its `Welcome` and `Room` are about no room.
    Staff { staff: StaffState, at: i64 },
    /// An act is on Director's disk, or cannot be done and why.
    Did { id: String, problem: Option<String> },
    /// The card for the room a staff device asked for.
    Card { card: String },
    Pong,
}

/// A room's state as Director leaves it in the mailbox. `at` is when Director wrote it, by Director's own
/// clock, so a device can tell an old copy from a new one.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct Left {
    pub at: i64,
    pub room: RoomState,
    /// For staff devices. It names nobody in particular.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "types", ts(optional))]
    pub staff: Option<StaffState>,
}

/// Everything a room needs, including its later games, so it can carry on alone.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct RoomState {
    pub tournament: String,
    pub room: String,
    pub rules: RoomRules,
    pub games: Vec<RoomGame>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "types", ts(optional))]
    pub send: Option<SendTo>,
    /// This Director shows calls from rooms, so the button can be offered.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[cfg_attr(feature = "types", ts(optional, as = "Option<bool>"))]
    pub calls: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "types", ts(optional))]
    pub call: Option<RoomCalling>,
}

/// A call for the director that has reached Director.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct RoomCalling {
    pub reason: String,
    pub at: i64,
    /// Somebody is on the way.
    pub coming: bool,
    /// Who, if it is not the director.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "types", ts(optional))]
    pub who: Option<String>,
}

/// What the director asks scorekeepers to do with a result, besides leaving QBSheet to send it.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct SendTo {
    pub form: Option<SendForm>,
    pub email: Option<SendWay>,
    /// A shared folder.
    pub folder: Option<SendWay>,
    /// Shown after every game, in the director's own words.
    pub note: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct SendWay {
    /// The address to send to.
    pub to: String,
    /// After every game, rather than only when Director has not confirmed the result.
    pub always: bool,
}

/// A web form with a question that takes a copied result.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct SendForm {
    pub to: String,
    pub always: bool,
    /// Where the answers go in a link that opens the form already filled in. Without it, the result is pasted.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "types", ts(optional))]
    pub fill: Option<FormFill>,
}

/// Google's numbers for a form's questions. A link fills one in with `entry.<number>=<answer>`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct FormFill {
    pub result: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "types", ts(optional))]
    pub room: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "types", ts(optional))]
    pub round: Option<String>,
}

/// The same fields as the engine's `Rules`. This crate does not know about tournaments.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct RoomRules {
    pub tossups: u32,
    pub tossup: i32,
    pub power: Option<i32>,
    pub super_power: Option<i32>,
    pub neg: Option<i32>,
    /// Any other values a tossup answer can have.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[cfg_attr(feature = "types", ts(optional, as = "Option<Vec<i32>>"))]
    pub more: Vec<i32>,
    pub bonuses: bool,
    pub bouncebacks: bool,
    pub bonus_parts: u32,
    pub bonus_part: i32,
    /// The most a bonus is worth, when its parts are worth different amounts.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "types", ts(optional))]
    pub bonus_total: Option<i32>,
    pub overtime: u32,
    pub overtime_bonuses: bool,
    pub lightning: bool,
    pub players: u32,
    pub timed: bool,
    /// Stop for halftime halfway through the tossups.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[cfg_attr(feature = "types", ts(optional, as = "Option<bool>"))]
    pub halves: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "types", ts(optional))]
    pub half_minutes: Option<u32>,
    /// How many each team may call in a game.
    #[serde(default, skip_serializing_if = "none")]
    #[cfg_attr(feature = "types", ts(optional, as = "Option<u32>"))]
    pub timeouts: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "types", ts(optional))]
    pub timeout_seconds: Option<u32>,
    /// Players may only change at a break, in a timeout or before overtime.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[cfg_attr(feature = "types", ts(optional, as = "Option<bool>"))]
    pub subs_at_breaks: bool,
    /// The parts of a game, in order. Empty for an ordinary game of tossups.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[cfg_attr(feature = "types", ts(optional, as = "Option<Vec<RoomPart>>"))]
    pub parts: Vec<RoomPart>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "types", ts(optional))]
    pub overtime_first_to: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "types", ts(optional))]
    pub ends_above: Option<i32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "types", ts(optional))]
    pub bonus_limit: Option<u32>,
}

fn none(n: &u32) -> bool {
    *n == 0
}

/// The same fields as the engine's `Part`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
#[serde(tag = "kind", rename_all = "kebab-case")]
pub enum RoomPart {
    Tossups {
        count: u32,
        bonuses: bool,
        /// The break after it. Empty to go straight on.
        then: String,
    },
    /// Questions for one team at a time.
    Turns {
        name: String,
        /// Turns for each team.
        each: u32,
        /// Answers in one turn.
        answers: u32,
        /// Points for each answer.
        points: i32,
        /// The other team may answer what the first one missed.
        rebound: bool,
        /// Extra points for a whole turn right.
        sweep: i32,
        seconds: Option<u32>,
        then: String,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
#[serde(rename_all = "kebab-case")]
pub enum RoomGameState {
    /// Its round has not been started by the director.
    Later,
    Ready,
    /// Counted.
    Accepted,
    /// The director is looking at the result.
    Checking,
    /// The director turned down or erased the score, and needs another.
    Again,
    /// Nobody plays this one.
    Off,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct RoomGame {
    pub id: u32,
    pub round: u32,
    /// Which questions to read, if the director has said.
    #[serde(default)]
    pub packet: Option<String>,
    /// Played only to separate two teams that are level, so it has no packet of its own.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[cfg_attr(feature = "types", ts(optional, as = "Option<bool>"))]
    pub tiebreaker: bool,
    pub teams: [RoomTeam; 2],
    pub state: RoomGameState,
    /// The score Director counted.
    pub points: Option<[i32; 2]>,
    /// Some device has scored at least one tossup of it.
    pub begun: bool,
    /// When its round is planned to start, in minutes after midnight.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "types", ts(optional))]
    pub planned: Option<u32>,
    /// Who the director put in the room for it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "types", ts(optional))]
    pub moderator: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "types", ts(optional))]
    pub scorekeeper: Option<String>,
    /// The rules it began with, when the tournament's have changed since.
    pub rules: Option<RoomRules>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct RoomTeam {
    pub id: u32,
    pub name: String,
    pub players: Vec<String>,
}

/// Each entry's hash covers the one before it, so equal heads mean equal logs.
pub fn entry_hash(previous: &str, log: &str, seq: u64, body: &str) -> String {
    let digest = Sha256::digest(format!("{previous}\n{log}\n{seq}\n{body}"));
    digest.iter().map(|b| format!("{b:02x}")).collect()
}
