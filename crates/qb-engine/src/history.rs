//! The log a tournament is made from, and undo.

use serde::{Deserialize, Serialize};

use crate::apply::next_id_after;
use crate::desk::{DeskChange, Presence};
use crate::{apply, decide, Command, Event, Refusal, Tournament};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Actor {
    Director,
    Room,
}

/// Who made a change, when it was not made at the computer that runs the tournament.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MadeBy {
    pub device: String,
    /// What to call them.
    pub name: String,
}

/// One command and what it did. This is what gets stored; it is never changed or removed.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Recorded {
    pub seq: u64,
    /// Milliseconds since 1970, supplied by the caller.
    pub at: i64,
    pub actor: Actor,
    pub label: String,
    pub events: Vec<Event>,
    /// This entry cancels an earlier one.
    pub undoes: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub by: Option<MadeBy>,
}

#[derive(Debug, Clone, Default)]
pub struct History {
    records: Vec<Recorded>,
    state: Tournament,
}

impl History {
    /// Rebuild from stored entries.
    pub fn load(records: Vec<Recorded>) -> Self {
        let state = replay(&records);
        History { records, state }
    }
    pub fn state(&self) -> &Tournament {
        &self.state
    }
    pub fn records(&self) -> &[Recorded] {
        &self.records
    }

    /// When each round was started, in milliseconds since 1970.
    pub fn began(&self) -> std::collections::BTreeMap<u32, i64> {
        let cancelled = self.cancelled();
        let kept = self.records.iter().filter(|r| !cancelled.contains(&r.seq));
        kept.flat_map(|r| r.events.iter().map(move |e| (e, r.at)))
            .filter_map(|(e, at)| if let Event::RoundStarted { round } = e { Some((*round, at)) } else { None })
            .collect()
    }

    /// Work out what a command does without doing it. Store the entry, then call [`History::commit`].
    pub fn prepare(&self, command: &Command, actor: Actor, at: i64) -> Result<Option<Recorded>, Refusal> {
        let events = decide(&self.state, command)?;
        Ok((!events.is_empty()).then(|| Recorded {
            seq: self.next_seq(),
            at,
            actor,
            label: label(&self.state, command),
            events,
            undoes: None,
            by: None,
        }))
    }

    /// Undo the director's latest change. Results that arrive from rooms are never undone this way.
    pub fn prepare_undo(&self, at: i64) -> Result<Recorded, Refusal> {
        let target = self.undoable().ok_or_else(|| Refusal::new("There is nothing to undo."))?;
        let kept: Vec<Recorded> = self.records.iter().filter(|r| r.seq != target.seq).cloned().collect();
        let after = replay_without(&kept, &self.cancelled());
        // Later work, such as a result from a room, must still make sense without this change.
        for later in self.records.iter().filter(|r| r.seq > target.seq && !self.cancelled().contains(&r.seq)) {
            for event in &later.events {
                if let Event::ResultSet { game, .. }
                | Event::ResultHeld { held: crate::Held { game, .. } }
                | Event::GameBegun { game, .. } = event
                {
                    let teams = |t: &Tournament| t.game(*game).and_then(|g| t.sides(g));
                    if teams(&after) != teams(&self.state) {
                        return Err(Refusal::new(format!(
                            "“{}” cannot be undone, because games have started since.",
                            target.label
                        )));
                    }
                }
            }
        }
        Ok(Recorded {
            seq: self.next_seq(),
            at,
            actor: Actor::Director,
            label: format!("Undid: {}", target.label),
            events: vec![],
            undoes: Some(target.seq),
            by: None,
        })
    }

    pub fn commit(&mut self, record: Recorded) {
        if record.undoes.is_some() {
            self.records.push(record);
            self.state = replay(&self.records);
        } else {
            record.events.iter().for_each(|e| apply(&mut self.state, e));
            self.records.push(record);
        }
    }

