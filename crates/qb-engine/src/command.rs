//! Everything anyone can ask for, and everything that can happen as a result.

use serde::{Deserialize, Serialize};

use crate::day::NewDay;
use crate::desk::{DeskChange, DeskPart};
use crate::late::LatePlace;
use crate::model::*;
use crate::plan::Shape;
use crate::sheet::Scoresheet;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
#[serde(tag = "do", rename_all = "kebab-case")]
pub enum Command {
    Rename { name: String },
    /// A pasted list, one team per line.
    ///
    /// They go in `division`, or the first one, unless a line has the name of another after the team's.
    AddTeams { text: String, #[serde(default)] division: Option<DivisionId>, #[serde(default)] force: bool },
    /// Every division, in order. One with an `id` is kept, and the first one ever takes over the teams and format there
    /// are. Teams of one that is not listed go to the first. A single one is the same as none.
    SetDivisions { divisions: Vec<WantedDivision>, #[serde(default)] force: bool },
    /// `order` is the whole list in a new seed order, when that changes too.
    AssignTeams { teams: Vec<TeamId>, division: DivisionId, #[serde(default)] order: Option<Vec<TeamId>>, #[serde(default)] force: bool },
    SetTeam {
        team: TeamId,
        name: String,
        players: Vec<Player>,
        #[serde(default)]
        tags: Vec<Tag>,
        /// Names that were wrong, each with the right one. Finished games change too, and two names that
        /// were one player become one.
        #[serde(default)]
        fixed: Vec<[String; 2]>,
    },
    /// A team that arrives after games have started.
    JoinLate { name: String, players: Vec<Player>, place: LatePlace },
    /// Teams read from a file. One already on the list gets the file's players added to it.
    ImportTeams {
        teams: Vec<NewTeam>,
        #[serde(default)]
        rules: Option<Rules>,
        #[serde(default)]
        details: Option<Details>,
        /// The file's schedule and results too. Only a tournament with nothing in it can take them.
        #[serde(default)]
        day: Option<NewDay>,
        #[serde(default)]
        force: bool,
    },
    SetDetails { details: Details },
    /// One name for each round, in order. An empty name means nobody has said.
    SetPackets { #[serde(default)] division: Option<DivisionId>, names: Vec<String>, #[serde(default)] spare: Option<Vec<String>> },
    /// The whole list in its new seed order. Seeds count within a division.
    OrderTeams { order: Vec<TeamId>, #[serde(default)] force: bool },
    /// Before play this deletes the team. Afterwards it leaves, and its remaining games are off.
    RemoveTeam { team: TeamId, #[serde(default)] force: bool },
    SetRoomCount { count: u32 },
    RenameRoom { room: RoomId, name: String },
    /// Give a room no more games and send the ones it still has to other rooms, or use it again.
    CloseRoom { room: RoomId, closed: bool, #[serde(default)] force: bool },
    SetRounds { #[serde(default)] division: Option<DivisionId>, count: u32 },
    SetRules { rules: Rules, #[serde(default)] force: bool },
    ChoosePlan { #[serde(default)] division: Option<DivisionId>, shape: Shape, #[serde(default)] force: bool },
    /// `name: None` removes the break.
    SetBreak { after_round: u32, name: Option<String>, #[serde(default)] minutes: u32 },
    SetTimes { times: Times },
    /// How to separate teams with the same record.
    SetTieOrder { order: Vec<TieStep> },
    /// What one game reads. Everything about it each time; `None` puts it back to its round's packet.
    SetReading { game: GameId, reading: Option<Reading>, #[serde(default)] force: bool },
    StartRound { round: u32 },
    EnterResult {
        game: GameId,
        points: [i32; 2],
        outcome: Outcome,
        /// The players and bonuses too, if the director typed them.
        #[serde(default)]
        sheet: Option<Scoresheet>,
        /// This score is how the game's open protests came out.
        #[serde(default)]
        settles: bool,
        #[serde(default)]
        force: bool,
    },
    ClearResult { game: GameId, #[serde(default)] force: bool },
    /// A room opened the scoresheet for a game.
    RecordBegun { game: GameId, teams: [TeamId; 2], rules: Rules },
    /// A finished game arriving from a room. `teams` is who the room says played.
    RecordFinal {
        game: GameId,
        log: String,
        #[serde(default)]
        teams: Option<[TeamId; 2]>,
        points: [i32; 2],
        tossups: Option<u32>,
        #[serde(default)]
        protest: bool,
        #[serde(default)]
        protests: Vec<Protest>,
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
        #[serde(default)]
        protests: Vec<Protest>,
        qbj: Option<serde_json::Value>,
        why: HoldReason,
    },
    /// Names typed in a room. They are added to the team, so the next room already has them.
    RecordPlayers { team: TeamId, players: Vec<String> },
    /// Decide a game with scores waiting: take the one from this log, or none of them. Its protest stays open
    /// unless `settled`.
    SettleHeld { game: GameId, take: Option<String>, #[serde(default)] settled: bool },
    /// The protests in a counted game are over, and its score stands.
    SettleProtest { game: GameId },
    /// Turn down one waiting score and leave any others waiting.
    RefuseHeld { game: GameId, log: String },
    /// Count a stray for this game, or leave it out.
    PlaceStray { log: String, game: Option<GameId> },
    /// This file came from a copy, which may be older than what rooms are still scoring. Leave the
    /// numbers it may already have handed out unused.
    SkipNumbers,
    ConfirmBrackets { stage: StageId, groups: Vec<Vec<TeamId>> },
    BreakTie { stage: StageId, group: usize, order: Vec<TeamId> },
    /// Move a game. If the other room is busy that round, the two games swap.
    MoveGame { game: GameId, room: RoomId },
    /// `round` can be one past the last. Without a room it gets one that is free.
    AddGame {
        round: u32,
        teams: [TeamId; 2],
        #[serde(default)]
        room: Option<RoomId>,
        #[serde(default)]
        tiebreaker: bool,
        #[serde(default)]
        force: bool,
    },
    RemoveGame { game: GameId, #[serde(default)] force: bool },
    /// Play a game in another round.
    MoveRound { game: GameId, round: u32, #[serde(default)] force: bool },
    /// These two trade games in one round. Either can have a bye.
    TradeTeams { round: u32, teams: [TeamId; 2], #[serde(default)] force: bool },
    /// Everything about one game at once, so that calling it off changes nothing. `teams` trades them in
    /// from their own games in that round, and `room` is only for a room the director chose.
    ChangeGame {
        game: GameId,
        #[serde(default)]
        teams: Option<[TeamId; 2]>,
        round: u32,
        #[serde(default)]
        room: Option<RoomId>,
        #[serde(default)]
        force: bool,
    },
    /// Every pair that trades final places. The whole list each time.
    SetSwaps { swaps: Vec<PlaceSwap> },
    SetAwards { awards: Awards },
    /// Staff, equipment, arrivals, fees and jobs.
    Desk { change: DeskChange },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct NewTeam {
    pub name: String,
    /// Empty to work it out from the name.
    pub school: String,
    pub players: Vec<Player>,
    pub tags: Vec<Tag>,
    /// By name. A division that is not there yet is added, if the list has more than one.
    #[serde(default)]
    pub division: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct WantedDivision {
    /// `None` for a new one.
    pub id: Option<DivisionId>,
    pub name: String,
    /// Teams to move into it, besides any it has.
    #[serde(default)]
    pub teams: Vec<TeamId>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
#[serde(tag = "event", rename_all = "kebab-case")]
pub enum Event {
    Renamed { name: String },
    TeamsAdded { teams: Vec<Team> },
    TeamChanged { team: TeamId, name: String, school: String, players: Vec<Player>, #[serde(default)] tags: Vec<Tag> },
    DetailsSet { details: Details },
    PacketsSet { #[serde(default)] division: Option<DivisionId>, names: Vec<String>, #[serde(default)] spare: Option<Vec<String>> },
    /// An older Director does not know this event, and says to update. It would not notice a division on the events it
    /// does know, so this always comes before the first of those.
    DivisionsSet { divisions: Vec<DivisionName> },
    TeamsAssigned { teams: Vec<TeamId>, division: DivisionId },
    ReadingSet { game: GameId, reading: Option<Reading> },
    PlayerFixed { fix: NameFix },
    StoodIn { stage: StageId, group: usize, stand_in: StandIn },
    SeatAdded { stage: StageId, group: usize, slot: Slot, team: Option<TeamId>, games: Vec<Game> },
    TimesSet { times: Times },
    TieOrderSet { order: Vec<TieStep> },
    TeamsOrdered { order: Vec<TeamId> },
    TeamRemoved { team: TeamId },
    TeamDropped { team: TeamId },
    RoomsSet { rooms: Vec<Room> },
    RoundsSet { #[serde(default)] division: Option<DivisionId>, count: u32 },
    RulesSet { rules: Rules },
    PlanSet { #[serde(default)] division: Option<DivisionId>, shape: Shape, stages: Vec<Stage>, games: Vec<Game> },
    PlanCleared { #[serde(default)] division: Option<DivisionId> },
    BreakSet { after_round: u32, name: Option<String>, #[serde(default)] minutes: u32 },
    RoundStarted { round: u32 },
    ResultSet { game: GameId, result: GameResult },
    ResultCleared { game: GameId },
    ResultHeld { held: Held },
    /// The protests one scoresheet has open in a counted game. Empty once its room withdraws them.
    ProtestsSet { game: GameId, log: String, protests: Vec<Protest> },
    /// The director ruled on these. None of the game's protests stays open, and these do not open again.
    ProtestsSettled { game: GameId, protests: Vec<Protest> },
    HeldDropped { game: GameId },
    /// One waiting score is turned down. Any others go on waiting.
    HeldRefused { game: GameId, log: String },
    /// A room's later score no longer needs a person, so its earlier one stops waiting.
    HeldWithdrawn { game: GameId, log: String },
    NumbersSkipped { to: u32 },
    GameBegun { game: GameId, begun: Begun },
    ResultStray { stray: Stray },
    StrayDropped { log: String },
    /// `ranked` is what the standings said, which can differ from what the director chose.
    BracketsSet { stage: StageId, groups: Vec<Vec<TeamId>>, #[serde(default)] ranked: Vec<Vec<TeamId>> },
    TieBroken { tie: TieDecision },
    GamesMoved { moves: Vec<(GameId, RoomId)> },
    GameAdded { game: Game },
    GameRemoved { game: GameId },
    RoundChanged { game: GameId, round: u32, room: RoomId },
    TeamsTraded { games: Vec<(GameId, [TeamId; 2])> },
    SwapsSet { swaps: Vec<PlaceSwap> },
    AwardsSet { awards: Awards },
    DeskSet { part: DeskPart },
}

/// A "no" the director can act on.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct Refusal {
    pub message: String,
    /// Sending the same command with `force` would work.
    pub can_force: bool,
    /// The tournament has changed since the screen this came from. Sending the same command again as one that
    /// has seen up to here would work.
    pub newer: Option<u64>,
}

impl Refusal {
    pub fn new(message: impl Into<String>) -> Self {
        Refusal { message: message.into(), can_force: false, newer: None }
    }
    pub fn ask_first(message: impl Into<String>) -> Self {
        Refusal { message: message.into(), can_force: true, newer: None }
    }
    pub fn too_old(message: impl Into<String>, newer: u64) -> Self {
        Refusal { message: message.into(), can_force: false, newer: Some(newer) }
    }
}
