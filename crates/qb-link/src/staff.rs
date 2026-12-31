//! What a device that signed in with the staff code hears and says. See docs/director-v2/SPEC.md, section 6.15.

use serde::{Deserialize, Serialize};

/// The staff code's place on the link, beside the rooms. The engine numbers rooms from 1.
pub const STAFF: u32 = 0;

/// What the director lets staff do, besides scoring a room.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
#[serde(default)]
pub struct StaffJobs {
    pub check_in: bool,
    /// Answer rooms' calls and move buzzers.
    pub help: bool,
    /// Type final scores from paper.
    pub scores: bool,
    /// Show who to phone about each school.
    pub phones: bool,
    /// Show what each school owes, and mark it paid.
    pub fees: bool,
    /// People on the director's network can ask to join without the code.
    pub near: bool,
}
impl Default for StaffJobs {
    fn default() -> Self {
        StaffJobs { check_in: true, help: true, scores: false, phones: false, fees: false, near: true }
    }
}

/// Something done on a staff device. Doing one twice does no harm.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
#[serde(tag = "do", rename_all = "kebab-case")]
pub enum StaffAct {
    /// Whoever holds this device is this person on the staff list.
    Me { person: u32 },
    /// They are not on the list.
    New { name: String },
    Team { team: u32, here: bool },
    Person { person: u32, here: bool },
    /// The school paid all it `owed`, in cents, as the device showed it.
    Paid { school: String, owed: i32 },
    /// On the way to a room that called at this time, or done there.
    Call { room: u32, at: i64, coming: bool },
    /// `None` takes the set out of its room.
    Buzzers { thing: u32, room: Option<u32> },
    Score { game: u32, points: [i32; 2] },
    /// Answer a device that asks to join.
    Join { device: String, allow: bool },
}

/// Everything a staff device shows. What it may not do or see is left empty.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct StaffState {
    pub tournament: String,
    pub jobs: StaffJobs,
    /// Who holds this device, once they have said.
    pub me: Option<u32>,
    /// It may let others in.
    pub lead: bool,
    pub people: Vec<StaffPerson>,
    /// Where this person works.
    pub duties: Vec<StaffDuty>,
    pub rooms: Vec<StaffRoom>,
    pub schools: Vec<StaffSchool>,
    /// The round being played.
    pub round: Option<StaffRound>,
    pub calls: Vec<StaffCall>,
    pub buzzers: Vec<StaffBuzzers>,
    pub paper: Vec<StaffGame>,
    pub joining: Vec<StaffAsk>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct StaffPerson {
    pub id: u32,
    pub name: String,
    pub here: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct StaffDuty {
    pub round: u32,
    pub room: u32,
    pub room_name: String,
    /// "Moderator" or "Scorekeeper".
    pub job: String,
    pub teams: [String; 2],
    /// Minutes after midnight.
    pub planned: Option<u32>,
    pub done: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct StaffRoom {
    pub id: u32,
    pub name: String,
    /// It keeps score with QBSheet.
    pub scores: bool,
    /// A device is in it.
    pub taken: bool,
    /// It has a game to come and no working buzzers. Only when the director lists buzzers.
    pub no_buzzers: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct StaffSchool {
    pub name: String,
    pub teams: Vec<StaffTeam>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "types", ts(optional))]
    pub contact: Option<String>,
    /// In cents.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "types", ts(optional))]
    pub owes: Option<i32>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct StaffTeam {
    pub id: u32,
    pub name: String,
    pub here: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct StaffRound {
    pub round: u32,
    pub done: u32,
    pub games: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct StaffCall {
    pub room: u32,
    pub room_name: String,
    pub reason: String,
    pub at: i64,
    pub coming: bool,
    /// Who is on the way, if they have said who they are.
    pub who: Option<String>,
    /// Only somebody directing can say that it is done with, or the room itself.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[cfg_attr(feature = "types", ts(optional, as = "Option<bool>"))]
    pub ruling: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct StaffBuzzers {
    pub id: u32,
    pub name: String,
    pub room: Option<u32>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct StaffGame {
    pub id: u32,
    pub round: u32,
    pub room_name: String,
    pub teams: [String; 2],
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct StaffAsk {
    pub device: String,
    pub name: String,
    pub room_name: String,
    pub number: Option<String>,
}
