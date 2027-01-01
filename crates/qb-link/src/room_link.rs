//! A room's games inside a link, for a room that cannot connect at all.
//!
//! The link is a copy. It holds nothing that lets a device into the tournament, because links get forwarded:
//! results from a device that only ever had one wait for the director.

use std::io::{Read, Write};

use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use flate2::{read::ZlibDecoder, write::ZlibEncoder, Compression};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::join::hex;
use crate::proto::{RoomGameState, RoomState};

pub const VERSION: u32 = 1;
/// Far more than any room's day.
const MOST: u64 = 4 * 1024 * 1024;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct RoomCopy {
    pub v: u32,
    /// Director's identity, which is what a tournament is called on the wire.
    pub tournament: String,
    pub room_id: u32,
    /// Counts up each time what the link says has changed. People compare these, so it is short.
    pub version: u32,
    /// When it last changed, as for [`crate::proto::Left`].
    pub at: i64,
    pub room: RoomState,
}

/// What the device that opens a link should know. It never hears that a round has started, so any game without a
/// score may be played.
pub fn for_link(mut room: RoomState) -> RoomState {
    for g in &mut room.games {
        if matches!(g.state, RoomGameState::Later | RoomGameState::Again) {
            g.state = RoomGameState::Ready;
        }
        g.begun = false;
        // Staff change rooms during the day, and that must not make every link out of date.
        (g.moderator, g.scorekeeper) = (None, None);
    }
    // Nobody can answer a call from a device that only has a link, and a message would be old by then.
    (room.calls, room.call) = (false, None);
    room.messages.clear();
    room
}

/// Names what a room was told. Scores do not change it: a room does not need a new link after every game.
pub fn digest(room: &RoomState) -> String {
    let mut plain = for_link(room.clone());
    for g in &mut plain.games {
        g.points = None;
        if g.state != RoomGameState::Off {
            g.state = RoomGameState::Ready;
        }
    }
    hex(&Sha256::digest(serde_json::to_vec(&plain).unwrap_or_default())[..16])
}

/// Only letters and digits, so that no app takes the end of it for punctuation or a part for formatting.
/// Shortened and then written in base 64, with `Z` as the escape for itself and for the two signs.
pub fn encode(copy: &RoomCopy) -> String {
    let mut z = ZlibEncoder::new(vec![], Compression::best());
    let _ = z.write_all(&serde_json::to_vec(copy).unwrap_or_default());
    let text = URL_SAFE_NO_PAD.encode(z.finish().unwrap_or_default());
    text.replace('Z', "Zz").replace('-', "Za").replace('_', "Zb")
}

pub fn decode(text: &str) -> Option<RoomCopy> {
    let mut plain = String::with_capacity(text.len());
    let mut letters = text.chars();
    while let Some(c) = letters.next() {
        plain.push(match c {
            'Z' => match letters.next()? {
                'z' => 'Z',
                'a' => '-',
                'b' => '_',
                _ => return None,
            },
            c => c,
        });
    }
    let mut json = vec![];
    // Ends with a checksum of its own, so a link that was cut short does not open.
    ZlibDecoder::new(&URL_SAFE_NO_PAD.decode(plain).ok()?[..]).take(MOST).read_to_end(&mut json).ok()?;
    serde_json::from_slice(&json).ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::proto::{RoomGame, RoomRules, RoomTeam};

    /// The first room of a round robin, where every name in the room is different.
    pub fn day(rounds: u32, players: usize) -> RoomState {
        let names = ["Greenwood", "Zoë", "Bartholomew", "O’Neill", "Søren", "Xiomara", "Priyanka", "Kwame", "Małgorzata", "Tadhg"];
        let team = |id: u32| RoomTeam {
            id,
            name: format!("{} Consolidated High School {}", names[id as usize % 10], ['A', 'B', 'C'][id as usize % 3]),
            players: (0..players).map(|p| format!("{} {}{}", names[(id as usize * 7 + p * 3) % 10], names[(id as usize + p) % 9], id * 17 + p as u32)).collect(),
        };
        RoomState {
            tournament: "Greenwood Fall Classic 2026".into(),
            room: "Room 204 (Mrs. Bell)".into(),
            rules: RoomRules {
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
                overtime: 3,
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
            },
            games: (1..=rounds)
                .map(|r| RoomGame {
                    id: r * 12,
                    round: r,
                    division: None,
                    packet: Some(format!("Packet {r}")),
                    tiebreaker: false,
                    teams: [team(r * 2), team(r * 2 + 1)],
                    state: RoomGameState::Later,
                    points: None,
                    begun: false,
                    planned: None,
                    moderator: None,
                    scorekeeper: None,
                    rules: None,
                })
                .collect(),
            send: None,
            calls: false,
            call: None,
            messages: vec![],
        }
    }

    fn copy(room: RoomState) -> RoomCopy {
        RoomCopy { v: VERSION, tournament: "ab12".repeat(16), room_id: 3, version: 2, at: 1_797_000_000_000, room }
    }

    #[test]
    fn a_link_holds_the_day_and_only_letters_and_digits() {
        for rounds in [0, 1, 8, 12] {
            let c = copy(for_link(day(rounds, 5)));
            let text = encode(&c);
            assert!(text.chars().all(|c| c.is_ascii_alphanumeric()));
            assert_eq!(decode(&text), Some(c));
        }
    }

    #[test]
    fn a_long_day_fits_in_a_message() {
        // Discord takes 2,000 letters. The address takes some of them.
        let long = encode(&copy(for_link(day(8, 5)))).len();
        assert!(long < 1_900, "{long}");
    }

    #[test]
    fn any_link_that_was_cut_or_changed_does_not_open() {
        let text = encode(&copy(for_link(day(4, 4))));
        for end in 0..text.len() {
            assert_eq!(decode(&text[..end]), None, "cut at {end}");
        }
        assert_eq!(decode(&format!("{}Zq", &text[..40])), None);
        assert_eq!(decode("hello é"), None);
    }

    #[test]
    fn a_score_does_not_make_a_new_version_and_a_change_does() {
        let was = day(3, 4);
        let mut played = was.clone();
        (played.games[0].state, played.games[0].points, played.games[1].begun) = (RoomGameState::Accepted, Some([200, 100]), true);
        assert_eq!(digest(&was), digest(&played));
        let mut moved = was.clone();
        moved.games.remove(1);
        let mut named = was.clone();
        named.games[0].teams[0].players.push("Late Arrival".into());
        let mut off = was.clone();
        off.games[2].state = RoomGameState::Off;
        for other in [moved, named, off] {
            assert_ne!(digest(&was), digest(&other));
        }
    }

    /// Read by packages/link-client/tests/room-link.test.ts.
    #[test]
    fn the_link_scorer_tests_read_is_current() {
        let c = copy(for_link(day(2, 2)));
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/room-link.txt");
        if std::env::var("UPDATE_FIXTURE").is_ok() {
            std::fs::write(path, encode(&c) + "\n").unwrap();
        }
        assert_eq!(decode(std::fs::read_to_string(path).unwrap().trim()), Some(c));
    }
}
