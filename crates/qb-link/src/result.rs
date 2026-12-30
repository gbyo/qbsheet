//! One game's log, packed to travel without a connection. Must match packages/link-client/src/result.ts.
//!
//! A `.qbj` file carries this beside its `objects`, under [`SECTION`], where other programs do not look. It
//! must hold no `null` and no key called `id`: some of those programs stumble over them anywhere in a file.

use std::io::{Read, Write};

use base64::{engine::general_purpose::STANDARD, Engine};
use flate2::{read::ZlibDecoder, write::ZlibEncoder, Compression};
use hmac::{Hmac, KeyInit, Mac};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

use crate::join::hex;
use crate::proto::{entry_hash, Head, WireEntry};

pub const SECTION: &str = "_qbsheet";
pub const VERSION: u32 = 1;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Packed {
    pub v: u32,
    /// Director's identity, which is what a tournament is called on the wire.
    pub tournament: String,
    pub game: u32,
    pub log: String,
    pub device: String,
    /// What people call them, for when the ids lead nowhere.
    #[serde(rename = "tournamentName")]
    pub tournament_name: String,
    pub room: String,
    pub round: u32,
    pub teams: [String; 2],
    /// The bodies of the log's entries, in order.
    pub entries: Vec<String>,
    /// Covers the rest of the file this is in.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub file: Option<String>,
    /// Covers everything above. Anyone can work it out, so it shows damage but proves nothing.
    pub check: String,
    /// Made with the key Director gave the device when it joined. Missing if it never did.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sign: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Unreadable {
    /// Made by a newer Scorer.
    Newer,
    /// Something is missing or different from when it was made. Says which game it was, if that can be read.
    Damaged { room: Option<String>, round: Option<u64> },
}

impl Packed {
    /// Read a section and make sure all of it is there.
    pub fn read(section: &Value) -> Result<Packed, Unreadable> {
        if section.get("v").and_then(Value::as_u64).is_some_and(|v| v > VERSION.into()) {
            return Err(Unreadable::Newer);
        }
        let damaged = || Unreadable::Damaged {
            room: section.get("room").and_then(Value::as_str).map(Into::into),
            round: section.get("round").and_then(Value::as_u64),
        };
        let p: Packed = serde_json::from_value(section.clone()).map_err(|_| damaged())?;
        let whole = p.v == VERSION && !p.entries.is_empty() && p.check == p.checksum() && (8..=64).contains(&p.log.len());
        whole.then_some(p).ok_or_else(damaged)
    }

    /// Fill in the check, and the signature if there is a key.
    pub fn sealed(mut self, key: Option<&str>) -> Packed {
        self.check = self.checksum();
        self.sign = key.map(|k| hex(&self.mac(k).finalize().into_bytes()));
        self
    }

    fn mac(&self, key: &str) -> Hmac<Sha256> {
        let mac = Hmac::<Sha256>::new_from_slice(key.as_bytes()).expect("any length will do");
        mac.chain_update(format!("qbsheet result v1\n{}", self.check))
    }

    fn checksum(&self) -> String {
        let covered = json!([
            self.v,
            self.tournament,
            self.game,
            self.log,
            self.device,
            self.tournament_name,
            self.room,
            self.round,
            self.teams,
            self.head().hash,
            self.file.as_deref().unwrap_or(""),
        ]);
        sha(&covered.to_string())
    }

    /// Whether the device with this key made it, and nobody has changed it since.
    pub fn signed_with(&self, key: &str) -> bool {
        self.sign.as_ref().is_some_and(|s| self.mac(key).verify_slice(&unhex(s)).is_ok())
    }

    /// The entries as the device's log has them.
    pub fn wire(&self) -> Vec<WireEntry> {
        self.wire_as(&self.log)
    }
    /// The same entries in a log with another name.
    pub fn wire_as(&self, log: &str) -> Vec<WireEntry> {
        let mut hash = String::new();
        let entries = self.entries.iter().zip(1..);
        entries
            .map(|(body, seq)| {
                hash = entry_hash(&hash, log, seq, body);
                WireEntry { seq, hash: hash.clone(), body: body.clone() }
            })
            .collect()
    }
    pub fn head(&self) -> Head {
        let last = self.wire().pop();
        Head { log: self.log.clone(), seq: self.entries.len() as u64, hash: last.map_or(String::new(), |e| e.hash) }
    }
}

