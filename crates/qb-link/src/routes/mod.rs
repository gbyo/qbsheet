//! Ways text gets between a browser and Director. A route knows nothing about tournaments.

pub mod mailbox;
pub mod rtc;
pub mod wt;

use tokio::sync::mpsc::{UnboundedReceiver, UnboundedSender};

/// A device on the local network says something at least every five seconds.
const LOCAL_QUIET: i64 = 12_000;

/// One device's connection, whichever route it came by.
#[derive(Clone, Debug)]
pub struct Conn {
    pub id: u64,
    /// Milliseconds without a word before it counts as gone.
    pub quiet: i64,
    out: UnboundedSender<(u64, Option<String>)>,
}
impl Conn {
    /// A connection with no network behind it, for tests.
    pub fn pair(id: u64) -> (Conn, UnboundedReceiver<(u64, Option<String>)>) {
        let (out, sent) = tokio::sync::mpsc::unbounded_channel();
        (Conn { id, quiet: LOCAL_QUIET, out }, sent)
    }
    pub fn send(&self, text: String) {
        let _ = self.out.send((self.id, Some(text)));
    }
    pub fn close(&self) {
        let _ = self.out.send((self.id, None));
    }
}

#[derive(Debug)]
pub enum Incoming {
    Open(Conn),
    /// Somebody typed this room's code. What they say is not to be trusted. See [`crate::asking`].
    Asked(Conn, String),
    Text(u64, String),
    Closed(u64),
    /// The mailbox has these typed codes for us now, except those that another tournament has.
    Codes { codes: Vec<String>, taken: Vec<String> },
    /// The mailbox says a computer with this newer number runs the tournament now.
    Moved { term: u64 },
    /// Another computer, with the same tournament, is asking to take it over.
    Heir(Conn),
}

/// The largest message accepted, after joining its parts. A long game with its box score is about 60 KB.
const MAX_MESSAGE: usize = 2 * 1024 * 1024;
/// Characters per WebRTC message. At most 16 KB once encoded, which every browser accepts.
const PART: usize = 4_000;

/// Split text into parts marked `1` (more follows) or `0` (last).
fn split(text: &str) -> Vec<String> {
    let mut parts = vec![];
    let mut part = String::from("1");
    for (i, c) in text.chars().enumerate() {
        if i > 0 && i % PART == 0 {
            parts.push(std::mem::replace(&mut part, String::from("1")));
        }
        part.push(c);
    }
    part.replace_range(..1, "0");
    parts.push(part);
    parts
}

/// Joins parts again. `Err` means the sender is not speaking this protocol.
#[derive(Default)]
struct Joiner(String);
impl Joiner {
    fn add(&mut self, part: &str) -> Result<Option<String>, ()> {
        let (last, rest) = match part.as_bytes().first() {
            Some(b'0') => (true, &part[1..]),
            Some(b'1') => (false, &part[1..]),
            _ => return Err(()),
        };
        if self.0.len() + rest.len() > MAX_MESSAGE {
            return Err(());
        }
        self.0.push_str(rest);
        Ok(last.then(|| std::mem::take(&mut self.0)))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn long_messages_are_split_and_joined() {
        for text in ["", "short", &"é😀x".repeat(9_000)] {
            let parts = split(text);
            assert!(parts.iter().all(|p| p.len() <= 16_001));
            let mut j = Joiner::default();
            let got: Vec<String> = parts.iter().filter_map(|p| j.add(p).unwrap()).collect();
            assert_eq!(got, [text]);
        }
    }

    #[test]
    fn endless_messages_are_refused() {
        let mut j = Joiner::default();
        let part = format!("1{}", "x".repeat(16_000));
        assert!((0..1_000).any(|_| j.add(&part).is_err()));
    }
}
