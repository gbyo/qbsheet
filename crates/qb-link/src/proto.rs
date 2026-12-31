//! The messages. Each is one JSON object.

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::staff::{StaffAct, StaffState};

/// Goes up when a message changes in a way the other side has to know about. Something new that can safely be
/// ignored needs no new number.
pub const VERSION: u32 = 1;
/// The oldest Scorer this can work with. Scorer updates itself and an installed Director does not, so they
/// often differ. Raise it only when an older one would get a game wrong, such as by not knowing a rule.
pub const OLDEST: u32 = 1;

/// Whether the two can work together. Each says its own version and the oldest it can work with. One that does
/// not say works only with its own.
pub fn fits(v: u32, oldest: Option<u32>) -> bool {
    v >= OLDEST && oldest.unwrap_or(v) <= VERSION
}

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
    /// The scoring rules as corrected in the room, in the Scorer's own form. A device carrying the game on
    /// scores by these instead of the rules the game began with. Director only keeps it.
    Format { format: serde_json::Value },
    /// Players typed in the room for one team.
    Roster { team: u32, players: Vec<String> },
    /// Where the game stands, for Director's Run screen.
    Summary { points: [i32; 2], question: u32 },
    /// `protest` says one is not settled, and `protests` what each is about.
    Final {
        points: [i32; 2],
        tossups: Option<u32>,
        #[serde(default)]
        protest: bool,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        #[cfg_attr(feature = "types", ts(optional, as = "Option<Vec<RoomProtest>>"))]
        protests: Vec<RoomProtest>,
        qbj: serde_json::Value,
    },
    /// Something a newer Scorer sends. Stored, and otherwise ignored.
    #[serde(other)]
    Unknown,
}

/// A protest nobody has settled. The same fields as the engine's `Protest`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct RoomProtest {
    pub question: u32,
    /// Which of the game's two teams protested.
    pub team: Option<u8>,
    /// The kind of thing, such as "Tossup answer".
    pub about: String,
    pub text: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
#[serde(tag = "t", rename_all = "kebab-case")]
pub enum FromScorer {
    Hello {
        v: u32,
        /// The oldest Director this Scorer can work with. See [`fits`].
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "types", ts(optional))]
        oldest: Option<u32>,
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
        /// The newest host this device has heard from. See [`FromDirector::Welcome`].
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "types", ts(optional))]
        term: Option<u64>,
    },
    Push { log: String, game: u32, entries: Vec<WireEntry> },
    /// The device that was scoring this game is gone, and this one carries on. Ask for what it recorded.
    Copy { game: u32 },
    /// Another device's result, read from the codes on its screen. The text is as that device would copy it.
    Hand { text: String },
    /// Ask the director to come. `at` is when the scorekeeper pressed it, and names the call.
    /// `ruling` says that only somebody directing can settle it.
    Call {
        reason: String,
        #[serde(default)]
        packet: bool,
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        #[cfg_attr(feature = "types", ts(optional, as = "Option<bool>"))]
        ruling: bool,
        game: Option<u32>,
        at: i64,
    },
    /// The room does not need the director any more.
    CallOff,
    /// Something done on a staff device. `id` names it, however often it is sent. `at` is when it was done, by
    /// Director's clock: it can arrive after something done later.
    Act {
        id: String,
        #[serde(default)]
        at: i64,
        act: StaffAct,
    },
    /// A staff device wants to score in this room.
    Go { room: u32 },
    /// Somebody in the room has read the director's message sent `at` that time.
    Seen { at: i64 },
    /// Somebody directing asks for something, as Director's own window would. `id` names it, however often it is
    /// sent. See [`crate::direct`].
    Ask { id: String, route: String, body: serde_json::Value },
    /// Whether that was done, from a device that lost its connection before it heard.
    WasDone { id: String },
    /// Show this in one of its views and keep it up to date, or nothing any more.
    Look { view: u32, what: Option<serde_json::Value> },
    /// Send the pages that Director's own window runs.
    SendPages,
    Ping,
    /// Something a newer Scorer says. Ignored.
    #[serde(other)]
    Unknown,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
