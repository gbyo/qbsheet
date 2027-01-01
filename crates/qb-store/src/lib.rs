//! One tournament, one file.
//!
//! `events` and `entries` are only ever added to. Everything the app shows is rebuilt from them, so there
//! is no second copy that could disagree. A write returns only once it is on the disk, because the caller
//! may be about to tell a room that its result is safe.

use std::fmt;
use std::path::Path;

use qb_engine::history::{Actor, Recorded};
use rusqlite::{params, Connection, ErrorCode, OptionalExtension};

const VERSION: i64 = 1;

#[derive(Debug)]
pub enum StoreError {
    /// Another copy of Director has this file open.
    InUse,
    /// Written by a newer version.
    TooNew,
    NotATournament,
    Database(rusqlite::Error),
    Damaged(String),
}
pub type Result<T> = std::result::Result<T, StoreError>;

impl fmt::Display for StoreError {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        match self {
            StoreError::InUse => write!(f, "This tournament is already open in another window."),
            StoreError::TooNew => write!(f, "This tournament was saved by a newer version of Director. Update to open it."),
            StoreError::NotATournament => write!(f, "This file is not a Director tournament."),
            StoreError::Database(e) => write!(f, "The tournament file could not be read or saved: {e}"),
            StoreError::Damaged(what) => write!(f, "Part of the tournament file is damaged: {what}"),
        }
    }
}
impl std::error::Error for StoreError {}
impl From<rusqlite::Error> for StoreError {
    fn from(e: rusqlite::Error) -> Self {
        match e.sqlite_error_code() {
            Some(ErrorCode::DatabaseBusy | ErrorCode::DatabaseLocked) => StoreError::InUse,
            Some(ErrorCode::NotADatabase) => StoreError::NotATournament,
            _ => StoreError::Database(e),
        }
    }
}

