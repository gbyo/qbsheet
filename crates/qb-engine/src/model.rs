//! What a tournament is made of.
//!
//! There is one structure for every format: a **stage** holds **groups**, a group holds **slots**, and a
//! game is played between two seats of a group. A slot either names a team or says where the team will
//! come from. A final is a stage with one group of two slots; it has no code of its own.

use std::borrow::Cow;
use std::collections::{BTreeMap, BTreeSet};

use serde::{Deserialize, Serialize};

use crate::swaps::{self, Style};

pub type TeamId = u32;
pub type RoomId = u32;
pub type GameId = u32;
pub type StageId = u32;
pub type DivisionId = u32;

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
    /// `None` in a tournament without divisions.
    #[serde(default)]
    pub division: Option<DivisionId>,
}

/// A separate field, such as Varsity or JV, in the same rooms and rounds as the others. No game is between two of
/// them, and each has a champion of its own.
///
/// A tournament with one field has none of these, and keeps what is here in itself.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct Division {
    pub id: DivisionId,
    pub name: String,
    pub plan: Option<crate::plan::Shape>,
    pub rounds_wanted: Option<u32>,
    pub packets: Vec<String>,
    pub arranged: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct DivisionName {
    pub id: DivisionId,
    pub name: String,
}

impl From<&Division> for DivisionName {
    fn from(d: &Division) -> Self {
        DivisionName { id: d.id, name: d.name.clone() }
    }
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
    /// It gets no more games. What was played there stays.
    #[serde(default)]
    pub closed: bool,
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
    /// Who the standings put here when the director confirmed it, whoever the director chose. Empty if that is not known.
    #[serde(default)]
    pub ranked: Vec<TeamId>,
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
    /// Late teams that took over for a team that left.
    #[serde(default)]
    pub stand_ins: Vec<StandIn>,
}

/// From `round` on, `new` plays every game that `old` would have. What `old` already played stays its own.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct StandIn {
    pub round: u32,
    pub old: TeamId,
    pub new: TeamId,
    /// Games from that round on that had already been played or begun. They stay `old`'s.
    #[serde(default)]
    pub kept: Vec<GameId>,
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

    /// Everyone who plays in this group, with teams that took over for another. `None` until it is filled.
    pub fn members(&self) -> Option<Vec<TeamId>> {
        let mut all = self.teams.clone()?;
        all.extend(self.stand_ins.iter().map(|s| s.new));
        Some(all)
    }
    pub fn has(&self, team: TeamId) -> bool {
        self.members().is_some_and(|m| m.contains(&team))
    }
    /// Who plays for this team in this round: itself, unless another took over.
    pub fn holder(&self, team: TeamId, round: u32) -> TeamId {
        self.stand_ins.iter().fold(team, |id, s| if s.old == id && s.round <= round { s.new } else { id })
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
    #[serde(default)]
    pub division: Option<DivisionId>,
}

impl Stage {
    /// Results in this group decide who plays its next round.
    pub fn decides(&self, group: usize) -> bool {
        self.cards || self.groups.get(group).is_some_and(|g| g.style.decides())
    }

    pub fn final_game(id: StageId, slots: Vec<Slot>, round: u32) -> Self {
        let group = Group { name: "Final".into(), slots, fresh: true, ..Group::default() };
        Stage { id, name: "Final".into(), groups: vec![group], ledger: Ledger::Fresh, rounds: (round, round), cards: false, division: None }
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
    /// How long it is planned to take.
    #[serde(default)]
    pub minutes: u32,
}

/// When the director means to start each round. Times are minutes after midnight, where the tournament is.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
#[serde(default)]
pub struct Times {
    /// `None` when nobody planned any times.
    pub start: Option<u32>,
    /// From the start of one round to the start of the next.
    pub each: u32,
    /// Rounds that start at a time of their own. Later rounds follow on from it.
    // ts-rs 12 would call every round's entry required.
    #[cfg_attr(feature = "types", ts(type = "{ [key in number]?: number }"))]
    pub fixed: BTreeMap<u32, u32>,
}

/// One way to separate teams with the same record. They are tried in the director's order.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
#[serde(rename_all = "kebab-case")]
pub enum TieStep {
    /// Only when all of them have played each other.
    HeadToHead,
    /// Stop and play a tiebreaker, when the tie decides who goes where. Otherwise the next step is used.
    PlayOff,
    PointsPerGame,
    /// Points for each bonus heard. Needs box scores.
    PointsPerBonus,
    /// Points for each game among the teams that are tied.
    PointsAmongTied,
    /// Correct tossups for each game. Needs box scores.
    CorrectTossups,
    /// The fewest points allowed for each game.
    PointsAllowed,
}

pub fn usual_ties() -> Vec<TieStep> {
    vec![TieStep::HeadToHead, TieStep::PointsPerGame]
}

/// What was read in one game, where that is not simply its round's packet.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
#[serde(default)]
pub struct Reading {
    /// Read instead of the round's packet.
    pub packet: Option<String>,
    /// Also read from, by mistake.
    pub also: Vec<String>,
    /// The director knows that a team has heard it before.
    pub agreed: bool,
}

/// A player whose name was wrong. A room may still send the old one.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct NameFix {
    pub team: TeamId,
    pub from: String,
    pub to: String,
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
    /// Neither team played. Both lose.
    BothForfeit,
}

