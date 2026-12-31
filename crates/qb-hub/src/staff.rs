//! Devices that signed in with the staff code: who holds each one, what it shows and what it may do.
//! See docs/director-v2/SPEC.md, section 6.15.

use std::collections::BTreeMap;

use qb_engine::desk::{Can, Condition, Desk, DeskChange, Kind, PersonId, Presence};
use qb_engine::history::Actor;
use qb_engine::view::{self, joining, listed, DeskView, Joining, Live};
use qb_engine::{Command, Job, Outcome, Refusal};
use qb_link::proto::{FromDirector, Refused};
use qb_link::staff::*;
use serde::{Deserialize, Serialize};

use crate::core::{broken, say, Answer, Core};
use crate::directing::Director;
use crate::rooms::Way;

/// Kept in the tournament file.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Staffing {
    /// Goes up with each new staff code. The secret is made from it.
    pub turn: u32,
    pub jobs: StaffJobs,
    /// By device. A device in a room is here too if it typed a name, or came from the staff page.
    pub who: BTreeMap<String, Who>,
    /// When each thing that staff can change was last changed, so that an older change arriving late does nothing.
    /// See [`subject`].
    pub changed: BTreeMap<String, i64>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Who {
    pub person: Option<PersonId>,
    /// It was let in with the staff code, so it can always come back to the staff page.
    pub staff: bool,
    /// It may let others in.
    pub lead: bool,
}

/// What the director changes about staff devices.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
#[serde(tag = "set", rename_all = "kebab-case")]
pub enum StaffChange {
    Jobs { jobs: StaffJobs },
    Lead { device: String, on: bool },
    /// Make a code that lets one device direct.
    Direct { name: String },
    /// That device cannot direct any more.
    EndDirect { place: u32 },
    /// Everyone has to sign in again. Rooms carry on.
    NewCode,
}

