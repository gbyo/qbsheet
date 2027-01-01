use serde::{Deserialize, Serialize};

use super::setup::{agreed, parts};
use super::{side_names, team_name, Choice, Live};
use crate::command::Command;
use crate::desk::*;
use crate::model::*;

/// Staff, equipment, check-in and the checklist.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct DeskView {
    pub name: String,
    pub details: Details,
    /// The first round that is not over, which changes to rooms start from.
    pub open: u32,
    pub in_play: bool,
    pub rooms: Vec<Room>,
    pub staff: Vec<Person>,
    /// Who works where, for each round of the schedule.
    pub rounds: Vec<DutyRound>,
    /// Moderators who would read for their own school.
    pub clashes: Vec<Clash>,
    pub things: Vec<Thing>,
    /// Rooms with games to come and no buzzer set. Empty when no buzzers are listed.
    pub no_buzzers: Vec<RoomId>,
    pub schools: Vec<SchoolLine>,
    pub fees: Fees,
    pub tasks: Vec<Task>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct DutyRound {
    pub round: u32,
    pub stage: String,
    pub done: bool,
    pub rooms: Vec<DutyRoom>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct DutyRoom {
    pub room: RoomId,
    pub division: Option<DivisionName>,
    pub names: [String; 2],
    pub moderator: Option<PersonId>,
    pub scorekeeper: Option<PersonId>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct Clash {
    pub round: u32,
    pub room: RoomId,
    pub room_name: String,
    pub text: String,
    /// Trade rooms with somebody for that round.
    pub fix: Option<Choice>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct SchoolLine {
    pub name: String,
    pub about: School,
    pub teams: Vec<ArrivalTeam>,
    /// Each line of what it owes, in cents. Empty when there are no fees.
    pub bill: Vec<BillLine>,
    pub total: i32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct BillLine {
    pub what: String,
    pub cents: i32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct ArrivalTeam {
    pub team: TeamId,
    pub name: String,
    pub here: bool,
    pub left: bool,
}

/// Something that will hold a round up. Nothing waits for it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct Missing {
    pub what: MissingKind,
    /// Where or who, each with what helps, such as "Dixie (Pat Lee, 555-0101)".
    pub who: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
#[serde(rename_all = "kebab-case")]
pub enum MissingKind {
    Teams,
    /// Rooms without a moderator.
    Moderators,
    /// People who have a room and are not here yet.
    Staff,
    Clashes,
    /// Rooms without buzzers.
    Buzzers,
}

fn with_phone(name: &str, phone: &str) -> String {
    if phone.is_empty() { name.into() } else { format!("{name}, {phone}") }
}

/// The person to call about a team, if the director has one.
pub fn contact(t: &Tournament, team: TeamId) -> Option<String> {
    let about = t.desk.schools.get(school_of(t.team(team)?))?;
    match (about.contact.is_empty(), about.phone.is_empty()) {
        (true, true) => None,
        (true, false) => Some(about.phone.clone()),
        _ => Some(with_phone(&about.contact, &about.phone)),
    }
}

/// Somebody on the staff list, by the name they typed.
pub fn listed<'a>(t: &'a Tournament, name: &str) -> Option<&'a Person> {
    let name = name.split_whitespace().collect::<Vec<_>>().join(" ");
    t.desk.staff.iter().find(|p| crate::desk::same(&p.name, &name))
}

/// What the director sees about a device that asks to join.
pub fn joining(t: &Tournament, d: &super::LiveDevice) -> super::Joining {
    let known = d.who.as_deref().and_then(|w| listed(t, w)).map(|p| {
        let round = t.open_round();
        let post = t.rooms.iter().find_map(|r| {
            let job = [Job::Moderator, Job::Scorekeeper].into_iter().find(|j| t.on_duty(r.id, *j, round).is_some_and(|x| x.id == p.id))?;
            Some(format!("{}, {}", if job == Job::Moderator { "Moderator" } else { "Scorekeeper" }, r.name))
        });
        post.or(Some(p.job.clone()).filter(|j| !j.is_empty())).unwrap_or_else(|| "a helper".into())
    });
    super::Joining {
        device: d.id.clone(),
        name: d.name.clone(),
        room_name: t.room(d.room).map_or(String::new(), |r| r.name.clone()),
        who: d.who.clone(),
        known,
        number: d.number.clone(),
    }
}

/// What is still missing for this round's games that have not begun.
pub fn missing(t: &Tournament, live: &Live, round: u32) -> Vec<Missing> {
    let d = &t.desk;
    let games: Vec<&Game> = t
        .games
        .iter()
        .filter(|g| g.round == round && !t.is_settled(g) && !t.begun.contains_key(&g.id) && !live.games.contains_key(&g.id))
        .filter(|g| !t.held.iter().any(|h| h.game == g.id))
        .collect();
    let mut out = vec![];
    let mut say = |what, who: Vec<String>| {
        if !who.is_empty() {
            out.push(Missing { what, who });
        }
    };
    // Whoever has played or worked in a game today is here, whether or not anybody ticked them off.
    let over = || t.games.iter().filter(|g| t.results.get(&g.id).is_some_and(|r| r.outcome == Outcome::Played) || t.begun.contains_key(&g.id));
    let played = |id: TeamId| over().any(|g| t.sides(g).is_some_and(|s| s.contains(&id)));
    let room = |g: &Game| g.room.and_then(|r| t.room(r)).map(|r| r.name.clone());
    // Until somebody has been checked in, the director is not using check-in.
    if t.teams.iter().any(|x| d.arrived.contains(&x.id)) {
        let away = games.iter().filter_map(|g| t.sides(g)).flatten().filter(|id| !d.arrived.contains(id) && !played(*id));
        let line = |id| contact(t, id).map_or_else(|| team_name(t, id), |c| format!("{} ({c})", team_name(t, id)));
        say(MissingKind::Teams, away.map(line).collect());
    }
    // The only moderator may have left, and then no post is left either.
    if !d.posts.is_empty() || d.staff.iter().any(|p| p.state == Presence::Gone) {
        say(MissingKind::Moderators, games.iter().filter(|g| t.official(g, Job::Moderator).is_none()).filter_map(|g| room(g)).collect());
        if d.staff.iter().any(|p| p.state == Presence::Here) {
            let due = games.iter().flat_map(|g| [Job::Moderator, Job::Scorekeeper].into_iter().filter_map(move |j| Some((*g, t.official(g, j)?))));
            let away = due.filter(|(_, p)| p.state == Presence::Coming && !t.has_worked(p.id));
            let line = |(g, p): (&Game, &Person)| Some(format!("{} ({})", p.name, [Some(p.phone.clone()).filter(|x| !x.is_empty()), room(g)].into_iter().flatten().collect::<Vec<_>>().join(", ")));
            say(MissingKind::Staff, away.filter_map(line).collect());
        }
        say(MissingKind::Clashes, clashes(t).into_iter().filter(|c| c.round == round && games.iter().any(|g| g.room == Some(c.room))).map(|c| c.text).collect());
    }
    if uses_buzzers(t) {
        say(MissingKind::Buzzers, games.iter().filter(|g| g.room.is_some_and(|r| t.buzzers_in(r).is_none())).filter_map(|g| room(g)).collect());
    }
    out
}

fn uses_buzzers(t: &Tournament) -> bool {
    t.desk.things.iter().any(|x| x.kind == Kind::Buzzers)
}

fn clashes(t: &Tournament) -> Vec<Clash> {
    let mut games: Vec<&Game> = t.games.iter().filter(|g| !t.is_settled(g) && !t.begun.contains_key(&g.id)).collect();
    games.sort_by_key(|g| (g.round, g.room));
    let clash = |g: &Game| {
        let person = t.official(g, Job::Moderator).filter(|p| t.own_school(p, g))?;
        let room = g.room?;
        let room_name = t.room(room)?.name.clone();
        let fix = way_out(t, g).and_then(|(other, id)| {
            let change = DeskChange::TradePosts { rooms: [room, other], job: Job::Moderator, round: g.round, only: true };
            Some(Choice { label: format!("Trade with {} for round {}", t.person(id)?.name, g.round), command: Command::Desk { change } })
        });
        let text = format!("{} would read for {} in {room_name}", person.name, person.school);
        Some(Clash { round: g.round, room, room_name, text, fix })
    };
    games.into_iter().filter_map(clash).collect()
}

pub fn desk(t: &Tournament) -> DeskView {
    let d = &t.desk;
    let open = t.open_round();
    let mut schools: Vec<SchoolLine> = vec![];
    for team in &t.teams {
        let name = school_of(team);
        let line = ArrivalTeam { team: team.id, name: team.name.clone(), here: d.arrived.contains(&team.id), left: team.dropped };
        match schools.iter_mut().find(|s| s.name == name) {
            Some(s) => s.teams.push(line),
            None => {
                let bill: Vec<BillLine> = if d.fees == Fees::default() && d.schools.values().all(|s| s.change == 0 && s.paid == 0) {
                    vec![]
                } else {
                    bill(t, name).into_iter().map(|(what, cents)| BillLine { what, cents }).collect()
                };
                let total = bill.iter().map(|b| b.cents).sum();
                schools.push(SchoolLine { name: name.into(), about: d.schools.get(name).cloned().unwrap_or_default(), teams: vec![line], bill, total });
            }
        }
    }
    schools.sort_by_key(|s| s.name.to_lowercase());
    let fields = t.each_field();
    let many = fields.iter().any(|(_, x)| x.stages.len() > 1);
    DeskView {
        name: t.name.clone(),
        details: t.details.clone(),
        open,
        in_play: t.in_play(),
        rooms: t.rooms.clone(),
        staff: d.staff.clone(),
        rounds: (1..=t.last_round())
            .map(|round| {
                let games = |room: RoomId| t.games.iter().find(|g| g.round == round && g.room == Some(room) && !t.is_off(g));
                let first = t.games.iter().find(|g| g.round == round).and_then(|g| t.stage(g.stage));
                DutyRound {
                    round,
                    stage: match first.filter(|_| many) {
                        Some(_) if !t.divisions.is_empty() => agreed(&parts(&fields, round), |p| &p.stage),
                        first => first.map_or(String::new(), |s| s.name.clone()),
                    },
                    done: t.round_done(round),
                    rooms: t
                        .rooms
                        .iter()
                        .filter_map(|r| {
                            let g = games(r.id)?;
                            let who = |job| t.official(g, job).map(|p| p.id);
                            Some(DutyRoom { room: r.id, division: t.division_of(g).and_then(|d| t.division(d)).map(DivisionName::from), names: side_names(t, g), moderator: who(Job::Moderator), scorekeeper: who(Job::Scorekeeper) })
                        })
                        .collect(),
                }
            })
            .collect(),
        clashes: clashes(t),
        things: d.things.clone(),
        no_buzzers: t
            .rooms
            .iter()
            .filter(|r| uses_buzzers(t) && t.buzzers_in(r.id).is_none())
            .filter(|r| t.games.iter().any(|g| g.round >= open && g.room == Some(r.id) && !t.is_settled(g)))
            .map(|r| r.id)
            .collect(),
        schools,
        fees: d.fees.clone(),
        tasks: d.tasks.clone().unwrap_or_else(usual_tasks),
    }
}

/// Help with a room's call: who to phone, and a spare buzzer set to send.
pub(super) fn call_help(t: &Tournament, room: RoomId, game: Option<GameId>, reason: &str) -> (Vec<String>, Vec<Choice>) {
    let named = game.and_then(|id| t.game(id)).filter(|g| g.room == Some(room));
    let Some(game) = named.or_else(|| t.playing_in(room, t.games.iter().filter(|g| g.room == Some(room) && !t.is_settled(g)).map(|g| g.round).min().unwrap_or(0))) else {
        return (vec![], vec![]);
    };
    let low = reason.to_lowercase();
    if low.contains("team is not here") {
        let sides: Vec<TeamId> = t.sides(game).into_iter().flatten().collect();
        let away: Vec<TeamId> = sides.iter().copied().filter(|id| !t.desk.arrived.contains(id)).collect();
        // Both came this morning, so either could be the one that is lost.
        let who = if away.is_empty() { sides } else { away };
        return (who.into_iter().filter_map(|id| Some(format!("{}: {}", team_name(t, id), contact(t, id)?))).collect(), vec![]);
    }
    if low.contains("buzzers") {
        let thing = t.buzzers_in(room).map(|x| x.id);
        let send = |x: &Thing| Choice {
            label: format!("Send {}", x.name),
            command: Command::Desk { change: DeskChange::Replace { thing, room, with: x.id } },
        };
        return (vec![], t.spare_buzzers().into_iter().take(1).map(send).collect());
    }
    (vec![], vec![])
}
