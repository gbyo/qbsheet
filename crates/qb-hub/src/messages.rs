//! What the director tells rooms. A message stays until somebody in each room has read it, for a few hours.

use qb_engine::view::LiveMessage;
use qb_engine::RoomId;
use serde::{Deserialize, Serialize};

/// After this a room that never saw it would only be confused by it.
const FRESH_MS: i64 = 3 * 60 * 60 * 1000;
/// Enough to read from across a table, and to fit above a scoresheet on a phone.
pub const LONGEST: usize = 200;

/// Kept in the tournament file, so closing Director loses none.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Messages(Vec<LiveMessage>);

impl Messages {
    pub fn send(&mut self, text: &str, room: Option<RoomId>, now: i64) {
        self.0.retain(|m| now - m.at < FRESH_MS);
        // The time is also its name.
        let at = self.0.last().map_or(now, |m| now.max(m.at + 1));
        self.0.push(LiveMessage { at, text: text.into(), room, seen: Default::default() });
    }

    /// Whether that message was there to take back.
    pub fn take_back(&mut self, at: i64) -> bool {
        let before = self.0.len();
        self.0.retain(|m| m.at != at);
        self.0.len() < before
    }

    /// Whether this says something new.
    pub fn seen(&mut self, at: i64, room: RoomId) -> bool {
        let to_it = |m: &&mut LiveMessage| m.at == at && m.room.is_none_or(|r| r == room);
        self.0.iter_mut().find(to_it).is_some_and(|m| m.seen.insert(room))
    }

    /// Oldest first.
    pub fn fresh(&self, now: i64) -> Vec<LiveMessage> {
        self.0.iter().filter(|m| now - m.at < FRESH_MS).cloned().collect()
    }
}

/// One line of ordinary text, or why it cannot be sent.
pub fn tidy(text: &str) -> Result<String, String> {
    let text = text.split_whitespace().collect::<Vec<_>>().join(" ");
    match text.chars().count() {
        0 => Err("Type a message first.".into()),
        n if n > LONGEST => Err(format!("Keep the message under {LONGEST} letters. This one is {n}.")),
        _ => Ok(text),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_message_is_read_once_in_each_room_and_goes_stale() {
        let mut m = Messages::default();
        m.send("Lunch is at 12:30.", None, 1000);
        m.send("Come to the library.", Some(2), 1000);
        let at: Vec<i64> = m.fresh(1000).iter().map(|x| x.at).collect();
        assert_eq!(at, [1000, 1001], "two sent at once are still two");
        assert!(m.seen(1000, 1));
        assert!(!m.seen(1000, 1), "pressing it again says nothing new");
        assert!(!m.seen(1001, 1), "that one went to another room");
        assert!(m.take_back(1001) && !m.take_back(1001));
        assert_eq!(m.fresh(1000 + FRESH_MS - 1).len(), 1);
        assert!(m.fresh(1000 + FRESH_MS).is_empty());
    }

    #[test]
    fn a_room_that_is_away_misses_nothing_while_others_are_told_more() {
        let mut m = Messages::default();
        m.send("Room 1, come to the library.", Some(1), 1000);
        for n in 0..100 {
            m.send("Lunch is at 12:30.", Some(2), 2000 + n);
        }
        assert_eq!(m.fresh(3000).first().map(|x| x.room), Some(Some(1)));
    }

    #[test]
    fn a_message_is_one_line() {
        assert_eq!(tidy("  Skip\n tossup\t14. ").unwrap(), "Skip tossup 14.");
        assert!(tidy(" \n").is_err());
        assert!(tidy(&"a".repeat(LONGEST + 1)).is_err());
    }
}
