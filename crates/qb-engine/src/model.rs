//! What a tournament is made of.
//!
//! There is one structure for every format: a **stage** holds **groups**, a group holds **slots**, and a
//! game is played between two seats of a group. A slot either names a team or says where the team will
//! come from. A final is a stage with one group of two slots; it has no code of its own.

use std::collections::{BTreeMap, BTreeSet};

use serde::{Deserialize, Serialize};

use crate::swaps::{self, Style};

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
    pub players: Vec<Player>,
    /// Left the tournament. Games already played still count.
    pub dropped: bool,
    #[serde(default)]
    pub tags: Vec<Tag>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct Player {
    pub name: String,
    /// "11", "Sophomore" or whatever the director's list says. Empty when nobody said.
    pub grade: String,
    pub tags: Vec<Tag>,
}

impl Player {
    pub fn named(name: impl Into<String>) -> Self {
        Player { name: name.into(), ..Player::default() }
    }
}

/// Files made before grades existed hold plain names.
impl<'de> Deserialize<'de> for Player {
    fn deserialize<D: serde::Deserializer<'de>>(from: D) -> Result<Self, D::Error> {
        #[derive(Deserialize)]
        #[serde(untagged)]
        enum Either {
            Name(String),
            Full {
                name: String,
                #[serde(default)]
                grade: String,
                #[serde(default)]
                tags: Vec<Tag>,
            },
        }
        Ok(match Either::deserialize(from)? {
            Either::Name(name) => Player::named(name),
            Either::Full { name, grade, tags } => Player { name, grade, tags },
        })
    }
}

/// What a team or player also competes as. Reports show these beside the name.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
#[serde(rename_all = "kebab-case")]
pub enum Tag {
    SmallSchool,
    JuniorVarsity,
    Undergraduate,
    DivisionTwo,
}

/// Printed at the top of the reports. All of it is optional.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
#[serde(default)]
pub struct Details {
    pub date: String,
    pub place: String,
    pub question_set: String,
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
    /// A wild card: the `nth` best of the teams that finished `place` in any of these groups.
    Wild { stage: StageId, groups: Vec<usize>, place: usize, nth: usize },
}

