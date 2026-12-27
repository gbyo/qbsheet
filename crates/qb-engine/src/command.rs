//! Everything anyone can ask for, and everything that can happen as a result.

use serde::{Deserialize, Serialize};

use crate::model::*;
use crate::plan::Shape;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
#[serde(tag = "do", rename_all = "kebab-case")]
pub enum Command {
    Rename { name: String },
    /// A pasted list, one team per line.
    AddTeams { text: String },
    SetTeam { team: TeamId, name: String, players: Vec<String> },
    /// The whole list in its new seed order.
    OrderTeams { order: Vec<TeamId> },
    /// Before play this deletes the team. Afterwards it leaves, and its remaining games are off.
    RemoveTeam { team: TeamId },
    SetRoomCount { count: u32 },
    RenameRoom { room: RoomId, name: String },
    SetRounds { count: u32 },
    SetRules { rules: Rules, #[serde(default)] force: bool },
    ChoosePlan { shape: Shape },
    /// `name: None` removes the break.
    SetBreak { after_round: u32, name: Option<String> },
    StartRound { round: u32 },
    EnterResult { game: GameId, points: [i32; 2], outcome: Outcome, #[serde(default)] force: bool },
    ClearResult { game: GameId, #[serde(default)] force: bool },
    /// A finished game arriving from a room.
    RecordFinal {
        game: GameId,
        log: String,
        points: [i32; 2],
        tossups: Option<u32>,
        #[serde(default)]
        protest: bool,
        qbj: Option<serde_json::Value>,
    },
    /// A finished game from a file that cannot be counted without asking. `why` says what is wrong with it.
    RecordImport {
        game: GameId,
        log: String,
        points: [i32; 2],
        tossups: Option<u32>,
        #[serde(default)]
        protest: bool,
        qbj: Option<serde_json::Value>,
        why: HoldReason,
    },
    /// Names typed in a room. They are added to the team, so the next room already has them.
    RecordPlayers { team: TeamId, players: Vec<String> },
    /// Decide a result that is waiting: take the waiting one, or keep what was there. `points` is the score
    /// the director was looking at, because another one may have come up since.
    SettleHeld { game: GameId, accept: bool, points: [i32; 2] },
    ConfirmBrackets { stage: StageId, groups: Vec<Vec<TeamId>> },
    BreakTie { stage: StageId, group: usize, order: Vec<TeamId> },
    /// Move a game. If the other room is busy that round, the two games swap.
    MoveGame { game: GameId, room: RoomId },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
#[serde(tag = "event", rename_all = "kebab-case")]
pub enum Event {
    Renamed { name: String },
    TeamsAdded { teams: Vec<Team> },
    TeamChanged { team: TeamId, name: String, school: String, players: Vec<String> },
    TeamsOrdered { order: Vec<TeamId> },
    TeamRemoved { team: TeamId },
    TeamDropped { team: TeamId },
    RoomsSet { rooms: Vec<Room> },
    RoundsSet { count: u32 },
    RulesSet { rules: Rules },
    PlanSet { shape: Shape, stages: Vec<Stage>, games: Vec<Game> },
    PlanCleared,
    BreakSet { after_round: u32, name: Option<String> },
    RoundStarted { round: u32 },
    ResultSet { game: GameId, result: GameResult },
    ResultCleared { game: GameId },
    ResultHeld { held: Held },
    /// `source` is `None` for everything held for the game.
    HeldDropped {
        game: GameId,
        #[serde(default)]
        source: Option<Source>,
    },
    BracketsSet { stage: StageId, groups: Vec<Vec<TeamId>> },
    TieBroken { tie: TieDecision },
    GamesMoved { moves: Vec<(GameId, RoomId)> },
}

/// A "no" the director can act on.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct Refusal {
    pub message: String,
    /// Sending the same command with `force` would work.
    pub can_force: bool,
}

impl Refusal {
    pub fn new(message: impl Into<String>) -> Self {
        Refusal { message: message.into(), can_force: false }
    }
    pub fn ask_first(message: impl Into<String>) -> Self {
        Refusal { message: message.into(), can_force: true }
    }
}
