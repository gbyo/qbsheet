//! What a tournament is made of.
//!
//! There is one structure for every format: a **stage** holds **groups**, a group holds **slots**, and a
//! game is played between two seats of a group. A slot either names a team or says where the team will
//! come from. A final is a stage with one group of two slots; it has no code of its own.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

pub type TeamId = u32;
pub type RoomId = u32;
pub type GameId = u32;
pub type StageId = u32;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct Team {
    pub id: TeamId,
    pub name: String,
    /// "Greenwood" for both Greenwood A and Greenwood B.
    pub school: String,
    pub players: Vec<String>,
    /// Left the tournament. Games already played still count.
    pub dropped: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct Room {
    pub id: RoomId,
    pub name: String,
}

/// Where the team in a seat comes from.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
#[serde(tag = "from", rename_all = "kebab-case")]
pub enum Slot {
    Team { team: TeamId },
    /// `place` is 1-based: 1 is first in that group.
    Place { stage: StageId, group: usize, place: usize },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct Group {
    pub name: String,
    pub slots: Vec<Slot>,
    /// Who is actually in each seat. `None` until an earlier stage has finished and been confirmed.
    pub teams: Option<Vec<TeamId>>,
}

/// Which earlier games count in a stage's standings. The scheduler reads the same value, so a game that
/// is carried over is never also played again.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
#[serde(rename_all = "kebab-case")]
pub enum Ledger {
    /// Only this stage's games.
    Fresh,
    /// Also every earlier game between two teams of the same group.
    CarryOver,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct Stage {
    pub id: StageId,
    pub name: String,
    pub groups: Vec<Group>,
    pub ledger: Ledger,
    /// First and last round, inclusive.
    pub rounds: (u32, u32),
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct Game {
    pub id: GameId,
    pub stage: StageId,
    pub group: usize,
    pub round: u32,
    pub room: Option<RoomId>,
    /// Two seats of the group.
    pub seats: [usize; 2],
}

/// Lunch, or anything else between rounds.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct Break {
    pub after_round: u32,
    pub name: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
#[serde(rename_all = "kebab-case")]
pub enum Outcome {
    /// Decided on the scoreboard.
    Played,
    /// The first team did not play. The second wins.
    FirstForfeits,
    SecondForfeits,
}

/// Where a result came from. Two finals from the same log are a correction; from two logs, a conflict.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
#[serde(tag = "by", rename_all = "kebab-case")]
pub enum Source {
    Director,
    Room { log: String },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct GameResult {
    pub points: [i32; 2],
    pub outcome: Outcome,
    pub source: Source,
    /// Tossups heard, when the room counted them.
    pub tossups: Option<u32>,
    /// The finished QBJ match exactly as the room sent it. The engine never re-scores it.
    pub qbj: Option<serde_json::Value>,
}

impl GameResult {
    /// 0 or 1, or `None` for a tie.
    pub fn winner(&self) -> Option<usize> {
        match self.outcome {
            Outcome::FirstForfeits => Some(1),
            Outcome::SecondForfeits => Some(0),
            Outcome::Played => match self.points[0].cmp(&self.points[1]) {
                std::cmp::Ordering::Greater => Some(0),
                std::cmp::Ordering::Less => Some(1),
                std::cmp::Ordering::Equal => None,
            },
        }
    }

    /// Whether two results say the same thing, whoever sent them.
    pub fn agrees_with(&self, other: &GameResult) -> bool {
        self.points == other.points && self.outcome == other.outcome
    }
}

/// Why a result is waiting for a person.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
#[serde(rename_all = "kebab-case")]
pub enum HoldReason {
    /// Another source already gave this game a different score.
    Conflict,
    /// The score is level.
    Tied,
    /// A correction arrived after later games were built on this result.
    LateChange,
    /// The room sent an unresolved protest.
    Protest,
    /// A file nobody here can vouch for: no signature, or one from a device that never joined.
    Unknown,
    /// A file that was changed after Scorer saved it.
    Altered,
    /// A file from another scoring app.
    OtherApp,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct Held {
    pub game: GameId,
    pub reason: HoldReason,
    pub result: GameResult,
    /// The room left a protest open.
    #[serde(default)]
    pub protest: bool,
}

/// The director's own order for teams the numbers could not separate.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct TieDecision {
    pub stage: StageId,
    pub group: usize,
    pub order: Vec<TeamId>,
}

/// What questions are worth, sent to every room so nobody has to set it up twice.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct Rules {
    pub tossups: u32,
    pub tossup: i32,
    pub power: Option<i32>,
    /// A negative number.
    pub neg: Option<i32>,
    pub bonuses: bool,
    pub bouncebacks: bool,
    /// Players a team may have in at once.
    pub players: u32,
    pub timed: bool,
}

impl Default for Rules {
    fn default() -> Self {
        Rules { tossups: 20, tossup: 10, power: Some(15), neg: Some(-5), bonuses: true, bouncebacks: false, players: 4, timed: false }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct Tournament {
    pub name: String,
    #[serde(default)]
    pub rules: Rules,
    /// In seed order, strongest first, if the director knows it.
    pub teams: Vec<Team>,
    pub rooms: Vec<Room>,
    /// How many rounds the director has time for.
    pub rounds_wanted: Option<u32>,
    pub plan: Option<crate::plan::Shape>,
    pub stages: Vec<Stage>,
    pub games: Vec<Game>,
    pub breaks: Vec<Break>,
    pub started: Vec<u32>,
    pub results: BTreeMap<GameId, GameResult>,
    pub held: Vec<Held>,
    pub ties: Vec<TieDecision>,
    pub next_id: u32,
}

impl Tournament {
    pub fn team(&self, id: TeamId) -> Option<&Team> {
        self.teams.iter().find(|t| t.id == id)
    }
    pub fn room(&self, id: RoomId) -> Option<&Room> {
        self.rooms.iter().find(|r| r.id == id)
    }
    pub fn game(&self, id: GameId) -> Option<&Game> {
        self.games.iter().find(|g| g.id == id)
    }
    pub fn stage(&self, id: StageId) -> Option<&Stage> {
        self.stages.iter().find(|s| s.id == id)
    }
    pub fn last_round(&self) -> u32 {
        self.games.iter().map(|g| g.round).max().unwrap_or(0)
    }

    /// Who plays a game, or `None` while its bracket is not settled.
    pub fn sides(&self, game: &Game) -> Option<[TeamId; 2]> {
        let teams = self.stage(game.stage)?.groups.get(game.group)?.teams.as_ref()?;
        Some([*teams.get(game.seats[0])?, *teams.get(game.seats[1])?])
    }

    /// A game nobody will play, because a team left before it started.
    pub fn is_off(&self, game: &Game) -> bool {
        !self.results.contains_key(&game.id)
            && self
                .sides(game)
                .is_some_and(|s| s.iter().any(|id| self.team(*id).is_none_or(|t| t.dropped)))
    }

    /// Nothing more is expected from this game.
    pub fn is_settled(&self, game: &Game) -> bool {
        self.results.contains_key(&game.id) || self.is_off(game)
    }

    pub fn stage_done(&self, stage: StageId) -> bool {
        self.games.iter().filter(|g| g.stage == stage).all(|g| self.is_settled(g))
            && !self.held.iter().any(|h| self.game(h.game).is_some_and(|g| g.stage == stage))
    }

    pub fn round_done(&self, round: u32) -> bool {
        self.games.iter().filter(|g| g.round == round).all(|g| self.is_settled(g))
    }

    /// Whether a later stage has been filled in using this one's results.
    pub fn built_on(&self, stage: StageId) -> bool {
        self.stages.iter().any(|s| {
            s.groups.iter().any(|g| {
                g.teams.is_some()
                    && g.slots.iter().any(|slot| matches!(slot, Slot::Place { stage: from, .. } if *from == stage))
            })
        })
    }
}