#[serde(rename_all = "kebab-case")]
pub enum Refused {
    /// The card or key is not from this tournament, or the director removed the device.
    NotAllowed,
    /// This Scorer is too old or too new.
    Version,
    /// Another computer runs the tournament now. The device keeps looking for it.
    Moved,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
#[serde(tag = "t", rename_all = "kebab-case")]
pub enum FromDirector {
    /// `key` replaces the card's secret from now on. `addresses` and `certificate` are how to find
    /// Director next time, which may differ from the card. `at` is as for [`Left`]. `host` is the
    /// director's own copy of the mailbox, to try before the one QBSheet hosts. `term` goes up each time
    /// another computer takes the tournament over, so a device ignores one that says less than it has heard.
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
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "types", ts(optional))]
        term: Option<u64>,
    },
    /// This room already has a device, so the director is being asked.
    Wait,
    /// `v` is Director's own version, so that the device can tell which of the two is out of date.
    No {
        why: Refused,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "types", ts(optional))]
        v: Option<u32>,
    },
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
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "types", ts(optional))]
        term: Option<u64>,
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
    /// As `Welcome`, for a device that somebody directs from. `pages` names what it should be running.
    Directing {
        name: String,
        tournament: String,
        pages: Option<String>,
        addresses: Vec<String>,
        certificate: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "types", ts(optional))]
        host: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "types", ts(optional))]
        term: Option<u64>,
    },
    /// What became of an `Ask`. Without `ok`, the body is why not.
    Answer { id: String, ok: bool, body: serde_json::Value },
    /// Whether an earlier `Ask` was carried out.
    Done { id: String, done: bool },
    /// What a view shows now, made small. See [`crate::direct::squeeze`].
    Shown { view: u32, z: String },
    /// One piece of the pages. Joined, they are also made small.
    Pages { name: String, part: u32, parts: u32, z: String },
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
    /// As in [`FromDirector::Welcome`].
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "types", ts(optional))]
    pub term: Option<u64>,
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
    /// What the director has told this room lately, oldest first.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[cfg_attr(feature = "types", ts(optional, as = "Option<Vec<RoomMessage>>"))]
    pub messages: Vec<RoomMessage>,
}

/// Something the director told rooms.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct RoomMessage {
    /// When it was sent, in milliseconds since 1970. No two have the same.
    pub at: i64,
    pub text: String,
    /// Somebody in this room has read it.
    pub seen: bool,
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
    /// "JV", when there are divisions. One room can have another next round.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "types", ts(optional))]
    pub division: Option<String>,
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn versions_meet_in_the_middle() {
        assert!(fits(VERSION, Some(OLDEST)));
        assert!(fits(VERSION, None));
        // A newer Scorer that can still work with this Director, and one that cannot.
        assert!(fits(VERSION + 5, Some(VERSION)));
        assert!(!fits(VERSION + 5, Some(VERSION + 1)));
        assert!(!fits(VERSION + 1, None));
        assert!(!fits(OLDEST - 1, Some(OLDEST - 1)));
    }

    /// Word for word what the first version says. An installed Director goes on saying and hearing these, so if
    /// this fails, the change needs a new version and not a new test.
    #[test]
    fn the_first_versions_messages_are_still_understood() {
        let from_scorer = [
            r#"{"t":"hello","v":1,"device":"abcdefgh","name":"iPad","room":3,"secret":"00","key":null,"logs":[{"log":"l","seq":1,"hash":"h"}]}"#,
            r#"{"t":"push","log":"l","game":7,"entries":[{"seq":1,"hash":"h","body":"[]"}]}"#,
            r#"{"t":"copy","game":7}"#,
            r#"{"t":"hand","text":"x"}"#,
            r#"{"t":"call","reason":"r","packet":true,"game":null,"at":5}"#,
            r#"{"t":"call-off"}"#,
            r#"{"t":"seen","at":5}"#,
            r#"{"t":"ping"}"#,
        ];
        for text in from_scorer {
            let m: FromScorer = serde_json::from_str(text).expect(text);
            assert_ne!(m, FromScorer::Unknown, "{text}");
        }
        let op = r#"{"op":"final","points":[1,2],"tossups":20,"protest":true,"qbj":{}}"#;
        assert!(matches!(serde_json::from_str(op), Ok(Op::Final { protest: true, .. })));
        let from_director = [
            r#"{"t":"wait"}"#,
            r#"{"t":"no","why":"version"}"#,
            r#"{"t":"ack","log":"l","seq":1,"hash":"h"}"#,
            r#"{"t":"fork","log":"l","seq":1}"#,
            r#"{"t":"copy","game":1,"entries":[]}"#,
            r#"{"t":"pong"}"#,
        ];
        for text in from_director {
            serde_json::from_str::<FromDirector>(text).expect(text);
        }
    }

    #[test]
    fn something_new_is_ignored_and_does_not_end_the_connection() {
        let text = r#"{"t":"wave","from":"the future","how":[1,2]}"#;
        assert_eq!(serde_json::from_str::<FromScorer>(text).unwrap(), FromScorer::Unknown);
    }
}