    /// The change undo would take back. Naming a new tournament is not one: there is nothing before it.
    pub fn undoable(&self) -> Option<&Recorded> {
        let cancelled = self.cancelled();
        self.records
            .iter()
            .rev()
            .filter(|r| r.seq > 1 || !matches!(r.events[..], [Event::Renamed { .. }]))
            .find(|r| r.actor == Actor::Director && r.undoes.is_none() && !cancelled.contains(&r.seq))
    }

    fn next_seq(&self) -> u64 {
        self.last_seq() + 1
    }
    fn cancelled(&self) -> Vec<u64> {
        self.records.iter().filter_map(|r| r.undoes).collect()
    }
}

fn replay(records: &[Recorded]) -> Tournament {
    let cancelled: Vec<u64> = records.iter().filter_map(|r| r.undoes).collect();
    let mut t = replay_without(records, &cancelled);
    t.next_id = records.iter().flat_map(|r| &r.events).map(next_id_after).fold(t.next_id, u32::max);
    t
}

fn replay_without(records: &[Recorded], cancelled: &[u64]) -> Tournament {
    let mut t = Tournament::default();
    for event in records.iter().filter(|r| !cancelled.contains(&r.seq)).flat_map(|r| &r.events) {
        apply(&mut t, event);
    }
    t
}

/// What the undo button and the history list call a change.
fn label(t: &Tournament, command: &Command) -> String {
    let team = |id: &u32| t.team(*id).map_or("a team".to_string(), |x| x.name.clone());
    let game = |id: &u32| match t.game(*id).and_then(|g| t.sides(g)) {
        Some([a, b]) => format!("{} – {}", team(&a), team(&b)),
        None => "a game".into(),
    };
    match command {
        Command::Rename { .. } => "Rename tournament".into(),
        Command::AddTeams { .. } => "Add teams".into(),
        Command::SetDivisions { .. } => "Change divisions".into(),
        Command::AssignTeams { teams, division, .. } => {
            let to = t.division(*division).map_or("a division", |d| &d.name);
            match &teams[..] {
                [one] => format!("Move {} to {to}", team(one)),
                many => format!("Move {} teams to {to}", many.len()),
            }
        }
        Command::SetTeam { team: id, .. } => format!("Edit {}", team(id)),
        Command::JoinLate { name, .. } => format!("Add {}", name.trim()),
        Command::SetTimes { .. } => "Change round times".into(),
        Command::SetTieOrder { .. } => "Change how ties are settled".into(),
        Command::SetReading { game: id, .. } => format!("Packet for {}", game(id)),
        Command::ImportTeams { day: Some(_), .. } => "Open a file".into(),
        Command::ImportTeams { .. } => "Import teams".into(),
        Command::SetDetails { .. } => "Change tournament details".into(),
        Command::SetPackets { .. } => "Change packets".into(),
        Command::OrderTeams { .. } => "Reorder teams".into(),
        Command::RemoveTeam { team: id, .. } => format!("Remove {}", team(id)),
        Command::SetRoomCount { count } => format!("Use {count} rooms"),
        Command::RenameRoom { .. } => "Rename room".into(),
        Command::CloseRoom { room: id, closed, .. } => {
            let name = t.room(*id).map_or("room", |r| &r.name);
            if *closed { format!("Close {name}") } else { format!("Use {name} again") }
        }
        Command::SetRounds { count, .. } => format!("Plan for {count} rounds"),
        Command::SetRules { .. } => "Change scoring".into(),
        Command::ChoosePlan { .. } => "Choose format".into(),
        Command::SetBreak { name: Some(n), .. } => format!("Add {}", n.to_lowercase()),
        Command::SetBreak { .. } => "Remove break".into(),
        Command::StartRound { round } => format!("Start round {round}"),
        Command::EnterResult { game: id, .. } => format!("Score for {}", game(id)),
        Command::ClearResult { game: id, .. } => format!("Erase score for {}", game(id)),
        Command::RecordFinal { game: id, .. } => format!("Final from the room: {}", game(id)),
        Command::RecordImport { game: id, .. } => format!("Final from a file: {}", game(id)),
        Command::RecordBegun { game: id, .. } => format!("Room started {}", game(id)),
        Command::RecordPlayers { team: id, .. } => format!("Players for {}", team(id)),
        Command::SettleHeld { game: id, .. } | Command::RefuseHeld { game: id, .. } => format!("Decide {}", game(id)),
        Command::SettleProtest { game: id } => format!("Settle the protest in {}", game(id)),
        Command::PlaceStray { game: Some(id), .. } => format!("Use a score for {}", game(id)),
        Command::PlaceStray { .. } => "Leave a score out".into(),
        Command::SkipNumbers => "Open a saved copy".into(),
        Command::ConfirmBrackets { .. } => "Confirm brackets".into(),
        Command::BreakTie { .. } => "Break tie".into(),
        Command::MoveGame { game: id, .. } | Command::MoveRound { game: id, .. } => format!("Move {}", game(id)),
        Command::AddGame { tiebreaker: true, .. } => "Add tiebreaker".into(),
        Command::AddGame { .. } => "Add game".into(),
        Command::RemoveGame { game: id, .. } => format!("Remove {}", game(id)),
        Command::ChangeGame { game: id, .. } => format!("Change {}", game(id)),
        Command::TradeTeams { teams: [a, b], .. } => format!("Trade {} and {}", team(a), team(b)),
        Command::SetSwaps { .. } => "Change final places".into(),
        Command::SetAwards { .. } => "Change awards".into(),
        Command::Desk { change } => desk_label(t, change),
    }
}