/// One entry of a room's game log, exactly as it arrived.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Entry {
    pub seq: u64,
    pub hash: String,
    pub body: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Log {
    pub id: String,
    pub device: String,
    pub game: u32,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Device {
    pub id: String,
    pub name: String,
    pub room: u32,
    pub key: String,
    pub allowed: bool,
}

pub struct Store {
    db: Connection,
}

impl Store {
    /// Open a tournament, creating it if the file does not exist.
    pub fn open(path: &Path) -> Result<Store> {
        Self::prepare(Connection::open(path)?)
    }
    pub fn in_memory() -> Result<Store> {
        Self::prepare(Connection::open_in_memory()?)
    }

    fn prepare(db: Connection) -> Result<Store> {
        // Another hub never lets go, so there is no point in waiting long for it.
        db.busy_timeout(std::time::Duration::from_millis(300))?;
        // Exclusive locking is what stops a second hub from opening the same tournament.
        db.pragma_update(None, "locking_mode", "EXCLUSIVE")?;
        db.pragma_update_and_check(None, "journal_mode", "WAL", |_| Ok(()))?;
        // FULL, and on a Mac a real flush, so an acknowledged result survives a power cut.
        db.pragma_update(None, "synchronous", "FULL")?;
        db.pragma_update(None, "fullfsync", true)?;
        db.execute_batch("BEGIN IMMEDIATE; COMMIT;")?;
        let version: i64 = db.pragma_query_value(None, "user_version", |r| r.get(0))?;
        let tables: i64 = db.query_row("SELECT count(*) FROM sqlite_schema", [], |r| r.get(0))?;
        match version {
            0 if tables == 0 => db.execute_batch(&format!(
                "BEGIN;
                 CREATE TABLE facts (name TEXT PRIMARY KEY, value BLOB NOT NULL) STRICT;
                 CREATE TABLE events (seq INTEGER PRIMARY KEY, at INTEGER NOT NULL, actor TEXT NOT NULL,
                     command TEXT UNIQUE, body TEXT NOT NULL) STRICT;
                 CREATE TABLE logs (id TEXT PRIMARY KEY, device TEXT NOT NULL, game INTEGER NOT NULL) STRICT;
                 CREATE TABLE entries (log TEXT NOT NULL REFERENCES logs(id), seq INTEGER NOT NULL,
                     hash TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY (log, seq)) STRICT, WITHOUT ROWID;
                 CREATE TABLE devices (id TEXT PRIMARY KEY, name TEXT NOT NULL, room INTEGER NOT NULL,
                     key TEXT NOT NULL, allowed INTEGER NOT NULL) STRICT;
                 PRAGMA user_version = {VERSION};
                 COMMIT;"
            ))?,
            0 => return Err(StoreError::NotATournament),
            VERSION => {}
            v if v > VERSION => return Err(StoreError::TooNew),
            _ => return Err(StoreError::NotATournament),
        }
        // Not in the version, because a program that does not know about receipts can still use the file.
        db.execute_batch("CREATE TABLE IF NOT EXISTS receipts (command TEXT PRIMARY KEY, problem TEXT) STRICT")?;
        Ok(Store { db })
    }

    pub fn history(&self) -> Result<Vec<Recorded>> {
        let mut q = self.db.prepare("SELECT seq, body FROM events ORDER BY seq")?;
        let rows = q.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))?;
        rows.map(|row| {
            let (seq, body) = row?;
            serde_json::from_str(&body).map_err(|e| match serde_json::from_str::<serde_json::Value>(&body) {
                // Whole, but about something this version has never heard of.
                Ok(_) => StoreError::TooNew,
                Err(_) => StoreError::Damaged(format!("change {seq}: {e}")),
            })
        })
        .collect()
    }

    /// `command` is the sender's own id for the request, so asking twice cannot do it twice.
    pub fn add_event(&mut self, record: &Recorded, command: Option<&str>) -> Result<()> {
        insert_event(&self.db, record, command)
    }
    pub fn has_command(&self, command: &str) -> Result<bool> {
        Ok(self.db.query_row("SELECT 1 FROM events WHERE command = ?1", [command], |_| Ok(())).optional()?.is_some())
    }

    /// What was answered to a request that may have written no event, so that asking again gets the same
    /// answer and does nothing.
    pub fn receipt(&self, command: &str) -> Result<Option<Option<String>>> {
        Ok(self.db.query_row("SELECT problem FROM receipts WHERE command = ?1", [command], |r| r.get(0)).optional()?)
    }
    pub fn add_receipt(&mut self, command: &str, problem: Option<&str>) -> Result<()> {
        self.db.execute("INSERT OR IGNORE INTO receipts (command, problem) VALUES (?1, ?2)", params![command, problem])?;
        Ok(())
    }

    pub fn logs(&self) -> Result<Vec<Log>> {
        let mut q = self.db.prepare("SELECT id, device, game FROM logs ORDER BY rowid")?;
        let rows = q.query_map([], |r| Ok(Log { id: r.get(0)?, device: r.get(1)?, game: r.get(2)? }))?;
        Ok(rows.collect::<std::result::Result<_, _>>()?)
    }
    pub fn log(&self, id: &str) -> Result<Option<Log>> {
        Ok(self
            .db
            .query_row("SELECT id, device, game FROM logs WHERE id = ?1", [id], |r| {
                Ok(Log { id: r.get(0)?, device: r.get(1)?, game: r.get(2)? })
            })
            .optional()?)
    }
    pub fn head(&self, log: &str) -> Result<Option<(u64, String)>> {
        let sql = "SELECT seq, hash FROM entries WHERE log = ?1 ORDER BY seq DESC LIMIT 1";
        Ok(self.db.query_row(sql, [log], |r| Ok((r.get::<_, i64>(0)? as u64, r.get(1)?))).optional()?)
    }
    pub fn hash_at(&self, log: &str, seq: u64) -> Result<Option<String>> {
        let sql = "SELECT hash FROM entries WHERE log = ?1 AND seq = ?2";
        Ok(self.db.query_row(sql, params![log, seq as i64], |r| r.get(0)).optional()?)
    }
    pub fn entries(&self, log: &str) -> Result<Vec<Entry>> {
        let mut q = self.db.prepare("SELECT seq, hash, body FROM entries WHERE log = ?1 ORDER BY seq")?;
        let rows = q.query_map([log], |r| {
            Ok(Entry { seq: r.get::<_, i64>(0)? as u64, hash: r.get(1)?, body: r.get(2)? })
        })?;
        Ok(rows.collect::<std::result::Result<_, _>>()?)
    }
    /// Store what a room sent together with whatever it changed. All or nothing: returning `Ok` means it is
    /// on the disk, and there is no moment at which a final is saved but not counted.
    pub fn add_entries(&mut self, log: &Log, entries: &[Entry], changes: &[Recorded]) -> Result<()> {
        let tx = self.db.transaction()?;
        tx.execute("INSERT OR IGNORE INTO logs (id, device, game) VALUES (?1, ?2, ?3)", params![log.id, log.device, log.game])?;
        for e in entries {
            tx.execute(
                "INSERT INTO entries (log, seq, hash, body) VALUES (?1, ?2, ?3, ?4)",
                params![log.id, e.seq as i64, e.hash, e.body],
            )?;
        }
        for record in changes {
            insert_event(&tx, record, None)?;
        }
        tx.commit()?;
        Ok(())
    }

    pub fn devices(&self) -> Result<Vec<Device>> {
        let mut q = self.db.prepare("SELECT id, name, room, key, allowed FROM devices ORDER BY rowid")?;
        let rows = q.query_map([], |r| {
            Ok(Device { id: r.get(0)?, name: r.get(1)?, room: r.get(2)?, key: r.get(3)?, allowed: r.get(4)? })
        })?;
        Ok(rows.collect::<std::result::Result<_, _>>()?)
    }
    pub fn save_device(&mut self, d: &Device) -> Result<()> {
        self.db.execute(
            "INSERT INTO devices (id, name, room, key, allowed) VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT(id) DO UPDATE SET name = ?2, room = ?3, key = ?4, allowed = ?5",
            params![d.id, d.name, d.room, d.key, d.allowed],
        )?;
        Ok(())
    }
    pub fn forget_device(&mut self, id: &str) -> Result<()> {
        self.db.execute("DELETE FROM devices WHERE id = ?1", [id])?;
        Ok(())
    }

    /// Small things that belong to the file, such as Director's identity.
    pub fn fact(&self, name: &str) -> Result<Option<Vec<u8>>> {
        Ok(self.db.query_row("SELECT value FROM facts WHERE name = ?1", [name], |r| r.get(0)).optional()?)
    }
    pub fn set_fact(&mut self, name: &str, value: &[u8]) -> Result<()> {
        self.db.execute(
            "INSERT INTO facts (name, value) VALUES (?1, ?2) ON CONFLICT(name) DO UPDATE SET value = ?2",
            params![name, value],
        )?;
        Ok(())
    }

    /// Write a complete copy. It appears under its final name only once it is whole.
    pub fn back_up(&self, to: &Path) -> Result<()> {
        let part = to.with_extension("part");
        let _ = std::fs::remove_file(&part);
        self.db.execute("VACUUM INTO ?1", [part.to_string_lossy()])?;
        std::fs::rename(&part, to).map_err(|e| StoreError::Damaged(format!("the backup could not be saved: {e}")))
    }
}

