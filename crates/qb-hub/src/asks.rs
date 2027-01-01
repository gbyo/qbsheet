//! Rooms' typed codes, and the devices that typed one and wait for the director.

use std::collections::{BTreeMap, HashMap};

use qb_engine::view::LiveDevice;
use qb_engine::RoomId;
use qb_link::asking::{new_code, Asking, Me, Next, NotIn, ToAsker};
use qb_link::join::Card;
use qb_link::routes::Conn;
use qb_link::staff::STAFF;
use serde::{Deserialize, Serialize};

/// For one room, for the staff code, and in all. The mailbox has limits too, but Director does not rely on that.
const MAX_ROOM: usize = 3;
const MAX_STAFF: usize = 10;
const MAX: usize = 30;
/// How long a program has to answer, and how long a person has.
const PROGRAM_MS: i64 = 15_000;
const PERSON_MS: i64 = 5 * 60_000;

/// What to type for one room.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RoomCode {
    code: String,
    /// The mailbox has said that it is ours. Before that it may still change, so nobody is shown it.
    held: bool,
}

/// Kept in the tournament file, so printed cards stay right when Director's address or computer changes.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Codes(BTreeMap<RoomId, RoomCode>);
impl Codes {
    pub fn of(&self, room: RoomId) -> Option<String> {
        self.0.get(&room).filter(|c| c.held).map(|c| c.code.clone())
    }
    pub fn room(&self, code: &str) -> Option<RoomId> {
        self.0.iter().find(|(_, c)| c.code == code).map(|(r, _)| *r)
    }
    pub fn forget(&mut self, room: RoomId) {
        self.0.remove(&room);
    }
    /// Make the ones that are missing. A room that was removed keeps its own, in case it comes back.
    pub fn cover(&mut self, rooms: impl Iterator<Item = RoomId>) -> bool {
        let before = self.0.len();
        for r in rooms {
            self.0.entry(r).or_insert_with(|| RoomCode { code: new_code(), held: false });
        }
        self.0.len() != before
    }
    /// Every code to ask the mailbox for.
    pub fn list(&self, rooms: impl Iterator<Item = RoomId>) -> Vec<String> {
        rooms.filter_map(|r| self.0.get(&r)).map(|c| c.code.clone()).collect()
    }
    /// The mailbox answered. Returns whether anything changed, and rooms whose printed code is wrong now.
    pub fn settle(&mut self, codes: &[String], taken: &[String]) -> (bool, Vec<RoomId>) {
        let (mut changed, mut wrong) = (false, vec![]);
        for (room, c) in &mut self.0 {
            if taken.contains(&c.code) {
                if c.held {
                    wrong.push(*room);
                }
                (*c, changed) = (RoomCode { code: new_code(), held: false }, true);
            } else if !c.held && codes.contains(&c.code) {
                (c.held, changed) = (true, true);
            }
        }
        (changed, wrong)
    }
}

struct Ask {
    conn: Conn,
    room: RoomId,
    asking: Asking,
    name: String,
    who: Option<String>,
    until: i64,
}
impl Ask {
    fn say(&self, m: &ToAsker) {
        if let Ok(text) = serde_json::to_string(m) {
            self.conn.send(text);
        }
    }
    fn end(self, why: NotIn) {
        self.say(&ToAsker::No { why });
        self.conn.close();
    }
}

/// A device the director let in, for a room.
pub struct LetIn {
    pub room: RoomId,
    pub name: String,
    pub who: Option<String>,
    pub me: Me,
}

/// The devices asking right now. None of this is saved.
#[derive(Default)]
pub struct Asks(HashMap<u64, Ask>);

const PREFIX: &str = "typed-";

impl Asks {
    pub fn open(&mut self, conn: Conn, code: String, room: Option<RoomId>, now: i64) {
        let Some(room) = room else {
            let gone = Ask { conn, room: 0, asking: Asking::new(code), name: String::new(), who: None, until: 0 };
            return gone.end(NotIn::Gone);
        };
        let ask = Ask { conn, room, asking: Asking::new(code), name: String::new(), who: None, until: now + PROGRAM_MS };
        if self.0.len() >= MAX || self.0.values().filter(|a| a.room == room).count() >= if room == STAFF { MAX_STAFF } else { MAX_ROOM } {
            return ask.end(NotIn::Busy);
        }
        self.0.insert(ask.conn.id, ask);
    }

    /// `None` if this connection is not one of these.
    pub fn hear(&mut self, conn: u64, text: &str, now: i64) -> Option<Option<LetIn>> {
        let a = self.0.get_mut(&conn)?;
        match a.asking.hear(text) {
            Next::Say(m) => {
                a.say(&m);
                if matches!(m, ToAsker::No { .. }) {
                    self.close(conn);
                }
            }
            Next::Ask => {
                let (who, name) = crate::staff::names(a.asking.waiting().map_or("", |(name, _)| name));
                (a.who, a.name) = (who, crate::core::clip(&name, 40));
                a.until = now + PERSON_MS;
            }
            Next::LetIn(me) => return Some(Some(LetIn { room: a.room, name: a.name.clone(), who: a.who.clone(), me })),
            Next::HangUp => self.close(conn),
        }
        Some(None)
    }

    /// Tell a device that it is in, once that has been saved.
    pub fn done(&mut self, conn: u64) {
        if let Some(a) = self.0.get(&conn) {
            a.say(&ToAsker::Done);
        }
        self.close(conn);
    }

    pub fn close(&mut self, conn: u64) {
        if let Some(a) = self.0.remove(&conn) {
            a.conn.close();
        }
    }

    /// The director answered. `None` if `id` is not one of these.
    pub fn decide(&mut self, id: &str, allow: bool, card: impl Fn(RoomId) -> Card, now: i64) -> Option<bool> {
        let conn: u64 = id.strip_prefix(PREFIX)?.parse().ok()?;
        let Some(a) = self.0.get_mut(&conn) else { return Some(false) };
        if !allow {
            if let Some(a) = self.0.remove(&conn) {
                a.end(NotIn::Declined);
            }
            return Some(true);
        }
        let sent = a.asking.allow(&card(a.room));
        if let Some(m) = &sent {
            a.say(m);
            a.until = now + PROGRAM_MS;
        }
        Some(sent.is_some())
    }

    pub fn tick(&mut self, now: i64) {
        let late: Vec<u64> = self.0.iter().filter(|(_, a)| now > a.until).map(|(id, _)| *id).collect();
        for a in late.iter().filter_map(|id| self.0.remove(id)).collect::<Vec<_>>() {
            a.end(NotIn::Late);
        }
    }

    pub fn end_all(&mut self) {
        self.0.drain().for_each(|(_, a)| a.end(NotIn::Gone));
    }

    /// Those with a number to compare, longest wait first.
    pub fn devices(&self) -> Vec<LiveDevice> {
        let mut all: Vec<(&u64, &Ask)> = self.0.iter().collect();
        all.sort_by_key(|(id, _)| **id);
        let device = |(id, a): (&u64, &Ask)| {
            let (_, number) = a.asking.waiting()?;
            Some(LiveDevice {
                id: format!("{PREFIX}{id}"),
                name: a.name.clone(),
                room: a.room,
                connected: true,
                last_heard: None,
                waiting: true,
                number: Some(number.into()),
                who: a.who.clone(),
            })
        };
        all.into_iter().filter_map(device).collect()
    }
}