fn desk_label(t: &Tournament, change: &DeskChange) -> String {
    let who = |id: &u32| t.person(*id).map_or("someone".to_string(), |p| p.name.clone());
    let thing = |id: &u32| t.desk.things.iter().find(|x| x.id == *id).map_or("equipment".to_string(), |x| x.name.clone());
    let room = |id: &u32| t.room(*id).map_or("a room".to_string(), |r| r.name.clone());
    match change {
        DeskChange::AddStaff { .. } => "Add staff".into(),
        DeskChange::Person { person, .. } => format!("Edit {}", who(person)),
        DeskChange::Presence { person, state: Presence::Here } => format!("Mark {} here", who(person)),
        DeskChange::Presence { person, state: Presence::Gone } => format!("Mark {} as left", who(person)),
        DeskChange::Presence { person, .. } => format!("Mark {} not here", who(person)),
        DeskChange::RemovePerson { person } => format!("Remove {}", who(person)),
        DeskChange::Post { person: Some(p), room: r, .. } => format!("Put {} in {}", who(p), room(r)),
        DeskChange::Post { room: r, .. } => format!("Put nobody in {}", room(r)),
        DeskChange::TradePosts { rooms: [a, b], .. } => format!("Trade staff in {} and {}", room(a), room(b)),
        DeskChange::KeepApart => "Trade rooms".into(),
        DeskChange::FillPosts { .. } => "Fill empty staff places".into(),
        DeskChange::AddThings { .. } => "Add equipment".into(),
        DeskChange::Thing { thing: id, .. } => format!("Edit {}", thing(id)),
        DeskChange::Condition { things, .. } => match &things[..] {
            [one] => format!("Change {}", thing(one)),
            _ => "Change equipment".into(),
        },
        DeskChange::Place { thing: id, room: Some(r) } => format!("Put {} in {}", thing(id), room(r)),
        DeskChange::Place { thing: id, .. } => format!("Take back {}", thing(id)),
        DeskChange::Replace { with, room: r, .. } => format!("Send {} to {}", thing(with), room(r)),
        DeskChange::PlaceBuzzers => "Place buzzers".into(),
        DeskChange::RemoveThing { thing: id } => format!("Remove {}", thing(id)),
        DeskChange::Arrived { .. } => "Check in".into(),
        DeskChange::School { school, .. } => format!("Edit {school}"),
        DeskChange::Paid { school, .. } => format!("Payment from {school}"),
        DeskChange::Fees { .. } => "Change fees".into(),
        DeskChange::AddTask { .. } | DeskChange::TickTask { .. } | DeskChange::RemoveTask { .. } => "Change the checklist".into(),
    }
}