/// Starts a result that was copied as text. A number and a colon follow, then the packed game: JSON, made
/// smaller and written in letters, up to [`CLOSE`]. The line that starts with [`NAMED`] is for people.
pub const OPEN: &str = "[[QBSHEET";
pub const CLOSE: &str = "]]";
pub const NAMED: &str = "QBSheet result: ";
/// Far more than any game, so a small text cannot unpack into something that fills the memory.
const MOST_BYTES: u64 = 8 * 1024 * 1024;

/// Every result in a text, whatever is around them: an email, a shared document or a form's responses. Each
/// comes with the round and room people were shown, if that line is still there.
pub fn in_text(text: &str) -> Vec<(Option<String>, Result<Packed, Unreadable>)> {
    let starts: Vec<usize> = text.match_indices(OPEN).map(|(i, _)| i).collect();
    let mut from = 0;
    let mut found = vec![];
    for (i, start) in starts.iter().enumerate() {
        let before = &text[from..*start];
        let named = before.rfind(NAMED).and_then(|n| before[n + NAMED.len()..].lines().next());
        let until = starts.get(i + 1).copied().unwrap_or(text.len());
        let rest = &text[start + OPEN.len()..until];
        from = *start;
        found.push((named.map(|n| n.trim().chars().take(120).collect()), unpack(rest)));
    }
    found
}

/// The text Scorer copies for a game. Here for the tests, which play devices.
pub fn as_text(p: &Packed) -> String {
    let mut small = ZlibEncoder::new(vec![], Compression::best());
    small.write_all(json!(p).to_string().as_bytes()).expect("memory takes everything");
    let letters = STANDARD.encode(small.finish().expect("memory takes everything"));
    format!("{NAMED}Round {}, {}\n{OPEN}{VERSION}:{letters}{CLOSE}", p.round, p.room)
}

fn unpack(rest: &str) -> Result<Packed, Unreadable> {
    let damaged = || Unreadable::Damaged { room: None, round: None };
    let (version, rest) = rest.split_once(':').ok_or_else(damaged)?;
    if version.trim().parse::<u32>().map_err(|_| damaged())? > VERSION {
        return Err(Unreadable::Newer);
    }
    let (letters, _) = rest.split_once(CLOSE).ok_or_else(damaged)?;
    // Email breaks long lines and puts marks in front of them.
    let letters: String = letters.chars().filter(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '/' | '=')).collect();
    let small = STANDARD.decode(letters).map_err(|_| damaged())?;
    let mut json = vec![];
    ZlibDecoder::new(&small[..]).take(MOST_BYTES).read_to_end(&mut json).map_err(|_| damaged())?;
    Packed::read(&serde_json::from_slice(&json).map_err(|_| damaged())?)
}

/// Whether the rest of a file is as it was when its section was made.
pub fn file_matches(file: &Value, packed: &Packed) -> bool {
    let mut rest = file.clone();
    if let Some(o) = rest.as_object_mut() {
        o.remove(SECTION);
    }
    packed.file.as_ref().is_none_or(|f| *f == sha(&canonical(&rest)))
}

/// JSON with its keys in order and no spaces, so saving a file again does not look like a change.
pub fn canonical(v: &Value) -> String {
    match v {
        Value::Array(a) => format!("[{}]", a.iter().map(canonical).collect::<Vec<_>>().join(",")),
        Value::Object(o) => {
            let mut keys: Vec<&String> = o.keys().collect();
            keys.sort();
            let pairs: Vec<String> = keys.iter().map(|k| format!("{}:{}", json!(k), canonical(&o[*k]))).collect();
            format!("{{{}}}", pairs.join(","))
        }
        other => other.to_string(),
    }
}

pub fn sha(text: &str) -> String {
    hex(&Sha256::digest(text))
}

