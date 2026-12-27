//! What a tournament is made of.
//!
//! There is one structure for every format: a **stage** holds **groups**, a group holds **slots**, and a
//! game is played between two seats of a group. A slot either names a team or says where the team will
//! come from. A final is a stage with one group of two slots; it has no code of its own.

use std::collections::{BTreeMap, BTreeSet};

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

    /// The same result with the teams listed the other way round.
    pub fn flipped(mut self) -> GameResult {
        self.points.reverse();
        self.outcome = match self.outcome {
            Outcome::Played => Outcome::Played,
            Outcome::FirstForfeits => Outcome::SecondForfeits,
            Outcome::SecondForfeits => Outcome::FirstForfeits,
        };
        if let Some(teams) = self.qbj.as_mut().and_then(|q| q.get_mut("match_teams")).and_then(|t| t.as_array_mut()) {
            teams.reverse();
        }
        self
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
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct Held {
    pub game: GameId,
    pub reason: HoldReason,
    pub result: GameResult,
}

/// What a room had in front of it when it opened a game's scoresheet. Later changes do not reach that game.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct Begun {
    pub teams: [TeamId; 2],
    pub rules: Rules,
}

/// A finished game that is not on the schedule as it was played. It waits here until the director places it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct Stray {
    pub log: String,
    pub teams: Option<[TeamId; 2]>,
    /// As they were when it arrived, in case a team is deleted.
    pub names: [String; 2],
    pub protest: bool,
    pub result: GameResult,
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
    /// Games whose scoresheet some room has opened.
    pub begun: BTreeMap<GameId, Begun>,
    pub strays: Vec<Stray>,
    /// The director turned down or erased the score, so these need another one.
    pub again: BTreeSet<GameId>,
    /// Rooms taken away. One that comes back is the same room, so its printed code still works.
    pub gone_rooms: Vec<Room>,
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

    /// A room or the director has begun playing, so the schedule must not change unasked.
    pub fn in_play(&self) -> bool {
        !self.started.is_empty() || self.has_scores() || self.games.iter().any(|g| self.begun.contains_key(&g.id))
    }

    /// A finished score exists, so a new schedule would throw it away.
    pub fn has_scores(&self) -> bool {
        !self.results.is_empty() || !self.held.is_empty()
    }

    /// The unscored game between a stray's teams, and whether it lists them the other way round.
    pub fn home_for(&self, stray: &Stray) -> Option<(&Game, bool)> {
        let [a, b] = stray.teams?;
        self.games
            .iter()
            .filter(|g| !self.results.contains_key(&g.id) && !self.held.iter().any(|h| h.game == g.id))
            .filter_map(|g| match self.sides(g)? {
                s if s == [a, b] => Some((g, false)),
                s if s == [b, a] => Some((g, true)),
                _ => None,
            })
            .min_by_key(|(g, _)| g.round)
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