fn insert_event(db: &Connection, record: &Recorded, command: Option<&str>) -> Result<()> {
    let actor = if record.actor == Actor::Room { "room" } else { "director" };
    let body = serde_json::to_string(record).map_err(|e| StoreError::Damaged(e.to_string()))?;
    db.execute(
        "INSERT INTO events (seq, at, actor, command, body) VALUES (?1, ?2, ?3, ?4, ?5)",
        params![record.seq as i64, record.at, actor, command, body],
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use qb_engine::{Command, History};

    fn entry(seq: u64) -> Entry {
        Entry { seq, hash: format!("h{seq}"), body: "[]".into() }
    }

    #[test]
    fn a_tournament_survives_being_closed() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("Day.qbst");
        let mut h = History::default();
        {
            let mut s = Store::open(&path).unwrap();
            for (i, text) in ["Greenwood A\nRiverton", "St. Mark's"].iter().enumerate() {
                let r = h.prepare(&Command::AddTeams { text: text.to_string(), division: None, force: false }, Actor::Director, 5).unwrap().unwrap();
                s.add_event(&r, Some(&format!("c{i}"))).unwrap();
                h.commit(r);
            }
            s.add_entries(&Log { id: "L".into(), device: "d".into(), game: 4 }, &[entry(1), entry(2)], &[]).unwrap();
        }
        let s = Store::open(&path).unwrap();
        assert_eq!(History::load(s.history().unwrap()).state(), h.state());
        assert_eq!(s.head("L").unwrap(), Some((2, "h2".into())));
        assert!(s.has_command("c1").unwrap() && !s.has_command("c2").unwrap());
    }

    #[test]
    fn a_batch_with_a_repeat_adds_nothing() {
        let mut s = Store::in_memory().unwrap();
        let log = Log { id: "L".into(), device: "d".into(), game: 4 };
        s.add_entries(&log, &[entry(1)], &[]).unwrap();
        assert!(s.add_entries(&log, &[entry(2), entry(1)], &[]).is_err());
        assert_eq!(s.head("L").unwrap().unwrap().0, 1);
    }

    #[test]
    fn only_one_program_may_open_a_file() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("Day.qbst");
        let _first = Store::open(&path).unwrap();
        assert!(matches!(Store::open(&path), Err(StoreError::InUse)));
    }

    #[test]
    fn refuses_files_that_are_something_else() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("notes.qbst");
        std::fs::write(&path, "this is not a database, it is a text file that got renamed".repeat(20)).unwrap();
        assert!(matches!(Store::open(&path), Err(StoreError::NotATournament)));
    }

    #[test]
    fn a_change_this_version_does_not_know_is_newer_and_not_damage() {
        let s = Store::in_memory().unwrap();
        let add = |seq: i64, body: &str| {
            s.db.execute("INSERT INTO events (seq, at, actor, command, body) VALUES (?1, 0, 'director', NULL, ?2)", params![seq, body]).unwrap()
        };
        add(1, r#"{"seq":1,"at":0,"actor":"director","label":"Wave","events":[{"event":"waved","hands":2}],"undoes":null}"#);
        assert!(matches!(s.history(), Err(StoreError::TooNew)));
        s.db.execute("DELETE FROM events", []).unwrap();
        add(1, r#"{"seq":1,"at":0,"#);
        assert!(matches!(s.history(), Err(StoreError::Damaged(_))));
    }

    #[test]
    fn a_backup_opens_as_the_same_tournament() {
        let dir = tempfile::tempdir().unwrap();
        let mut s = Store::open(&dir.path().join("Day.qbst")).unwrap();
        s.set_fact("identity", b"abc").unwrap();
        let copy = dir.path().join("Copy.qbst");
        s.back_up(&copy).unwrap();
        s.back_up(&copy).unwrap();
        assert_eq!(Store::open(&copy).unwrap().fact("identity").unwrap().unwrap(), b"abc");
    }
}
