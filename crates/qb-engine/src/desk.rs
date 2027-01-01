//! What the director's desk keeps track of besides games: staff, equipment, who has arrived, what each
//! school owes, and the jobs of the day. All of it is optional, and no game ever waits for any of it.

use std::collections::{BTreeMap, BTreeSet};

use serde::{Deserialize, Serialize};

use crate::command::{Event, Refusal};
use crate::model::*;

pub type PersonId = u32;
pub type ThingId = u32;

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
#[serde(default)]
pub struct Desk {
    pub staff: Vec<Person>,
    pub posts: Vec<Post>,
    pub things: Vec<Thing>,
    pub arrived: BTreeSet<TeamId>,
    /// By the school's name, as its teams have it.
    pub schools: BTreeMap<String, School>,
    pub fees: Fees,
    /// `None` until the director changes the usual list.
    pub tasks: Option<Vec<Task>>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct Person {
    pub id: PersonId,
    pub name: String,
    pub phone: String,
    /// They should not read for its teams, and it may pay less for bringing them.
    pub school: String,
    pub can: Can,
    /// What they do, when that is not in a game room.
    pub job: String,
    pub state: Presence,
}

/// What somebody can do in a game room.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
#[serde(rename_all = "kebab-case")]
pub enum Can {
    Moderate,
    Score,
    #[default]
    Both,
    /// Something else, such as check-in or statistics.
    Other,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
#[serde(rename_all = "kebab-case")]
pub enum Presence {
    #[default]
    Coming,
    Here,
    /// Did not come, or has left.
    Gone,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
#[serde(rename_all = "kebab-case")]
pub enum Job {
    Moderator,
    Scorekeeper,
}

/// Who has a job in a room from this round on, until a later post for the same job. `None` is nobody.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct Post {
    pub room: RoomId,
    pub job: Job,
    pub from: u32,
    pub person: Option<PersonId>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct Thing {
    pub id: ThingId,
    pub kind: Kind,
    /// Different for each, so that it can go on a label.
    pub name: String,
    /// The school or person it goes back to. Empty for the host's own.
    pub from: String,
    pub room: Option<RoomId>,
    pub state: Condition,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
#[serde(rename_all = "kebab-case")]
pub enum Kind {
    Buzzers,
    Device,
    Timer,
    Other,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
#[serde(rename_all = "kebab-case")]
pub enum Condition {
    /// Promised, but not seen yet.
    #[default]
    Coming,
    Works,
    Broken,
    /// Its owner has it again.
    Returned,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
#[serde(default)]
pub struct School {
    pub contact: String,
    pub phone: String,
    /// In cents.
    pub paid: i32,
    /// Added to what it owes, or taken off if it is below zero. In cents.
    pub change: i32,
    pub why: String,
}

/// In cents.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
#[serde(default)]
pub struct Fees {
    pub team: i32,
    /// For a school's second team and any after it, if that differs.
    pub more: Option<i32>,
    /// Off for each buzzer set that works.
    pub buzzers: i32,
    /// Off for each person on the staff.
    pub staff: i32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct Task {
    pub when: When,
    pub text: String,
    pub done: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
#[serde(rename_all = "kebab-case")]
pub enum When {
    Before,
    Morning,
    Lunch,
    End,
}

/// The jobs hosting guides agree on, leaving out the ones Director does or already asks about.
pub fn usual_tasks() -> Vec<Task> {
    use When::*;
    let all: [(When, &str); 17] = [
        (Before, "Confirm the rooms, and get the phone number of someone who can unlock them"),
        (Before, "Confirm staff and who is bringing buzzers"),
        (Before, "Tell each team when to arrive, where to park and what it owes"),
        (Before, "Print the schedule, door signs, desk cards and some paper scoresheets"),
        (Before, "Get the packets ready, with spare ones"),
        (Before, "Pick up the prizes"),
        (Morning, "Unlock the rooms and turn on the lights"),
        (Morning, "Put up signs to check-in, the game rooms and the restrooms"),
        (Morning, "Test every buzzer set, with at least 4 working on each side"),
        (Morning, "Meet with the staff: rules, packets and how to get the director"),
        (Morning, "Meet with the teams: rules, rooms, lunch and how ties are settled"),
        (Lunch, "Check that every result is in, then confirm the playoff brackets"),
        (Lunch, "Tell teams and staff their afternoon rooms"),
        (End, "Give out the prizes"),
        (End, "Give back every buzzer set and device"),
        (End, "Leave each room as you found it, and lock up"),
        (End, "Send the results to the question provider and post them"),
    ];
    all.map(|(when, text)| Task { when, text: text.into(), done: false }).to_vec()
}

/// One thing the director changed at the desk.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
#[serde(tag = "set", rename_all = "kebab-case")]
pub enum DeskChange {
    /// One person per line. A phone number, a school and what they do can follow the name, after commas.
    AddStaff { text: String },
    Person { person: PersonId, name: String, phone: String, school: String, can: Can, job: String },
    Presence { person: PersonId, state: Presence },
    RemovePerson { person: PersonId },
    /// Give somebody a job in a room for every round from this one on, or for this round `only`.
    Post { person: Option<PersonId>, room: RoomId, job: Job, round: u32, only: bool },
    /// Two rooms trade whoever has this job.
    TradePosts { rooms: [RoomId; 2], job: Job, round: u32, only: bool },
    /// Trade rooms, a round at a time, until nobody reads for their own school if that can be helped.
    KeepApart,
    /// Fill the empty places from this round on.
    FillPosts { round: u32 },
    AddThings { kind: Kind, count: u32, name: String, from: String },
    Thing { thing: ThingId, name: String, from: String },
    Condition { things: Vec<ThingId>, state: Condition },
    Place { thing: ThingId, room: Option<RoomId> },
    /// `with` goes to the room that `thing` was in, because `thing` is broken.
    Replace { thing: Option<ThingId>, room: RoomId, with: ThingId },
    /// A buzzer set for every room without one.
    PlaceBuzzers,
    RemoveThing { thing: ThingId },
    Arrived { teams: Vec<TeamId>, here: bool },
    School { school: String, about: School },
    /// All it has paid so far, in cents.
    Paid { school: String, paid: i32 },
    Fees { fees: Fees },
    AddTask { when: When, text: String },
    /// `text` is the job as it was on the screen, in case the list has changed since.
    TickTask { text: String, done: bool },
    RemoveTask { text: String },
}

/// One part of the desk as it is after a change.
///
/// What several people do at once changes one thing, not a whole list. Otherwise undoing something the director did
/// would change nothing once somebody else had ticked off a team.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
#[serde(rename_all = "kebab-case")]
pub enum DeskPart {
    Staff(Vec<Person>),
    Posts(Vec<Post>),
    Things(Vec<Thing>),
    Arrived(BTreeSet<TeamId>),
    Schools(BTreeMap<String, School>),
    Fees(Fees),
    Tasks(Vec<Task>),
    /// Added, or as they are now.
    Someone(Person),
    Seen { person: PersonId, state: Presence },
    Came { teams: Vec<TeamId>, here: bool },
    Put { thing: ThingId, room: Option<RoomId>, state: Condition },
    Paid { school: String, paid: i32 },
}

impl DeskPart {
    pub(crate) fn highest_id(&self) -> Option<u32> {
        match self {
            DeskPart::Staff(all) => all.iter().map(|p| p.id).max(),
            DeskPart::Things(all) => all.iter().map(|x| x.id).max(),
            DeskPart::Someone(p) => Some(p.id),
            _ => None,
        }
    }
}

pub(crate) fn apply(desk: &mut Desk, part: DeskPart) {
    match part {
        DeskPart::Staff(x) => desk.staff = x,
        DeskPart::Posts(x) => desk.posts = x,
        DeskPart::Things(x) => desk.things = x,
        DeskPart::Arrived(x) => desk.arrived = x,
        DeskPart::Schools(x) => desk.schools = x,
        DeskPart::Fees(x) => desk.fees = x,
        DeskPart::Tasks(x) => desk.tasks = Some(x),
        DeskPart::Someone(p) => match desk.staff.iter_mut().find(|x| x.id == p.id) {
            Some(x) => *x = p,
            None => desk.staff.push(p),
        },
        // What these are about may be gone, if adding it was undone.
        DeskPart::Seen { person, state } => desk.staff.iter_mut().filter(|p| p.id == person).for_each(|p| p.state = state),
        DeskPart::Came { teams, here } => teams.iter().for_each(|t| {
            if here { desk.arrived.insert(*t) } else { desk.arrived.remove(t) };
        }),
        DeskPart::Put { thing, room, state } => desk.things.iter_mut().filter(|x| x.id == thing).for_each(|x| (x.room, x.state) = (room, state)),
        DeskPart::Paid { school, paid } => desk.schools.entry(school).or_default().paid = paid,
    }
}

/// The last team of a school got another school name, so what is known about the school goes with it.
pub(crate) fn rename_school(desk: &mut Desk, old: &str, new: &str) {
    if let Some(about) = desk.schools.remove(old) {
        let kept = desk.schools.entry(new.into()).or_default();
        // Two schools that turn out to be one: nobody's payment is lost.
        kept.paid = kept.paid.saturating_add(about.paid);
        kept.change = kept.change.saturating_add(about.change);
        if kept.contact.is_empty() && kept.phone.is_empty() {
            (kept.contact, kept.phone) = (about.contact, about.phone);
        }
        kept.why = [std::mem::take(&mut kept.why), about.why].into_iter().filter(|w| !w.is_empty()).collect::<Vec<_>>().join(", ");
    }
    for name in desk.staff.iter_mut().map(|p| &mut p.school).chain(desk.things.iter_mut().map(|x| &mut x.from)) {
        if same(name, old) {
            *name = new.into();
        }
    }
}

pub(crate) fn same(a: &str, b: &str) -> bool {
    a.trim().to_lowercase() == b.trim().to_lowercase()
}

pub fn school_of(team: &Team) -> &str {
    if team.school.is_empty() { &team.name } else { &team.school }
}

const MOST: usize = 300;

fn tidy(text: &str, most: usize) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(most).collect()
}

/// Whoever has this job in this room in this round.
fn at(posts: &[Post], room: RoomId, job: Job, round: u32) -> Option<PersonId> {
    posts.iter().filter(|p| p.room == room && p.job == job && p.from <= round).max_by_key(|p| p.from)?.person
}

fn put_at(posts: &mut Vec<Post>, room: RoomId, job: Job, from: u32, person: Option<PersonId>) {
    posts.retain(|p| (p.room, p.job, p.from) != (room, job, from));
    posts.push(Post { room, job, from, person });
}

/// The same posts, in order, without those that change nothing.
fn tidied(mut posts: Vec<Post>) -> Vec<Post> {
    posts.sort_by_key(|p| (p.room, p.job, p.from));
    let mut out: Vec<Post> = vec![];
    for p in posts {
        let before = out.last().filter(|b| (b.room, b.job) == (p.room, p.job)).and_then(|b| b.person);
        if before != p.person {
            out.push(p);
        }
    }
    out
}

/// Give somebody a job. They leave the one they had, and go to any they were already given for later.
fn give(t: &Tournament, posts: &mut Vec<Post>, person: Option<PersonId>, room: RoomId, job: Job, round: u32, only: bool) {
    if only {
        let then = at(posts, room, job, round + 1);
        put_at(posts, room, job, round + 1, then);
    }
    if let Some(who) = person {
        let mut others: Vec<(RoomId, Job)> = posts.iter().map(|p| (p.room, p.job)).filter(|x| *x != (room, job)).collect();
        others.sort_unstable();
        others.dedup();
        for (r, j) in others {
            // A game that is over keeps whoever was there.
            if at(posts, r, j, round) == Some(who) && t.next_in(r, round) == round {
                if only {
                    let then = at(posts, r, j, round + 1);
                    put_at(posts, r, j, round + 1, then);
                }
                put_at(posts, r, j, round, None);
            }
        }
        let next = posts.iter().filter(|p| p.person == person && p.from > round && (p.room, p.job) != (room, job)).map(|p| p.from).min();
        let already = |posts: &[Post], from| posts.iter().any(|p| p.room == room && p.job == job && p.from > round && p.from <= from);
        if let Some(from) = next.filter(|n| !only && !already(posts, *n)) {
            put_at(posts, room, job, from, None);
        }
    }
    put_at(posts, room, job, round, person);
}

impl Tournament {
    pub fn person(&self, id: PersonId) -> Option<&Person> {
        self.desk.staff.iter().find(|p| p.id == id)
    }
    pub fn on_duty(&self, room: RoomId, job: Job, round: u32) -> Option<&Person> {
        self.person(at(&self.desk.posts, room, job, round)?)
    }
    /// Who the director gave this job in this game.
    pub fn official(&self, game: &Game, job: Job) -> Option<&Person> {
        self.on_duty(game.room?, job, game.round)
    }
    /// The first round that is not over.
    pub fn open_round(&self) -> u32 {
        let last = self.last_round();
        (1..=last).find(|r| !self.round_done(*r)).unwrap_or(last.max(1))
    }
    /// The first round, from this one on, whose game in this room is not over.
    fn next_in(&self, room: RoomId, round: u32) -> u32 {
        let over = |r: &u32| self.games.iter().any(|g| g.round == *r && g.room == Some(room) && self.is_settled(g));
        (round..).find(|r| !over(r)).unwrap_or(round)
    }
    /// Whether this person had a job in a game that has been played or has begun.
    pub fn has_worked(&self, person: PersonId) -> bool {
        self.games
            .iter()
            .filter(|g| self.begun.contains_key(&g.id) || self.results.get(&g.id).is_some_and(|r| r.outcome == Outcome::Played))
            .any(|g| [Job::Moderator, Job::Scorekeeper].iter().any(|j| self.official(g, *j).is_some_and(|p| p.id == person)))
    }
    /// Somebody would read for a team from their own school.
    pub fn own_school(&self, person: &Person, game: &Game) -> bool {
        !person.school.is_empty()
            && self.sides(game).is_some_and(|s| s.iter().filter_map(|id| self.team(*id)).any(|x| same(school_of(x), &person.school)))
    }
    /// The game still to finish in this room in this round.
    pub fn playing_in(&self, room: RoomId, round: u32) -> Option<&Game> {
        self.games.iter().find(|g| g.round == round && g.room == Some(room) && !self.is_settled(g))
    }
    /// The working buzzer set in a room.
    pub fn buzzers_in(&self, room: RoomId) -> Option<&Thing> {
        self.desk.things.iter().find(|x| x.kind == Kind::Buzzers && x.room == Some(room) && matches!(x.state, Condition::Works | Condition::Coming))
    }
    /// Buzzer sets that no room has, or whose room is gone, those that are here first.
    pub fn spare_buzzers(&self) -> Vec<&Thing> {
        let spare = |x: &&Thing| x.kind == Kind::Buzzers && x.room.is_none_or(|r| self.room(r).is_none()) && matches!(x.state, Condition::Works | Condition::Coming);
        let mut all: Vec<&Thing> = self.desk.things.iter().filter(spare).collect();
        all.sort_by_key(|x| x.state != Condition::Works);
        all
    }
}

type Decision = Result<Vec<Event>, Refusal>;

fn no(message: impl Into<String>) -> Decision {
    Err(Refusal::new(message))
}

fn set(part: DeskPart) -> Decision {
    Ok(vec![Event::DeskSet { part }])
}

fn set_posts(t: &Tournament, posts: Vec<Post>) -> Decision {
    let posts = tidied(posts);
    if posts == t.desk.posts { Ok(vec![]) } else { set(DeskPart::Posts(posts)) }
}

pub(crate) fn decide(t: &Tournament, change: &DeskChange) -> Decision {
    let d = &t.desk;
    let gone = || Refusal::new("That person is not on the staff list any more.");
    let lost = || Refusal::new("That is not on the equipment list any more.");
    match change {
        DeskChange::AddStaff { text } => {
            let mut staff = d.staff.clone();
            let mut events = vec![];
            let mut id = t.next_id;
            for line in text.lines() {
                let Some(mut p) = read_person(t, line) else { continue };
                if staff.iter().any(|x| same(&x.name, &p.name)) {
                    continue;
                }
                p.id = id;
                id += 1;
                events.push(Event::DeskSet { part: DeskPart::Someone(p.clone()) });
                staff.push(p);
            }
            if staff.len() > MOST {
                return no(format!("The staff list can hold {MOST} people."));
            }
            if staff.len() == d.staff.len() {
                return no("Everyone there is already on the staff list.");
            }
            Ok(events)
        }
        DeskChange::Person { person, name, phone, school, can, job } => {
            let name = tidy(name, 60);
            if name.is_empty() {
                return no("Type a name.");
            }
            if d.staff.iter().any(|p| p.id != *person && same(&p.name, &name)) {
                return no(format!("{name} is already on the staff list."));
            }
            let mut staff = d.staff.clone();
            let p = staff.iter_mut().find(|p| p.id == *person).ok_or_else(gone)?;
            let job = if *can == Can::Other { tidy(job, 60) } else { String::new() };
            (p.name, p.phone, p.school, p.can, p.job) = (name, tidy(phone, 40), school_named(t, school), *can, job);
            let now = p.clone();
            if staff == d.staff { Ok(vec![]) } else { set(DeskPart::Someone(now)) }
        }
        DeskChange::Presence { person, state } => {
            t.person(*person).ok_or_else(gone)?;
            let mut events = set(DeskPart::Seen { person: *person, state: *state })?;
            if *state == Presence::Gone {
                // What they did in earlier rounds stays.
                events.extend(set_posts(t, without(&d.posts, *person, |room| t.next_in(room, t.open_round())))?);
            }
            Ok(events)
        }
        DeskChange::RemovePerson { person } => {
            let p = t.person(*person).ok_or_else(gone)?;
            let worked = t.games.iter().any(|g| {
                t.results.contains_key(&g.id) && [Job::Moderator, Job::Scorekeeper].iter().any(|j| t.official(g, *j).is_some_and(|x| x.id == p.id))
            });
            if worked {
                return no(format!("{} has worked in a finished game. Choose Left instead, and the reports keep their name.", p.name));
            }
            let mut events = set_posts(t, without(&d.posts, *person, |_| 0))?;
            events.extend(set(DeskPart::Staff(d.staff.iter().filter(|p| p.id != *person).cloned().collect()))?);
            Ok(events)
        }
        DeskChange::Post { person, room, job, round, only } => {
            if t.room(*room).is_none() {
                return no("That room is gone.");
            }
            let mut events = vec![];
            if let Some(id) = person {
                let mut staff = d.staff.clone();
                let p = staff.iter_mut().find(|p| p.id == *id).ok_or_else(gone)?;
                // Giving somebody a room says that they are here after all.
                if p.state == Presence::Gone {
                    p.state = Presence::Here;
                    events = set(DeskPart::Staff(staff))?;
                }
            }
            let mut posts = d.posts.clone();
            let round = (*round).max(1);
            if *only {
                give(t, &mut posts, *person, *room, *job, round, true);
            } else {
                // For good, so nothing planned for later is left to move anybody again. Games that are
                // over keep whoever was there.
                if let Some(id) = person {
                    posts = without(&posts, *id, |r| t.next_in(r, round));
                }
                let from = t.next_in(*room, round);
                posts.retain(|p| (p.room, p.job) != (*room, *job) || p.from < from);
                put_at(&mut posts, *room, *job, from, *person);
            }
            events.extend(set_posts(t, posts)?);
            Ok(events)
        }
        DeskChange::TradePosts { rooms: [a, b], job, round, only } => {
            if a == b || t.room(*a).is_none() || t.room(*b).is_none() {
                return no("Choose two rooms.");
            }
            set_posts(t, traded(&d.posts, [*a, *b], *job, *round, *only))
        }
        DeskChange::KeepApart => {
            let mut after = t.clone();
            let mut rooms: Vec<Game> = t.games.iter().filter(|g| !t.is_settled(g) && !t.begun.contains_key(&g.id)).cloned().collect();
            rooms.sort_by_key(|g| (g.round, g.room));
            for g in rooms {
                let clash = after.official(&g, Job::Moderator).is_some_and(|p| after.own_school(p, &g));
                if let (true, Some(room), Some((other, _))) = (clash, g.room, way_out(&after, &g)) {
                    after.desk.posts = tidied(traded(&after.desk.posts, [room, other], Job::Moderator, g.round, true));
                }
            }
            set_posts(t, after.desk.posts)
        }
        DeskChange::FillPosts { round } => {
            let posts = filled(t, (*round).max(1));
            if tidied(posts.clone()) == d.posts {
                return no("Nobody is free to fill a place. Add staff, or change what someone can do.");
            }
            set_posts(t, posts)
        }
        DeskChange::AddThings { kind, count, name, from } => {
            if d.things.len() + *count as usize > MOST || *count == 0 {
                return no(format!("The equipment list can hold {MOST} things."));
            }
            let mut things = d.things.clone();
            let base = match kind {
                Kind::Buzzers => "Buzzers".into(),
                Kind::Device => "Device".into(),
                Kind::Timer => "Timer".into(),
                Kind::Other => tidy(name, 40),
            };
            if base.is_empty() {
                return no("Say what it is.");
            }
            let alone = *kind == Kind::Other && *count == 1 && !things.iter().any(|x| same(&x.name, &base));
            let from = school_named(t, from);
            for i in 0..*count {
                let name = if alone {
                    base.clone()
                } else {
                    (1..).map(|n| format!("{base} {n}")).find(|n| !things.iter().any(|x| same(&x.name, n))).unwrap_or_default()
                };
                // The host's own is already here.
                let state = if from.is_empty() { Condition::Works } else { Condition::Coming };
                things.push(Thing { id: t.next_id + i, kind: *kind, name, from: from.clone(), room: None, state });
            }
            set(DeskPart::Things(things))
        }
        DeskChange::Thing { thing, name, from } => {
            let name = tidy(name, 40);
            if name.is_empty() {
                return no("Give it a name.");
            }
            if d.things.iter().any(|x| x.id != *thing && same(&x.name, &name)) {
                return no(format!("Something else is already called {name}."));
            }
            let mut things = d.things.clone();
            let x = things.iter_mut().find(|x| x.id == *thing).ok_or_else(lost)?;
            (x.name, x.from) = (name, school_named(t, from));
            if things == d.things { Ok(vec![]) } else { set(DeskPart::Things(things)) }
        }
        DeskChange::Condition { things: which, state } => {
            let mut things = d.things.clone();
            for x in things.iter_mut().filter(|x| which.contains(&x.id)) {
                x.state = *state;
                if matches!(state, Condition::Broken | Condition::Returned) {
                    x.room = None;
                }
            }
            if things == d.things { Ok(vec![]) } else { set(DeskPart::Things(things)) }
        }
        DeskChange::Place { thing, room } => {
            let x = d.things.iter().find(|x| x.id == *thing).ok_or_else(lost)?;
            if room.is_some_and(|r| t.room(r).is_none()) {
                return no("That room is gone.");
            }
            // Nobody sends a broken one to a room, so it works again.
            let mended = room.is_some() && matches!(x.state, Condition::Broken | Condition::Returned);
            let state = if mended { Condition::Works } else { x.state };
            if (x.room, x.state) == (*room, state) { Ok(vec![]) } else { set(DeskPart::Put { thing: *thing, room: *room, state }) }
        }
        DeskChange::Replace { thing, room, with } => {
            let mut things = d.things.clone();
            if t.room(*room).is_none() {
                return no("That room is gone.");
            }
            if t.buzzers_in(*room).map(|x| x.id) != *thing || !t.spare_buzzers().iter().any(|x| x.id == *with) {
                return no("The buzzers have moved since then. Look at Equipment.");
            }
            if let Some(old) = things.iter_mut().find(|x| Some(x.id) == *thing) {
                (old.room, old.state) = (None, Condition::Broken);
            }
            let new = things.iter_mut().find(|x| x.id == *with).ok_or_else(lost)?;
            (new.room, new.state) = (Some(*room), Condition::Works);
            set(DeskPart::Things(things))
        }
        DeskChange::PlaceBuzzers => {
            let mut things = d.things.clone();
            let mut spare = t.spare_buzzers().into_iter().map(|x| x.id);
            let open = t.open_round();
            let used = |r: &&Room| t.games.iter().any(|g| g.round >= open && g.room == Some(r.id));
            let mut placed = false;
            for r in t.rooms.iter().filter(used).filter(|r| t.buzzers_in(r.id).is_none()) {
                let Some(id) = spare.next() else { break };
                if let Some(x) = things.iter_mut().find(|x| x.id == id) {
                    (x.room, placed) = (Some(r.id), true);
                }
            }
            if placed { set(DeskPart::Things(things)) } else { no("There is no spare buzzer set, or no room that needs one.") }
        }
        DeskChange::RemoveThing { thing } => {
            set(DeskPart::Things(d.things.iter().filter(|x| x.id != *thing).cloned().collect()))
        }
        DeskChange::Arrived { teams, here } => {
            let teams: Vec<TeamId> = teams.iter().copied().filter(|id| t.team(*id).is_some() && d.arrived.contains(id) != *here).collect();
            if teams.is_empty() { Ok(vec![]) } else { set(DeskPart::Came { teams, here: *here }) }
        }
        DeskChange::School { school, about } => {
            if !t.teams.iter().any(|x| school_of(x) == school) {
                return no("That school has no teams here any more.");
            }
            if [about.paid, about.change].iter().any(|x| !(-MONEY..=MONEY).contains(x)) {
                return no("That amount is too large.");
            }
            let about = School {
                contact: tidy(&about.contact, 60),
                phone: tidy(&about.phone, 40),
                why: tidy(&about.why, 80),
                ..about.clone()
            };
            let mut schools = d.schools.clone();
            schools.insert(school.clone(), about);
            if schools == d.schools { Ok(vec![]) } else { set(DeskPart::Schools(schools)) }
        }
        DeskChange::Paid { school, paid } => {
            if !t.teams.iter().any(|x| school_of(x) == school) {
                return no("That school has no teams here any more.");
            }
            if !(-MONEY..=MONEY).contains(paid) {
                return no("That amount is too large.");
            }
            set(DeskPart::Paid { school: school.clone(), paid: *paid })
        }
        DeskChange::Fees { fees } => {
            if [fees.team, fees.more.unwrap_or(0), fees.buzzers, fees.staff].iter().any(|x| !(0..=FEE).contains(x)) {
                return no("Those amounts do not look right.");
            }
            if *fees == d.fees { Ok(vec![]) } else { set(DeskPart::Fees(fees.clone())) }
        }
        DeskChange::AddTask { when, text } => {
            let mut tasks = d.tasks.clone().unwrap_or_else(usual_tasks);
            let text = tidy(text, 160);
            if text.is_empty() {
                return no("Say what the job is.");
            }
            if tasks.iter().any(|x| same(&x.text, &text)) {
                return no("That is already on the checklist.");
            }
            if tasks.len() >= MOST {
                return no(format!("The checklist can hold {MOST} jobs."));
            }
            let at = tasks.iter().rposition(|x| x.when <= *when).map_or(0, |i| i + 1);
            tasks.insert(at, Task { when: *when, text, done: false });
            set(DeskPart::Tasks(tasks))
        }
        DeskChange::TickTask { text, done } => {
            let mut tasks = d.tasks.clone().unwrap_or_else(usual_tasks);
            let Some(x) = tasks.iter_mut().find(|x| x.text == *text) else { return no("That job is not on the checklist any more.") };
            x.done = *done;
            set(DeskPart::Tasks(tasks))
        }
        DeskChange::RemoveTask { text } => {
            let mut tasks = d.tasks.clone().unwrap_or_else(usual_tasks);
            tasks.retain(|x| x.text != *text);
            set(DeskPart::Tasks(tasks))
        }
    }
}

/// $100,000, in cents. Anything more is a slip.
const MONEY: i32 = 10_000_000;

/// $10,000 for each team, set or person, so that no bill is too long a number to add up.
const FEE: i32 = 1_000_000;

/// A school as its teams spell it, or what was typed if none has that name.
fn school_named(t: &Tournament, typed: &str) -> String {
    let typed = tidy(typed, 60);
    t.teams.iter().map(school_of).find(|s| same(s, &typed)).map_or(typed, str::to_string)
}

/// "Jordan Hill, 555-0101, Greenwood, moderator". What follows the name can be in any order.
fn read_person(t: &Tournament, line: &str) -> Option<Person> {
    let mut parts = line.split([',', '\t', ';']).map(|p| tidy(p, 60)).filter(|p| !p.is_empty());
    let name = parts.next()?;
    let mut p =
        Person { id: 0, name, phone: String::new(), school: String::new(), can: Can::Both, job: String::new(), state: Presence::Coming };
    for part in parts {
        let low = part.to_lowercase();
        let digits = part.chars().filter(char::is_ascii_digit).count();
        let letters = part.chars().filter(|c| c.is_alphabetic()).count();
        let known = t.teams.iter().any(|x| same(school_of(x), &part));
        if known {
            p.school = school_named(t, &part);
        } else if digits >= 7 && letters <= 3 {
            p.phone = part;
        } else if ["moderator", "reader", "moderates", "reads", "mod"].contains(&low.as_str()) {
            p.can = Can::Moderate;
        } else if ["scorekeeper", "scorer", "scores", "keeps score"].contains(&low.as_str()) {
            p.can = Can::Score;
        } else if ["both", "either"].contains(&low.as_str()) {
            p.can = Can::Both;
        } else if p.school.is_empty() {
            p.school = part;
        }
    }
    Some(p)
}

/// The posts once somebody has left, from the round `start` gives for each room.
fn without(posts: &[Post], person: PersonId, start: impl Fn(RoomId) -> u32) -> Vec<Post> {
    let mut out = posts.to_vec();
    for p in posts.iter().filter(|p| p.person == Some(person)) {
        let round = start(p.room);
        if p.from >= round {
            put_at(&mut out, p.room, p.job, p.from, None);
        } else if at(posts, p.room, p.job, round) == Some(person) {
            put_at(&mut out, p.room, p.job, round, None);
        }
    }
    out
}

pub(crate) fn traded(posts: &[Post], [a, b]: [RoomId; 2], job: Job, round: u32, only: bool) -> Vec<Post> {
    let mut out = posts.to_vec();
    let slot = |room: RoomId, r: u32| at(posts, room, job, r);
    if only {
        for room in [a, b] {
            put_at(&mut out, room, job, round + 1, slot(room, round + 1));
        }
        put_at(&mut out, a, job, round, slot(b, round));
        put_at(&mut out, b, job, round, slot(a, round));
        return out;
    }
    let mut changes: Vec<u32> = posts.iter().filter(|p| p.job == job && [a, b].contains(&p.room) && p.from > round).map(|p| p.from).collect();
    changes.push(round);
    for r in changes {
        put_at(&mut out, a, job, r, slot(b, r));
        put_at(&mut out, b, job, r, slot(a, r));
    }
    out
}

/// How many games this person would have to sit through with their own school playing, staying in this
/// room from this round until they are due somewhere else.
fn awkward(t: &Tournament, posts: &[Post], person: &Person, room: RoomId, round: u32) -> usize {
    let until = posts.iter().filter(|p| p.person == Some(person.id) && p.from > round).map(|p| p.from).min().unwrap_or(u32::MAX);
    t.games.iter().filter(|g| g.room == Some(room) && (round..until).contains(&g.round) && !t.is_settled(g) && t.own_school(person, g)).count()
}

/// Everyone who can, given a place that is still empty. Moderators come first, because a game can do
/// without a scorekeeper. People who are placed stay where they are.
fn filled(t: &Tournament, round: u32) -> Vec<Post> {
    let mut posts = t.desk.posts.clone();
    let anyone_here = t.desk.staff.iter().any(|p| p.state == Presence::Here);
    for job in [Job::Moderator, Job::Scorekeeper] {
        for r in round..=t.last_round() {
            let mut placed: Vec<RoomId> = vec![];
            for room in t.rooms.iter().map(|x| x.id).filter(|x| t.playing_in(*x, r).is_some()) {
                if at(&posts, room, job, r).is_some() {
                    continue;
                }
                let busy: BTreeSet<PersonId> = posts.iter().filter(|p| t.room(p.room).is_some()).filter_map(|p| at(&posts, p.room, p.job, r)).collect();
                let able = |p: &&Person| match job {
                    Job::Moderator => matches!(p.can, Can::Moderate | Can::Both),
                    Job::Scorekeeper => matches!(p.can, Can::Score | Can::Both),
                };
                let best = t
                    .desk
                    .staff
                    .iter()
                    .filter(|p| p.state != Presence::Gone && !busy.contains(&p.id))
                    .filter(able)
                    .min_by_key(|p| (anyone_here && p.state != Presence::Here, awkward(t, &posts, p, room, r) * usize::from(job == Job::Moderator), p.can == Can::Both));
                if let Some(p) = best {
                    give(t, &mut posts, Some(p.id), room, job, r, false);
                    placed.push(room);
                }
            }
            if job == Job::Moderator {
                settle(t, &mut posts, &placed, r);
            }
        }
    }
    posts
}

/// Trade the rooms just filled between their moderators, for as long as that keeps more people away from
/// their own school.
fn settle(t: &Tournament, posts: &mut Vec<Post>, rooms: &[RoomId], round: u32) {
    let cost = |posts: &[Post], room: RoomId| {
        at(posts, room, Job::Moderator, round).and_then(|id| t.person(id)).map_or(0, |p| awkward(t, posts, p, room, round))
    };
    for _ in 0..4 {
        let mut better = false;
        for (i, a) in rooms.iter().enumerate() {
            for b in &rooms[i + 1..] {
                let before = cost(posts, *a) + cost(posts, *b);
                if before == 0 {
                    continue;
                }
                let new = traded(posts, [*a, *b], Job::Moderator, round, false);
                if cost(&new, *a) + cost(&new, *b) < before {
                    (*posts, better) = (new, true);
                }
            }
        }
        if !better {
            return;
        }
    }
}

/// Another room to trade moderators with for one round, so that neither reads for their own school.
pub(crate) fn way_out(t: &Tournament, game: &Game) -> Option<(RoomId, PersonId)> {
    let room = game.room?;
    let ours = t.official(game, Job::Moderator)?;
    t.games
        .iter()
        .filter(|g| g.round == game.round && g.id != game.id && !t.is_settled(g) && !t.begun.contains_key(&g.id))
        .filter(|g| g.room != Some(room) && !t.own_school(ours, g))
        .filter_map(|g| Some((g.room?, t.official(g, Job::Moderator)?)))
        .find(|(_, theirs)| !t.own_school(theirs, game))
        .map(|(other, theirs)| (other, theirs.id))
}

/// What a school owes, as the lines of a bill. In cents.
pub fn bill(t: &Tournament, school: &str) -> Vec<(String, i32)> {
    let (d, f) = (&t.desk, &t.desk.fees);
    let played = |x: &Team| t.results.keys().any(|g| t.game(*g).and_then(|g| t.sides(g)).is_some_and(|s| s.contains(&x.id)));
    // A team that left still owes if it came.
    let teams = t.teams.iter().filter(|x| school_of(x) == school && (!x.dropped || d.arrived.contains(&x.id) || played(x))).count() as i32;
    let sets = d.things.iter().filter(|x| x.kind == Kind::Buzzers && same(&x.from, school) && x.state != Condition::Broken).count() as i32;
    let people = d.staff.iter().filter(|p| same(&p.school, school) && (p.state != Presence::Gone || t.has_worked(p.id))).count() as i32;
    let many = |n: i32, one: &str, more: &str| if n == 1 { format!("1 {one}") } else { format!("{n} {more}") };
    let mut out = vec![];
    match f.more.filter(|m| *m != f.team && teams > 1) {
        Some(more) => out.extend([("First team".into(), f.team), (many(teams - 1, "more team", "more teams"), more * (teams - 1))]),
        None => out.push((many(teams, "team", "teams"), f.team * teams)),
    }
    out.push((many(sets, "buzzer set brought", "buzzer sets brought"), -f.buzzers * sets));
    out.push((many(people, "person on the staff", "people on the staff"), -f.staff * people));
    if let Some(about) = d.schools.get(school) {
        out.push((if about.why.is_empty() { "Change".into() } else { about.why.clone() }, about.change));
    }
    out.retain(|(_, cents)| *cents != 0);
    let total: i32 = out.iter().map(|(_, c)| c).sum();
    if total < 0 {
        out.push(("Discounts stop at the entry fee".into(), -total));
    }
    out
}