/// How a finished game counts for one of its teams.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Mark {
    Won,
    Lost,
    Tied,
}

impl Mark {
    /// A tie is half a win.
    pub fn wins(self) -> f64 {
        match self {
            Mark::Won => 1.0,
            Mark::Tied => 0.5,
            Mark::Lost => 0.0,
        }
    }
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
    /// 0 or 1, or `None` for a tie or when both teams forfeited. To count a game for a team, use `mark`.
    pub fn winner(&self) -> Option<usize> {
        match self.outcome {
            Outcome::FirstForfeits => Some(1),
            Outcome::SecondForfeits => Some(0),
            Outcome::BothForfeit => None,
            Outcome::Played => match self.points[0].cmp(&self.points[1]) {
                std::cmp::Ordering::Greater => Some(0),
                std::cmp::Ordering::Less => Some(1),
                std::cmp::Ordering::Equal => None,
            },
        }
    }

    /// How it counts for the first or second team.
    pub fn mark(&self, side: usize) -> Mark {
        match self.winner() {
            Some(w) if w == side => Mark::Won,
            None if self.outcome == Outcome::Played => Mark::Tied,
            _ => Mark::Lost,
        }
    }

    /// The same result with the teams listed the other way round.
    pub fn flipped(mut self) -> GameResult {
        self.points.reverse();
        self.outcome = match self.outcome {
            Outcome::Played => Outcome::Played,
            Outcome::FirstForfeits => Outcome::SecondForfeits,
            Outcome::SecondForfeits => Outcome::FirstForfeits,
            Outcome::BothForfeit => Outcome::BothForfeit,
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
    /// What each one is about, if the room said.
    #[serde(default)]
    pub protests: Vec<Protest>,
}

/// A protest nobody has settled.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct Protest {
    pub question: u32,
    /// Which of the game's two teams protested.
    pub team: Option<u8>,
    /// The kind of thing, such as "Tossup answer".
    pub about: String,
    pub text: String,
}

/// What a room left open. One that does not say what its protest is about still has one.
pub fn open_protests(protest: bool, protests: &[Protest]) -> Vec<Protest> {
    if protest && protests.is_empty() { vec![Protest::default()] } else { protests.to_vec() }
}
/// The same with the game's teams the other way round.
pub fn flip_protests(mut protests: Vec<Protest>) -> Vec<Protest> {
    for p in &mut protests {
        p.team = p.team.map(|i| 1 - i.min(1));
    }
    protests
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
    #[serde(default)]
    pub protests: Vec<Protest>,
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

/// How many awards there are, and who can have one.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
#[serde(default)]
pub struct Awards {
    /// How many places get one.
    pub teams: u32,
    /// How many of the top scorers get one.
    pub players: u32,
    /// The least a player must have heard of their team's tossups, out of 100.
    pub least_heard: u32,
    /// Only the first part of the day counts for players, such as the prelims.
    pub first_part: bool,
}

impl Default for Awards {
    fn default() -> Self {
        Awards { teams: 3, players: 5, least_heard: 50, first_part: false }
    }
}

/// What questions are worth, sent to every room so nobody has to set it up twice.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
#[serde(default)]
pub struct Rules {
    /// In all of its parts together, when it is played in parts.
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
    /// Stop for halftime halfway through the tossups. A game in parts says where it stops itself.
    pub halves: bool,
    /// The length of a half on the clock.
    pub half_minutes: Option<u32>,
    /// How many each team may call in a game.
    pub timeouts: u32,
    pub timeout_seconds: Option<u32>,
    /// Players may only change at a break, in a timeout or before overtime.
    pub subs_at_breaks: bool,
    /// The parts of a game, in order. Empty for an ordinary game of tossups.
    pub parts: Vec<Part>,
    /// Overtime goes to the first team with this many correct answers.
    pub overtime_first_to: Option<u32>,
    /// The game ends once a team has more than this many points.
    pub ends_above: Option<i32>,
    /// The game ends once this many bonuses have been read.
    pub bonus_limit: Option<u32>,
}

/// One part of a game that has several.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
#[serde(tag = "kind", rename_all = "kebab-case")]
pub enum Part {
    /// Tossups for both teams, worth what the rules say.
    Tossups {
        count: u32,
        bonuses: bool,
        /// The break after it, such as "Halftime". Empty to go straight on.
        #[serde(default)]
        then: String,
    },
    /// Questions for one team at a time: directed questions, a category round, a worksheet.
    Turns {
        name: String,
        /// How many turns each team gets.
        each: u32,
        /// Answers in one turn.
        answers: u32,
        /// Points for each answer.
        points: i32,
        /// The other team may answer what the first one missed.
        rebound: bool,
        /// Extra points for getting a whole turn right.
        #[serde(default)]
        sweep: i32,
        /// Time for one turn.
        #[serde(default)]
        seconds: Option<u32>,
        #[serde(default)]
        then: String,
    },
}

impl Part {
    /// The most either team can score in it, on its own turns and the other team's.
    pub fn most(&self) -> i32 {
        match self {
            Part::Tossups { .. } => 0,
            Part::Turns { each, answers, points, rebound, sweep, .. } => {
                let own = *each as i32 * (*answers as i32 * points + sweep);
                if *rebound { own + *each as i32 * *answers as i32 * points } else { own }
            }
        }
    }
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
            halves: false,
            half_minutes: None,
            timeouts: 0,
            timeout_seconds: None,
            subs_at_breaks: false,
            parts: vec![],
            overtime_first_to: None,
            ends_above: None,
            bonus_limit: None,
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
    /// The parts that are not tossups, in order.
    pub fn turns(&self) -> impl Iterator<Item = &Part> {
        self.parts.iter().filter(|p| matches!(p, Part::Turns { .. }))
    }
    /// Every part that is not tossups, and the most a team can score in it. Parts with the same name are
    /// one figure, here and in every report.
    pub fn figures(&self) -> Vec<(String, i32)> {
        let mut out: Vec<(String, i32)> = vec![];
        for p in self.turns() {
            let Part::Turns { name, .. } = p else { continue };
            match out.iter_mut().find(|(n, _)| n.eq_ignore_ascii_case(name)) {
                Some((_, most)) => *most += p.most(),
                None => out.push((name.clone(), p.most())),
            }
        }
        out
    }
    /// What points from those parts always go up by, for programs that ask.
    pub fn lightning_step(&self) -> i32 {
        fn shared(a: i32, b: i32) -> i32 {
            if b == 0 { a } else { shared(b, a % b) }
        }
        let step = self.turns().fold(0, |n, p| if let Part::Turns { points, sweep, .. } = p { shared(shared(*points, *sweep), n) } else { n });
        if step > 0 { step } else { 10 }
    }
    /// The same rules with what the parts decide filled in: how many tossups, and whether there are bonuses.
    pub fn settled(&self) -> Rules {
        let mut r = self.clone();
        if r.parts.is_empty() {
            return r;
        }
        r.tossups = r.parts.iter().map(|p| if let Part::Tossups { count, .. } = p { *count } else { 0 }).sum();
        r.bonuses = r.parts.iter().any(|p| matches!(p, Part::Tossups { bonuses: true, .. }));
        let turns = r.turns().next().is_some();
        r.lightning = turns;
        r.halves = false;
        r
    }
    /// Counting correct tossups does not say how many bonuses a team heard.
    pub fn bonuses_vary(&self) -> bool {
        self.bonuses && (self.bonus_limit.is_some() || !self.parts.is_empty() && self.with_bonuses() < self.tossups)
    }
    /// Tossups before overtime that have a bonus.
    pub fn with_bonuses(&self) -> u32 {
        if self.parts.is_empty() {
            return if self.bonuses { self.tossups } else { 0 };
        }
        self.parts.iter().map(|p| if let Part::Tossups { count, bonuses: true, .. } = p { *count } else { 0 }).sum()
    }
    /// The most points one bonus can be worth.
    pub fn bonus_most(&self) -> i32 {
        self.bonus_total.unwrap_or(self.bonus_part * self.bonus_parts as i32)
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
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
    /// Protests still open in games that are counted, by the log of the scoresheet that raised them. Only that
    /// scoresheet or the director can end one, whichever scoresheet's score counts.
    #[serde(default)]
    pub protests: BTreeMap<GameId, BTreeMap<String, Vec<Protest>>>,
    /// Protests the director has ruled on. A scoresheet that sends one again does not reopen it.
    #[serde(default)]
    pub settled: BTreeMap<GameId, Vec<Protest>>,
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
    /// Packets kept for a game that cannot use its round's.
    #[serde(default)]
    pub spare_packets: Vec<String>,
    #[serde(default)]
    pub read: BTreeMap<GameId, Reading>,
    /// The first round of each team that came late. Before that it was not here, which is not a bye.
    #[serde(default)]
    pub came_late: BTreeMap<TeamId, u32>,
    #[serde(default)]
    pub fixes: Vec<NameFix>,
    #[serde(default)]
    pub times: Times,
    #[serde(default = "usual_ties")]
    pub tie_order: Vec<TieStep>,
    #[serde(default)]
    pub details: Details,
    #[serde(default)]
    pub desk: crate::desk::Desk,
    #[serde(default)]
    pub awards: Awards,
    /// In the director's order. Empty when there is only one field.
    #[serde(default)]
    pub divisions: Vec<Division>,
    pub next_id: u32,
}

impl Default for Tournament {
    fn default() -> Self {
        Tournament {
            tie_order: usual_ties(),
            came_late: BTreeMap::new(),
            name: String::new(),
            rules: Rules::default(),
            teams: vec![],
            rooms: vec![],
            rounds_wanted: None,
            plan: None,
            stages: vec![],
            games: vec![],
            breaks: vec![],
            started: vec![],
            results: BTreeMap::new(),
            held: vec![],
            protests: BTreeMap::new(),
            settled: BTreeMap::new(),
            ties: vec![],
            swaps: vec![],
            arranged: false,
            begun: BTreeMap::new(),
            strays: vec![],
            placed: BTreeMap::new(),
            again: BTreeSet::new(),
            gone_rooms: vec![],
            packets: vec![],
            spare_packets: vec![],
            read: BTreeMap::new(),
            fixes: vec![],
            times: Times::default(),
            details: Details::default(),
            desk: crate::desk::Desk::default(),
            awards: Awards::default(),
            divisions: vec![],
            next_id: 0,
        }
    }
}

impl Tournament {
    pub fn team(&self, id: TeamId) -> Option<&Team> {
        self.teams.iter().find(|t| t.id == id)
    }
    pub fn room(&self, id: RoomId) -> Option<&Room> {
        self.rooms.iter().find(|r| r.id == id)
    }
    /// The rooms that games can go to.
    pub fn open_rooms(&self) -> impl Iterator<Item = &Room> {
        self.rooms.iter().filter(|r| !r.closed)
    }
    pub fn game(&self, id: GameId) -> Option<&Game> {
        self.games.iter().find(|g| g.id == id)
    }
    pub fn stage(&self, id: StageId) -> Option<&Stage> {
        self.stages.iter().find(|s| s.id == id)
    }
    pub fn division(&self, id: DivisionId) -> Option<&Division> {
        self.divisions.iter().find(|d| d.id == id)
    }
    /// Every field there is: each division, or the whole tournament.
    pub fn fields(&self) -> Vec<Option<DivisionId>> {
        if self.divisions.is_empty() { vec![None] } else { self.divisions.iter().map(|d| Some(d.id)).collect() }
    }
    /// Each field with its division, for looking at all of them in turn. See [`Tournament::field`].
    pub fn each_field(&self) -> Vec<(Option<&Division>, Cow<'_, Tournament>)> {
        self.fields().into_iter().map(|d| (d.and_then(|id| self.division(id)), self.field(d))).collect()
    }
    pub fn division_of(&self, game: &Game) -> Option<DivisionId> {
        self.stage(game.stage)?.division
    }
    /// The name of a game's division, if there are divisions.
    pub fn division_name(&self, game: &Game) -> Option<&str> {
        self.division(self.division_of(game)?).map(|d| d.name.as_str())
    }
    pub fn plan_of(&self, division: Option<DivisionId>) -> Option<&crate::plan::Shape> {
        division.and_then(|d| self.division(d)).map_or(&self.plan, |d| &d.plan).as_ref()
    }
    pub fn packets_of(&self, division: Option<DivisionId>) -> &[String] {
        division.and_then(|d| self.division(d)).map_or(&self.packets, |d| &d.packets)
    }
    /// The director changed some part of the schedule by hand.
    pub fn any_arranged(&self) -> bool {
        self.arranged || self.divisions.iter().any(|d| d.arranged)
    }

    /// Only this division, as if it were the whole tournament. The tournament itself when it has none.
    ///
    /// This is for reading. Everything keeps its id, so what comes back works on the real tournament, but commands and
    /// events are only ever for that: a division does not know which rooms the others use.
    pub fn field(&self, division: Option<DivisionId>) -> Cow<'_, Tournament> {
        let Some(d) = division.and_then(|id| self.division(id)) else { return Cow::Borrowed(self) };
        let stages: Vec<Stage> = self.stages.iter().filter(|s| s.division == Some(d.id)).cloned().collect();
        let games: Vec<Game> = self.games.iter().filter(|g| stages.iter().any(|s| s.id == g.stage)).cloned().collect();
        let teams: Vec<Team> = self.teams.iter().filter(|x| x.division == Some(d.id)).cloned().collect();
        let ids: BTreeSet<GameId> = games.iter().map(|g| g.id).collect();
        let who: BTreeSet<TeamId> = teams.iter().map(|x| x.id).collect();
        fn only<V: Clone>(all: &BTreeMap<u32, V>, ids: &BTreeSet<u32>) -> BTreeMap<u32, V> {
            all.iter().filter(|(id, _)| ids.contains(id)).map(|(id, v)| (*id, v.clone())).collect()
        }
        Cow::Owned(Tournament {
            name: self.name.clone(),
            rules: self.rules.clone(),
            rooms: self.rooms.clone(),
            rounds_wanted: d.rounds_wanted,
            plan: d.plan.clone(),
            breaks: self.breaks.clone(),
            started: self.started.clone(),
            results: only(&self.results, &ids),
            held: self.held.iter().filter(|h| ids.contains(&h.game)).cloned().collect(),
            protests: only(&self.protests, &ids),
            settled: only(&self.settled, &ids),
            ties: self.ties.iter().filter(|x| stages.iter().any(|s| s.id == x.stage)).cloned().collect(),
            swaps: self.swaps.iter().filter(|s| s.teams.iter().all(|x| who.contains(x))).cloned().collect(),
            arranged: d.arranged,
            begun: only(&self.begun, &ids),
            strays: self.strays.iter().filter(|s| s.teams.is_some_and(|x| x.iter().any(|x| who.contains(x)))).cloned().collect(),
            placed: self.placed.iter().filter(|(_, g)| ids.contains(g)).map(|(log, g)| (log.clone(), *g)).collect(),
            again: self.again.intersection(&ids).copied().collect(),
            gone_rooms: self.gone_rooms.clone(),
            packets: d.packets.clone(),
            spare_packets: self.spare_packets.clone(),
            read: only(&self.read, &ids),
            came_late: only(&self.came_late, &who),
            fixes: self.fixes.iter().filter(|f| who.contains(&f.team)).cloned().collect(),
            times: self.times.clone(),
            tie_order: self.tie_order.clone(),
            details: self.details.clone(),
            desk: self.desk.clone(),
            awards: self.awards.clone(),
            divisions: vec![],
            next_id: self.next_id,
            stages,
            games,
            teams,
        })
    }

    /// The same, with the division in its name, for reports and files that leave Director.
    pub fn named_field(&self, division: Option<DivisionId>) -> Cow<'_, Tournament> {
        let mut field = self.field(division);
        if let Some(d) = division.and_then(|d| self.division(d)) {
            field.to_mut().name = format!("{}, {}", self.name, d.name);
        }
        field
    }

    /// Rooms that no other division needs in any round.
    pub fn rooms_left(&self, division: Option<DivisionId>) -> u32 {
        let others = |round| self.games.iter().filter(|g| g.round == round && self.division_of(g) != division).count();
        let most = (1..=self.last_round()).map(others).max().unwrap_or(0);
        self.open_rooms().count().saturating_sub(most) as u32
    }

    /// A round's packet, where there is one field.
    pub fn packet(&self, round: u32) -> Option<&str> {
        named(&self.packets, round)
    }
    pub fn last_round(&self) -> u32 {
        self.games.iter().map(|g| g.round).max().unwrap_or(0)
    }

    /// Who plays a game, or `None` while its bracket is not settled.
    pub fn sides(&self, game: &Game) -> Option<[TeamId; 2]> {
        let seated = self.seated(game)?;
        let Some(stage) = self.stage(game.stage) else { return Some(seated) };
        // A team that took over does not take over what was already under way.
        let stand_ins = stage.groups.iter().flat_map(|g| &g.stand_ins);
        Some(seated.map(|id| stand_ins.clone().rev().fold(id, |id, s| if s.new == id && s.kept.contains(&game.id) { s.old } else { id })))
    }

    /// Who is in a game's seats now, counting everyone who has taken over from somebody.
    fn seated(&self, game: &Game) -> Option<[TeamId; 2]> {
        let took_over = |sides: [TeamId; 2]| match self.stage(game.stage) {
            Some(s) => sides.map(|id| s.groups.iter().fold(id, |id, g| g.holder(id, game.round))),
            None => sides,
        };
        if let Some(teams) = game.teams {
            return Some(took_over(teams));
        }
        let stage = self.stage(game.stage)?;
        let group = stage.groups.get(game.group)?;
        if stage.decides(game.group) {
            let hand = group.hands.get((game.round - stage.rounds.0) as usize)?;
            return Some([(*hand.get(game.seats[0])?)?, (*hand.get(game.seats[1])?)?]);
        }
        let teams = group.teams.as_ref()?;
        Some(took_over([*teams.get(game.seats[0])?, *teams.get(game.seats[1])?]))
    }

    /// When a round is planned to start, in minutes after midnight.
    pub fn planned(&self, round: u32) -> Option<u32> {
        self.planned_past_midnight(round).map(|a| a % (24 * 60))
    }

    /// The same, but still counting after midnight, so that 00:20 the next day is 1460 and not 20.
    pub fn planned_past_midnight(&self, round: u32) -> Option<u32> {
        let mut at = self.times.fixed.get(&1).copied().or(self.times.start);
        for r in 2..=round {
            let pause: u32 = self.breaks.iter().filter(|b| b.after_round + 1 == r).map(|b| b.minutes).sum();
            at = self.times.fixed.get(&r).copied().or(at.map(|a| a + self.times.each + pause));
        }
        at.filter(|_| round > 0 && self.times.start.is_some())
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

    /// Whether this room can have a game in this round: it is open, and nobody is using it or about to.
    pub fn is_free(&self, room: RoomId, round: u32) -> bool {
        self.room(room).is_some_and(|r| !r.closed) && !self.games.iter().any(|g| g.round == round && g.room == Some(room) && !self.is_settled(g))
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

    /// Whether a stage that was filled in from the standings can still be filled in again. Not once one of its
    /// rounds has started, because a room on paper does not say when it begins.
    pub fn can_refill(&self, stage: &Stage) -> bool {
        !(stage.rounds.0..=stage.rounds.1).any(|r| self.started.contains(&r))
            && self.games.iter().filter(|g| g.stage == stage.id).all(|g| crate::late::untouched(self, g))
    }

    /// One of this game's teams has to go on from it, as in an elimination bracket.
    pub fn sends_one_on(&self, game: &Game) -> bool {
        !game.tiebreaker && self.stage(game.stage).is_some_and(|s| s.cards || s.groups.get(game.group).is_some_and(|g| g.style.is_bracket()))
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
        for at in 0..self.stages.len() {
            if self.stages[at].cards {
                self.deal_stage(at);
            }
        }
    }

    fn deal_stage(&mut self, at: usize) {
        let (stage, rounds) = (self.stages[at].id, self.stages[at].rounds);
        for g in 0..self.stages[at].groups.len() {
            let group = &self.stages[at].groups[g];
            let old = group.hands.clone();
            let took_over = |hand: Vec<Option<TeamId>>, round: u32| -> Vec<Option<TeamId>> {
                hand.into_iter().map(|x| x.map(|id| group.holder(id, round))).collect()
            };
            let first = group.teams.iter().flatten().map(|t| Some(*t)).collect();
            let mut hands: Vec<Vec<Option<TeamId>>> = vec![took_over(first, rounds.0)];
            for round in rounds.0 + 1..=rounds.1 {
                let i = (round - rounds.0) as usize;
                if let Some(kept) = old.get(i).filter(|h| self.round_begun(round) && h.iter().all(Option::is_some)) {
                    hands.push(took_over(kept.clone(), round));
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
                hands.push(took_over(hand, round));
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

/// What a list of packets has for a round.
pub(crate) fn named(packets: &[String], round: u32) -> Option<&str> {
    packets.get(round.checked_sub(1)? as usize).map(String::as_str).filter(|p| !p.is_empty())
}