impl Slot {
    /// The stage whose results decide this seat.
    pub fn source(&self) -> Option<StageId> {
        match self {
            Slot::Team { .. } => None,
            Slot::Place { stage, .. } | Slot::Wild { stage, .. } => Some(*stage),
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct Group {
    pub name: String,
    pub slots: Vec<Slot>,
    /// Who is actually in each seat. `None` until an earlier stage has finished and been confirmed.
    pub teams: Option<Vec<TeamId>>,
    /// Brackets of one tier play for the same places. 0 is the tier that plays for the title.
    #[serde(default)]
    pub tier: u32,
    /// Starts from nothing even in a stage that carries results over.
    #[serde(default)]
    pub fresh: bool,
    #[serde(default)]
    pub style: Style,
    /// Where results decide who plays: which team holds each card or seat in each round. `None` until that is
    /// decided.
    #[serde(default)]
    pub hands: Vec<Vec<Option<TeamId>>>,
    /// Games in the bracket that turned out not to be needed.
    #[serde(default)]
    pub spare: Vec<GameId>,
}

impl Group {
    /// A group whose teams are known from the start.
    pub fn known(name: &str, teams: Vec<TeamId>) -> Self {
        Group {
            name: name.into(),
            slots: teams.iter().map(|t| Slot::Team { team: *t }).collect(),
            teams: Some(teams),
            ..Group::default()
        }
    }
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
    /// Seats are cards that the teams swap: the winner of a game takes the lower one.
    #[serde(default)]
    pub cards: bool,
}

impl Stage {
    /// Results in this group decide who plays its next round.
    pub fn decides(&self, group: usize) -> bool {
        self.cards || self.groups.get(group).is_some_and(|g| g.style.decides())
    }

    pub fn final_game(id: StageId, slots: Vec<Slot>, round: u32) -> Self {
        let group = Group { name: "Final".into(), slots, fresh: true, ..Group::default() };
        Stage { id, name: "Final".into(), groups: vec![group], ledger: Ledger::Fresh, rounds: (round, round), cards: false }
    }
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
    /// These two play it, whoever is in the seats. The director arranged it, or it is between two groups.
    #[serde(default)]
    pub teams: Option<[TeamId; 2]>,
    /// Played to separate two teams that are level. It counts for that and nothing else in the standings.
    #[serde(default)]
    pub tiebreaker: bool,
    /// A second final, played only if the first does not settle it.
    #[serde(default)]
    pub if_needed: bool,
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
    /// It was in the file the tournament was opened from.
    File,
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
    /// A file nobody here can vouch for: no signature, or one from a device that never joined.
    Unknown,
    /// A file that was changed after Scorer saved it.
    Altered,
    /// A file from another scoring app.
    OtherApp,
    /// A device that was never given this game.
    OtherRoom,
}

impl HoldReason {
    /// It came in a file that no device here vouches for.
    pub fn is_imported(self) -> bool {
        matches!(self, HoldReason::Unknown | HoldReason::Altered | HoldReason::OtherApp | HoldReason::OtherRoom)
    }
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

/// Two teams that trade final places, whatever the games say.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct PlaceSwap {
    pub teams: [TeamId; 2],
    /// Printed in the reports.
    pub reason: String,
}

/// What questions are worth, sent to every room so nobody has to set it up twice.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
#[serde(default)]
pub struct Rules {
    pub tossups: u32,
    pub tossup: i32,
    pub power: Option<i32>,
    /// Worth more than a power, for sets that mark two early points.
    pub super_power: Option<i32>,
    /// Any other values a tossup answer can have.
    pub more: Vec<i32>,
    /// A negative number.
    pub neg: Option<i32>,
    pub bonuses: bool,
    pub bouncebacks: bool,
    pub bonus_parts: u32,
    /// Points for each part of a bonus.
    pub bonus_part: i32,
    /// The most a bonus is worth, when its parts are not all worth the same. Its points then go up in steps
    /// of `bonus_part`.
    pub bonus_total: Option<i32>,
    /// Tossups in the first overtime. 1 is sudden death.
    pub overtime: u32,
    pub overtime_bonuses: bool,
    pub lightning: bool,
    /// Players a team may have in at once.
    pub players: u32,
    pub timed: bool,
}

impl Default for Rules {
    fn default() -> Self {
        Rules {
            tossups: 20,
            tossup: 10,
            power: Some(15),
            super_power: None,
            more: vec![],
            neg: Some(-5),
            bonuses: true,
            bouncebacks: false,
            bonus_parts: 3,
            bonus_part: 10,
            bonus_total: None,
            overtime: 1,
            overtime_bonuses: false,
            lightning: false,
            players: 4,
            timed: false,
        }
    }
}

impl Rules {
    /// Every value a tossup answer can have, highest first.
    pub fn values(&self) -> Vec<i32> {
        let mut all: Vec<i32> = [self.super_power, self.power, Some(self.tossup), self.neg].into_iter().flatten().collect();
        all.extend(&self.more);
        all.sort_unstable_by(|a, b| b.cmp(a));
        all
    }
    /// The most points one bonus can be worth.
    pub fn bonus_most(&self) -> i32 {
        self.bonus_total.unwrap_or(self.bonus_part * self.bonus_parts as i32)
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
    /// In the order they were made.
    #[serde(default)]
    pub swaps: Vec<PlaceSwap>,
    /// The director changed who plays whom or when, so the schedule must not be made again unasked.
    #[serde(default)]
    pub arranged: bool,
    /// Games whose scoresheet some room has opened.
    pub begun: BTreeMap<GameId, Begun>,
    pub strays: Vec<Stray>,
    /// The game each room scoresheet's score went to, by log.
    pub placed: BTreeMap<String, GameId>,
    /// The director turned down or erased the score, so these need another one.
    pub again: BTreeSet<GameId>,
    /// Rooms taken away. One that comes back is the same room, so its printed code still works.
    pub gone_rooms: Vec<Room>,
    /// The packet for each round, starting with round 1. Empty where nobody has said.
    #[serde(default)]
    pub packets: Vec<String>,
    #[serde(default)]
    pub details: Details,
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
    pub fn packet(&self, round: u32) -> Option<&str> {
        self.packets.get(round.checked_sub(1)? as usize).map(String::as_str).filter(|p| !p.is_empty())
    }
    pub fn last_round(&self) -> u32 {
        self.games.iter().map(|g| g.round).max().unwrap_or(0)
    }

    /// Who plays a game, or `None` while its bracket is not settled.
    pub fn sides(&self, game: &Game) -> Option<[TeamId; 2]> {
        if game.teams.is_some() {
            return game.teams;
        }
        let stage = self.stage(game.stage)?;
        let group = stage.groups.get(game.group)?;
        if stage.decides(game.group) {
            let hand = group.hands.get((game.round - stage.rounds.0) as usize)?;
            return Some([(*hand.get(game.seats[0])?)?, (*hand.get(game.seats[1])?)?]);
        }
        let teams = group.teams.as_ref()?;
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
            .filter(|g| !self.results.contains_key(&g.id) && !self.held.iter().any(|h| h.game == g.id && !h.reason.is_imported()))
            .filter_map(|g| match self.sides(g)? {
                s if s == [a, b] => Some((g, false)),
                s if s == [b, a] => Some((g, true)),
                _ => None,
            })
            .min_by_key(|(g, _)| g.round)
    }

    /// A game nobody will play, because a team left before it started or the bracket was settled without it.
    pub fn is_off(&self, game: &Game) -> bool {
        let spare = || self.stage(game.stage).and_then(|s| s.groups.get(game.group)).is_some_and(|g| g.spare.contains(&game.id));
        !self.results.contains_key(&game.id)
            && (spare() || self.sides(game).is_some_and(|s| s.iter().any(|id| self.team(*id).is_none_or(|t| t.dropped))))
    }

    /// Whether nobody is using, or about to use, this room in this round.
    pub fn is_free(&self, room: RoomId, round: u32) -> bool {
        !self.games.iter().any(|g| g.round == round && g.room == Some(room) && !self.is_settled(g))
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

    /// Whether anyone has played, or been told to play, in this round.
    pub fn round_begun(&self, round: u32) -> bool {
        self.started.contains(&round)
            || self
                .games
                .iter()
                .filter(|g| g.round == round)
                .any(|g| {
                    self.results.contains_key(&g.id)
                        || self.begun.contains_key(&g.id)
                        || self.held.iter().any(|h| h.game == g.id)
                })
    }

    /// Whether something has already been arranged using this game's result.
    pub fn relied_on(&self, game: &Game) -> bool {
        self.built_on(game.stage)
            || self.stage(game.stage).is_some_and(|s| s.decides(game.group) && game.round < s.rounds.1 && self.round_begun(game.round + 1))
    }

    /// Work out who holds which card. A round that has begun keeps the teams it began with.
    pub fn deal_cards(&mut self) {
        // An earlier stage first, because a final looks at the standings before it.
        for s in 0..self.stages.len() {
            for g in 0..self.stages[s].groups.len() {
                if self.stages[s].groups[g].style.decides() {
                    let (hands, spare) = swaps::seats(self, &self.stages[s], g);
                    let group = &mut self.stages[s].groups[g];
                    (group.hands, group.spare) = (hands, spare);
                }
            }
        }
        let Some(at) = self.stages.iter().position(|s| s.cards) else { return };
        let (stage, rounds) = (self.stages[at].id, self.stages[at].rounds);
        for g in 0..self.stages[at].groups.len() {
            let group = &self.stages[at].groups[g];
            let old = group.hands.clone();
            let mut hands: Vec<Vec<Option<TeamId>>> = vec![group.teams.iter().flatten().map(|t| Some(*t)).collect()];
            for round in rounds.0 + 1..=rounds.1 {
                let i = (round - rounds.0) as usize;
                if let Some(kept) = old.get(i).filter(|h| self.round_begun(round) && h.iter().all(Option::is_some)) {
                    hands.push(kept.clone());
                    continue;
                }
                let before = &hands[i - 1];
                let mut hand = vec![None; before.len()];
                for game in self.games.iter().filter(|x| x.stage == stage && x.group == g && x.round == round - 1) {
                    let [a, b] = game.seats;
                    let (Some(first), Some(second)) = (before[a], before[b]) else { continue };
                    let left = |id: TeamId| self.team(id).is_none_or(|t| t.dropped);
                    let winner = match self.results.get(&game.id) {
                        Some(r) => r.winner().unwrap_or(0),
                        None if left(first) => 1,
                        None if left(second) => 0,
                        None => continue,
                    };
                    let (won, lost) = if winner == 0 { (first, second) } else { (second, first) };
                    (hand[a.min(b)], hand[a.max(b)]) = (Some(won), Some(lost));
                }
                hands.push(hand);
            }
            self.stages[at].groups[g].hands = hands;
        }
    }

    /// Whether a later stage has been filled in using this one's results.
    pub fn built_on(&self, stage: StageId) -> bool {
        self.stages.iter().any(|s| {
            s.groups.iter().any(|g| {
                g.teams.is_some()
                    && g.slots.iter().any(|slot| slot.source() == Some(stage))
            })
        })
    }
}