/// The desk, and who is signed in to help with it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct DeskPage {
    #[serde(flatten)]
    pub desk: DeskView,
    pub sign_in: SignIn,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct SignIn {
    /// The staff QR code's contents.
    pub link: String,
    /// What to type at qbsheet.com/join. `None` while that cannot work.
    pub code: Option<String>,
    pub jobs: StaffJobs,
    pub devices: Vec<StaffDevice>,
    /// Asking to sign in as staff.
    pub joining: Vec<Joining>,
    /// Who can direct from another device.
    pub directors: Vec<Director>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct StaffDevice {
    pub id: String,
    pub name: String,
    pub person: Option<PersonId>,
    /// The room it is scoring in.
    pub room: Option<String>,
    pub connected: bool,
    pub lead: bool,
}

/// How a device that typed a code says who it is: "Jordan Hill / iPad (Safari)". Must match `introduce` in
/// packages/link-client/src/join.ts.
pub fn names(said: &str) -> (Option<String>, String) {
    match said.rsplit_once(" / ") {
        Some((who, device)) if !who.trim().is_empty() => (Some(crate::core::clip(who.trim(), 60)), device.into()),
        _ => (None, said.into()),
    }
}

/// What an act sets, if a later one could set it again. Anything else is refused once it is out of date.
fn subject(device: &str, act: &StaffAct) -> Option<String> {
    match act {
        StaffAct::Me { .. } | StaffAct::New { .. } => Some(format!("me {device}")),
        StaffAct::Team { team, .. } => Some(format!("team {team}")),
        StaffAct::Person { person, .. } => Some(format!("person {person}")),
        StaffAct::Buzzers { thing, .. } => Some(format!("buzzers {thing}")),
        _ => None,
    }
}

/// `Err` when it could not be saved, so the device keeps it and tries again. `Some` says why it cannot be done.
type Done = Result<Option<String>, ()>;

fn no(why: &str) -> Done {
    Ok(Some(why.into()))
}

impl Core {
    pub(crate) fn is_staff(&self, device: &str) -> bool {
        self.staffing.who.get(device).is_some_and(|w| w.staff)
    }
    /// The name of whoever holds a device.
    pub(crate) fn holder(&self, device: &str) -> Option<String> {
        let person = self.staffing.who.get(device).and_then(|w| w.person).and_then(|p| self.history.state().person(p));
        person.map(|p| p.name.clone()).or_else(|| self.claimed.get(device).cloned())
    }

    fn keep_staffing(&mut self, staffing: Staffing) -> Result<(), Refusal> {
        if staffing != self.staffing {
            self.store.set_fact("staff", &serde_json::to_vec(&staffing).unwrap_or_default()).map_err(broken)?;
            self.staffing = staffing;
            self.changed = true;
        }
        Ok(())
    }

    /// Note when these were changed.
    fn mark(&mut self, subjects: Vec<String>, at: i64) {
        if subjects.is_empty() {
            return;
        }
        let mut next = self.staffing.clone();
        next.changed.extend(subjects.into_iter().map(|s| (s, at)));
        if let Err(why) = self.keep_staffing(next) {
            self.note(why.message);
        }
    }

    /// Whatever anybody just changed on the desk that staff can change too.
    pub(crate) fn mark_desk(&mut self, before: &Desk) {
        let after = &self.history.state().desk;
        let teams = before.arrived.symmetric_difference(&after.arrived).map(|t| format!("team {t}"));
        let people = after.staff.iter().filter(|p| before.staff.iter().any(|x| x.id == p.id && x.state != p.state));
        let things = after.things.iter().filter(|t| before.things.iter().any(|x| x.id == t.id && x.room != t.room));
        let changed = teams.chain(people.map(|p| format!("person {}", p.id))).chain(things.map(|t| format!("buzzers {}", t.id))).collect();
        self.mark(changed, crate::now());
    }

    /// A device was let in, by its code or by the director. A name on the staff list is that person.
    pub(crate) fn sign_in(&mut self, device: &str, staff: bool, name: Option<&str>) {
        let mut next = self.staffing.clone();
        if staff {
            next.who.entry(device.into()).or_default().staff = true;
        }
        if self.keep_staffing(next).is_err() {
            return;
        }
        let known = self.staffing.who.get(device).is_some_and(|w| w.person.is_some());
        if let Some(name) = name.filter(|_| !known) {
            let act = match listed(self.history.state(), name) {
                Some(p) => StaffAct::Me { person: p.id },
                None if staff => StaffAct::New { name: name.into() },
                None => return,
            };
            let _ = self.do_act(device, "", &act);
        }
    }
    /// It has to scan the code again.
    pub(crate) fn sign_out(&mut self, device: &str) {
        let mut next = self.staffing.clone();
        next.who.remove(device);
        self.claimed.remove(device);
        let _ = self.keep_staffing(next);
    }

    pub(crate) fn change_staffing(&mut self, change: StaffChange) -> Answer {
        self.running()?;
        let mut next = self.staffing.clone();
        match change {
            StaffChange::Jobs { jobs } => next.jobs = jobs,
            StaffChange::Lead { device, on } => match next.who.get_mut(&device).filter(|w| w.staff) {
                Some(w) => w.lead = on,
                None => return Err(Refusal::new("That device is not signed in any more.")),
            },
            StaffChange::Direct { name } => return self.let_direct(&name),
            StaffChange::EndDirect { place } => return self.end_directing(|p| p == place),
            StaffChange::NewCode => {
                self.end_directing(|_| true)?;
                next.turn += 1;
                next.who.values_mut().for_each(|w| (w.staff, w.lead) = (false, false));
                self.keep_staffing(next)?;
                self.new_staff_code().map_err(broken)?;
                let out: Vec<String> = self.devices.iter().filter(|d| d.room == STAFF).map(|d| d.id.clone()).collect();
                for id in out {
                    self.store.forget_device(&id).map_err(broken)?;
                    self.devices.retain(|d| d.id != id);
                    for t in self.talking.values_mut().filter(|t| t.device.as_ref() == Some(&id)) {
                        (t.device, t.allowed) = (None, false);
                        say(&t.conn, &FromDirector::No { why: Refused::NotAllowed, v: None });
                    }
                }
                return Ok(());
            }
        }
        self.keep_staffing(next)
    }

    /// What every staff device shows. [`Core::staff_for`] adds what is only for one.
    pub(crate) fn staff_state(&self) -> StaffState {
        let t = self.history.state();
        let desk = view::desk(t);
        let jobs = self.staffing.jobs.clone();
        let open = t.open_round();
        let teams = |g: &qb_engine::Game| {
            let name = |id| t.team(id).map_or(String::new(), |x| x.name.clone());
            t.sides(g).map(|s| s.map(name))
        };
        let schools = desk.schools.iter().map(|s| StaffSchool {
            name: s.name.clone(),
            teams: s.teams.iter().filter(|x| !x.left).map(|x| StaffTeam { id: x.team, name: x.name.clone(), here: x.here }).collect(),
            contact: Some([s.about.contact.as_str(), s.about.phone.as_str()].iter().filter(|x| !x.is_empty()).copied().collect::<Vec<_>>().join(", "))
                .filter(|c| jobs.phones && !c.is_empty()),
            owes: Some(s.total - s.about.paid).filter(|_| jobs.fees && !s.bill.is_empty()),
        });
        let round = t.started.contains(&open).then(|| {
            let games: Vec<_> = t.games.iter().filter(|g| g.round == open && !t.is_off(g)).collect();
            StaffRound { round: open, done: games.iter().filter(|g| t.is_settled(g)).count() as u32, games: games.len() as u32 }
        });
        let works = |s: Condition| matches!(s, Condition::Works | Condition::Coming);
        let paper = t.games.iter().filter(|g| t.started.contains(&g.round) && !t.is_settled(g) && !t.held.iter().any(|h| h.game == g.id));
        StaffState {
            tournament: t.name.clone(),
            people: t.desk.staff.iter().filter(|p| p.state != Presence::Gone).map(|p| StaffPerson { id: p.id, name: p.name.clone(), here: p.state == Presence::Here }).collect(),
            rooms: t
                .rooms
                .iter()
                .map(|r| StaffRoom {
                    id: r.id,
                    name: r.name.clone(),
                    scores: self.ways.of(r.id) == Way::Qbsheet,
                    taken: self.devices.iter().any(|d| d.room == r.id && d.allowed),
                    no_buzzers: jobs.help && desk.no_buzzers.contains(&r.id),
                })
                .collect(),
            schools: if jobs.check_in { schools.filter(|s| !s.teams.is_empty()).collect() } else { vec![] },
            round: round.filter(|_| jobs.help),
            calls: if jobs.help { self.calls.iter().filter_map(|c| {
                let room_name = t.room(c.room)?.name.clone();
                Some(StaffCall { room: c.room, room_name, reason: c.reason.clone(), at: c.at, coming: c.coming, who: c.who.clone(), ruling: c.ruling })
            }).collect() } else { vec![] },
            buzzers: if jobs.help { t.desk.things.iter().filter(|x| x.kind == Kind::Buzzers && works(x.state)).map(|x| StaffBuzzers { id: x.id, name: x.name.clone(), room: x.room }).collect() } else { vec![] },
            paper: if jobs.scores { paper.filter_map(|g| {
                let room = g.room.filter(|r| self.ways.of(*r) == Way::Paper)?;
                Some(StaffGame { id: g.id, round: g.round, room_name: t.room(room)?.name.clone(), teams: teams(g)? })
            }).collect() } else { vec![] },
            jobs,
            ..StaffState::default()
        }
    }

    pub(crate) fn staff_for(&self, device: &str, mut all: StaffState, live: &Live) -> StaffState {
        let t = self.history.state();
        let who = self.staffing.who.get(device).cloned().unwrap_or_default();
        let Some(me) = who.person.and_then(|p| t.person(p)) else {
            all.lead = who.lead;
            return self.with_asks(all, live);
        };
        all.me = Some(me.id);
        all.lead = who.lead;
        if !all.people.iter().any(|p| p.id == me.id) {
            all.people.push(StaffPerson { id: me.id, name: me.name.clone(), here: false });
        }
        let mut games: Vec<_> = t.games.iter().filter(|g| !t.is_off(g)).collect();
        games.sort_by_key(|g| g.round);
        for g in games {
            let Some(room) = g.room.and_then(|r| t.room(r)) else { continue };
            for (job, words) in [(Job::Moderator, "Moderator"), (Job::Scorekeeper, "Scorekeeper")] {
                if t.official(g, job).is_none_or(|p| p.id != me.id) {
                    continue;
                }
                let name = |id| t.team(id).map_or(String::new(), |x| x.name.clone());
                all.duties.push(StaffDuty {
                    round: g.round,
                    room: room.id,
                    room_name: room.name.clone(),
                    job: words.into(),
                    teams: t.sides(g).map_or_else(Default::default, |s| s.map(name)),
                    planned: t.planned(g.round).filter(|_| !g.tiebreaker),
                    done: t.is_settled(g),
                });
            }
        }
        self.with_asks(all, live)
    }
    fn with_asks(&self, mut all: StaffState, live: &Live) -> StaffState {
        if all.lead {
            let ask = |j: Joining| StaffAsk { name: j.who.map_or(j.name.clone(), |w| format!("{w}, {}", j.name)), device: j.device, room_name: j.room_name, number: j.number };
            all.joining = live.devices.iter().filter(|d| d.waiting).map(|d| ask(joining(self.history.state(), d))).collect();
        }
        all
    }

    /// Something done on a staff device. `None` when there is nothing to answer yet.
    pub(crate) fn act_staff(&mut self, device: &str, id: String, at: i64, act: &StaffAct) -> Option<FromDirector> {
        if !(8..=64).contains(&id.len()) {
            return None;
        }
        match self.store.receipt(&id) {
            Ok(Some(problem)) => return Some(FromDirector::Did { id, problem }),
            Ok(None) => {}
            Err(e) => {
                self.note(e.to_string());
                return None;
            }
        }
        // Its change may have been saved just before its receipt could not be.
        match self.store.has_command(&id) {
            Ok(true) => return Some(FromDirector::Did { id, problem: None }),
            Ok(false) => {}
            Err(e) => {
                self.note(e.to_string());
                return None;
            }
        }
        let made = if at > 0 { at.min(crate::now()) } else { crate::now() };
        let subject = subject(device, act);
        let late = subject.as_ref().and_then(|s| self.staffing.changed.get(s)).is_some_and(|last| *last > made);
        let problem = if !self.is_staff(device) {
            Some("This device is not signed in as staff any more.".into())
        } else if late {
            // What was done since stands, and the device is shown it.
            None
        } else {
            let problem = self.do_act(device, &id, act).ok()?;
            if problem.is_none() {
                self.mark(subject.into_iter().collect(), made);
            }
            problem
        };
        // Unanswered, the device sends it again. So nothing is answered that would not be remembered.
        if let Err(e) = self.store.add_receipt(&id, problem.as_deref()) {
            self.note(e.to_string());
            return None;
        }
        Some(FromDirector::Did { id, problem })
    }

    fn do_act(&mut self, device: &str, id: &str, act: &StaffAct) -> Done {
        let jobs = self.staffing.jobs.clone();
        let desk = |change| Command::Desk { change };
        const OFF: &str = "The director turned this off for staff.";
        match act {
            StaffAct::Me { person } => {
                let Some(state) = self.history.state().person(*person).map(|p| p.state) else {
                    return no("That name is not on the staff list any more.");
                };
                let mut next = self.staffing.clone();
                next.who.entry(device.into()).or_default().person = Some(*person);
                self.claimed.remove(device);
                self.keep_staffing(next).map_err(drop)?;
                if state == Presence::Here { Ok(None) } else { self.staff_do(id, &desk(DeskChange::Presence { person: *person, state: Presence::Here })) }
            }
            StaffAct::New { name } => {
                // After a comma the list would read a phone number or a school.
                let name = crate::core::clip(name.replace([',', '\n', '\r', '\t'], " ").trim(), 60);
                if name.is_empty() {
                    return no("Type your name.");
                }
                let added = listed(self.history.state(), &name).is_none();
                if added {
                    if let Some(why) = self.staff_do("", &desk(DeskChange::AddStaff { text: name.clone() }))? {
                        return no(&why);
                    }
                }
                let Some(p) = listed(self.history.state(), &name).cloned() else { return no("That name could not be added.") };
                if added {
                    // Nobody has said that they can read or keep score, so they are not given a room.
                    let change = DeskChange::Person { person: p.id, name: p.name, phone: p.phone, school: p.school, can: Can::Other, job: p.job };
                    self.staff_do("", &desk(change))?;
                }
                self.do_act(device, id, &StaffAct::Me { person: p.id })
            }
            StaffAct::Team { .. } | StaffAct::Person { .. } if !jobs.check_in => no(OFF),
            StaffAct::Team { team, here } => self.staff_do(id, &desk(DeskChange::Arrived { teams: vec![*team], here: *here })),
            StaffAct::Person { person, here } => {
                let state = if *here { Presence::Here } else { Presence::Coming };
                self.staff_do(id, &desk(DeskChange::Presence { person: *person, state }))
            }
            StaffAct::Paid { .. } if !jobs.fees || !jobs.check_in => no(OFF),
            StaffAct::Paid { school, owed } => {
                let all = view::desk(self.history.state()).schools;
                let Some(line) = all.into_iter().find(|s| s.name == *school) else { return no("That school is gone.") };
                if line.total == line.about.paid {
                    return Ok(None);
                }
                if line.total - line.about.paid != *owed {
                    return no(&format!("What {school} owes has changed. Look again before you take the money."));
                }
                self.staff_do(id, &desk(DeskChange::Paid { school: school.clone(), paid: line.total }))
            }
            StaffAct::Call { .. } | StaffAct::Buzzers { .. } if !jobs.help => no(OFF),
            StaffAct::Call { room, at, coming } => {
                let who = self.holder(device);
                let mut calls = self.calls.clone();
                if !*coming && calls.iter().any(|c| (c.room, c.at) == (*room, *at) && c.ruling) {
                    return no("Only the director can settle this. They press Done when it is.");
                }
                // It may have been dealt with already, and a newer call is a different one.
                if *coming {
                    calls.iter_mut().filter(|c| c.room == *room && c.at == *at).for_each(|c| (c.coming, c.who) = (true, who.clone()));
                } else {
                    calls.retain(|c| (c.room, c.at) != (*room, *at));
                }
                self.keep_calls(calls).map_err(drop)?;
                Ok(None)
            }
            StaffAct::Buzzers { thing, room } => {
                let t = self.history.state();
                if !t.desk.things.iter().any(|x| x.id == *thing && x.kind == Kind::Buzzers) {
                    return no("That buzzer set is not on the list any more.");
                }
                self.staff_do(id, &desk(DeskChange::Place { thing: *thing, room: *room }))
            }
            StaffAct::Score { .. } if !jobs.scores => no(OFF),
            StaffAct::Score { game, points } => {
                if !self.staff_state().paper.iter().any(|g| g.id == *game) {
                    return no("That game already has a score, or is not on paper any more. The director can change it.");
                }
                self.staff_do(id, &Command::EnterResult { game: *game, points: *points, outcome: Outcome::Played, sheet: None, settles: false, force: false })
            }
            StaffAct::Join { device: other, allow } => {
                if !self.staffing.who.get(device).is_some_and(|w| w.lead) {
                    return no("Only the director can let people in from here.");
                }
                // Only those asking. Sending a device away stays with the director.
                if !self.live().devices.iter().any(|d| d.id == *other && d.waiting) {
                    return no("That device is not asking any more.");
                }
                Ok(self.decide_device(other, *allow).err().map(|r| r.message))
            }
        }
    }

    /// Filed as a room's doing, so that the director's undo passes over it.
    fn staff_do(&mut self, id: &str, command: &Command) -> Done {
        match self.history.prepare(command, Actor::Room, crate::now()) {
            Ok(Some(record)) => {
                let saved = self.save(record, Some(id).filter(|x| !x.is_empty()));
                saved.map(|()| None).map_err(|why| self.note(why.message))
            }
            Ok(None) => Ok(None),
            Err(refusal) => no(&refusal.message),
        }
    }

    pub(crate) fn desk_page(&self, live: &Live) -> DeskPage {
        let t = self.history.state();
        let mine = |id: &str| self.staffing.who.get(id).filter(|w| w.staff);
        let devices = self.devices.iter().filter(|d| d.allowed).filter_map(|d| {
            let who = mine(&d.id)?;
            Some(StaffDevice {
                id: d.id.clone(),
                name: d.name.clone(),
                person: who.person.filter(|p| t.person(*p).is_some()),
                room: t.room(d.room).map(|r| r.name.clone()),
                connected: live.devices.iter().any(|l| l.id == d.id && l.connected),
                lead: who.lead,
            })
        });
        DeskPage {
            desk: view::desk(t),
            sign_in: SignIn {
                link: self.link(STAFF),
                code: self.code_of(STAFF),
                jobs: self.staffing.jobs.clone(),
                devices: devices.collect(),
                joining: live.devices.iter().filter(|d| d.waiting && d.room == STAFF).map(|d| joining(t, d)).collect(),
                directors: self.directors(),
            },
        }
    }
}