fn unhex(s: &str) -> Vec<u8> {
    let digits: Vec<u8> = s.chars().map_while(|c| c.to_digit(16)).map(|d| d as u8).collect();
    digits.chunks_exact(2).map(|p| p[0] << 4 | p[1]).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Written by Scorer's own code. See packages/link-client/tests/result.test.ts.
    const FILE: &str = include_str!("../tests/result.qbj");

    fn file() -> Value {
        serde_json::from_str(FILE).unwrap()
    }

    /// The made-up key that Scorer's test signs those files with.
    fn key() -> String {
        std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/tests/result-key.txt")).unwrap().trim().into()
    }

    #[test]
    fn reads_what_scorer_writes() {
        let f = file();
        let p = Packed::read(&f[SECTION]).unwrap();
        let key = key();
        assert_eq!(p.clone().sealed(Some(&key)), p);
        assert!(p.signed_with(&key));
        assert!(!p.signed_with(&key.chars().rev().collect::<String>()));
        assert!(file_matches(&f, &p));
        assert_eq!((p.game, p.round, p.room.as_str()), (12, 3, "Room 1 “Größe”"));
        assert_eq!(p.entries.len(), 3);
        assert_eq!(serde_json::to_value(&p).unwrap(), f[SECTION]);
    }

    #[test]
    fn finds_every_result_in_a_text() {
        // Written by Scorer's own code, like the file.
        let one = include_str!("../tests/result.txt").trim();
        let whole = Packed { file: None, ..Packed::read(&file()[SECTION]).unwrap() }.sealed(Some(&key()));
        let wrapped = one.replace("]]", "\r\n> ]]").replacen("[[QBSHEET1:", "[[QBSHEET1:\r\n> ", 1);
        let cut = &one[..one.len() - 40];
        let newer = one.replace("QBSHEET1", "QBSHEET2");
        let csv = format!("Time,Room,Result\n10:01,\"1, east\",\"Hi\n{one}\nbye\"\n10:02,2,\"{cut}\"\n10:03,3,\"{wrapped}\"\n4,,\"{newer}\"\n");
        let found = in_text(&csv);
        assert_eq!(found.iter().map(|f| f.0.as_deref()).collect::<Vec<_>>(), [Some("Round 3, Room 1 “Größe”"); 4]);
        assert_eq!(found[0].1.as_ref(), Ok(&whole));
        assert!(matches!(found[1].1, Err(Unreadable::Damaged { .. })));
        assert_eq!(found[2].1.as_ref(), Ok(&whole));
        assert_eq!(found[3].1, Err(Unreadable::Newer));
        assert!(in_text("[[QBSHEET").iter().all(|f| f.1.is_err()) && in_text("[[qbsheet1:]]").is_empty());
    }

    #[test]
    fn notices_every_change() {
        let whole = file();
        let section = whole[SECTION].as_object().unwrap();
        for key in section.keys().filter(|k| *k != "sign") {
            let mut s = whole[SECTION].clone();
            s[key] = match &s[key] {
                Value::String(x) => json!(format!("{x}x")),
                Value::Number(n) => json!(n.as_u64().unwrap() + 1),
                Value::Array(a) => json!(a[..a.len() - 1]),
                _ => unreachable!(),
            };
            assert!(Packed::read(&s).is_err(), "{key}");
        }
        let mut unsigned = whole[SECTION].clone();
        unsigned.as_object_mut().unwrap().remove("sign");
        assert!(!Packed::read(&unsigned).unwrap().signed_with(&key()));

        let p = Packed::read(&whole[SECTION]).unwrap();
        let mut edited = whole.clone();
        edited["objects"][0]["points"] = json!(999);
        assert!(!file_matches(&edited, &p));
    }

    #[test]
    fn says_which_game_a_damaged_one_was() {
        let mut s = file()[SECTION].clone();
        s["entries"] = json!(["[]"]);
        let expected = Unreadable::Damaged { room: Some("Room 1 “Größe”".into()), round: Some(3) };
        assert_eq!(Packed::read(&s), Err(expected));
        s["v"] = json!(2);
        assert_eq!(Packed::read(&s), Err(Unreadable::Newer));
    }
}
