//! Whether a command still means what somebody meant by it, when the tournament has changed since their
//! screen was drawn.

use crate::desk::{DeskChange, DeskPart, PersonId, ThingId};
use crate::history::{Actor, Recorded};
use crate::{Command, Event, GameId, Group, History, Slot, StageId, TeamId, Tournament};

/// Something that a command and a change can both be about.
#[derive(Debug, Clone, PartialEq, Eq)]
enum About {
    Game(GameId),
    /// Where a team stands, which its results decide.
    Standing(TeamId),
    Team(TeamId),
    /// Whether a team has arrived.
    Here(TeamId),
    Person(PersonId),
    Thing(ThingId),
    School(String),
}

impl History {
    pub fn last_seq(&self) -> u64 {
        self.records().last().map_or(0, |r| r.seq)
    }

    /// The latest change that somebody whose screen shows everything up to `seen` should look at before they do
    /// this. That is anything another person directing did, and whatever arrived about the same game, team or
    /// person. Other rooms' scores are not a reason to stop. `device` is the one they are using, and its own
    /// changes are no surprise to them.
    pub fn changed_since(&self, seen: u64, device: Option<&str>, command: &Command) -> Option<&Recorded> {
        let about = of_command(self.state(), command);
        self.records().iter().rev().take_while(|r| r.seq > seen).find(|r| match r.actor {
            Actor::Director => r.by.as_ref().map(|b| b.device.as_str()) != device,
            Actor::Room => r.events.iter().flat_map(|e| of_event(self.state(), e)).any(|a| about.contains(&a)),
        })
    }
}

fn school(name: &str) -> About {
    About::School(name.trim().to_lowercase())
}

/// Where the teams in these groups stand.
fn standings(groups: &[Group]) -> impl Iterator<Item = About> + '_ {
    groups.iter().filter_map(Group::members).flatten().map(About::Standing)
}

/// Everybody whose results decide who is in a stage's brackets, whether or not they get a place in one.
fn feeding(t: &Tournament, stage: StageId) -> Vec<About> {
    let groups_of = |id: StageId| t.stage(id).map_or(&[][..], |s| &s.groups);
    let slots = groups_of(stage).iter().flat_map(|g| &g.slots);
    slots
        .flat_map(|slot| match slot {
            Slot::Team { .. } => vec![],
            Slot::Place { stage, group, .. } => vec![(*stage, *group)],
            Slot::Wild { stage, groups, .. } => groups.iter().map(|g| (*stage, *g)).collect(),
        })
        .filter_map(|(s, g)| groups_of(s).get(g))
        .flat_map(|g| standings(std::slice::from_ref(g)))
        .collect()
}

fn of_command(t: &Tournament, command: &Command) -> Vec<About> {
    match command {
        Command::SetTeam { team, .. } | Command::RemoveTeam { team, .. } => vec![About::Team(*team)],
        Command::SetReading { game, .. }
        | Command::EnterResult { game, .. }
        | Command::ClearResult { game, .. }
        | Command::SettleHeld { game, .. }
        | Command::SettleProtest { game }
        | Command::RefuseHeld { game, .. }
        | Command::PlaceStray { game: Some(game), .. }
        | Command::MoveGame { game, .. }
        | Command::RemoveGame { game, .. }
        | Command::MoveRound { game, .. }
        | Command::ChangeGame { game, .. } => vec![About::Game(*game)],
        Command::ConfirmBrackets { stage, .. } => feeding(t, *stage),
        Command::BreakTie { stage, group, .. } => {
            let groups = t.stage(*stage).map_or(&[][..], |s| &s.groups);
            // A number past the last group is a tie for a wild card, which a result in any of them can change.
            standings(groups.get(*group).map_or(groups, std::slice::from_ref)).collect()
        }
        Command::AssignTeams { teams, .. } => teams.iter().map(|id| About::Team(*id)).collect(),
        Command::Desk { change } => of_desk(change),
        _ => vec![],
    }
}

fn of_desk(change: &DeskChange) -> Vec<About> {
    match change {
        DeskChange::Person { person, .. } | DeskChange::Presence { person, .. } | DeskChange::RemovePerson { person } => {
            vec![About::Person(*person)]
        }
        DeskChange::Thing { thing, .. } | DeskChange::Place { thing, .. } | DeskChange::RemoveThing { thing } => {
            vec![About::Thing(*thing)]
        }
        DeskChange::Condition { things, .. } => things.iter().map(|x| About::Thing(*x)).collect(),
        DeskChange::Replace { thing, with, .. } => thing.iter().chain([with]).map(|x| About::Thing(*x)).collect(),
        DeskChange::Arrived { teams, .. } => teams.iter().map(|t| About::Here(*t)).collect(),
        DeskChange::School { school: name, .. } | DeskChange::Paid { school: name, .. } => vec![school(name)],
        _ => vec![],
    }
}

/// Only what a room, a file or staff can cause. Anything another person directing did counts whatever it is about.
fn of_event(t: &Tournament, event: &Event) -> Vec<About> {
    match event {
        Event::ResultSet { game, .. } | Event::ResultCleared { game } => {
            let teams = t.game(*game).and_then(|g| t.sides(g)).into_iter().flatten().map(About::Standing);
            teams.chain([About::Game(*game)]).collect()
        }
        Event::ResultHeld { held } => vec![About::Game(held.game)],
        Event::ProtestsSet { game, .. }
        | Event::ProtestsSettled { game, .. }
        | Event::HeldDropped { game }
        | Event::HeldRefused { game, .. }
        | Event::HeldWithdrawn { game, .. }
        | Event::GameBegun { game, .. } => vec![About::Game(*game)],
        Event::TeamChanged { team, .. } => vec![About::Team(*team)],
        Event::DeskSet { part } => match part {
            DeskPart::Someone(p) => vec![About::Person(p.id)],
            DeskPart::Seen { person, .. } => vec![About::Person(*person)],
            DeskPart::Came { teams, .. } => teams.iter().map(|t| About::Here(*t)).collect(),
            DeskPart::Put { thing, .. } => vec![About::Thing(*thing)],
            DeskPart::Paid { school: name, .. } => vec![school(name)],
            _ => vec![],
        },
        _ => vec![],
    }
}
