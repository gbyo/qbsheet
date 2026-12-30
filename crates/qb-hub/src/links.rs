//! Which version of each room's link the director has given out, and whether it is still right.

use std::collections::BTreeMap;

use qb_engine::RoomId;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Version {
    pub number: u32,
    digest: String,
    pub at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
struct Linked {
    now: Version,
    given: Option<Version>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Links(BTreeMap<RoomId, Linked>);

impl Links {
    /// The room's link says this now. A change is a new version only if somebody has the old one.
    pub fn see(&mut self, room: RoomId, digest: String, at: i64) {
        let Some(l) = self.0.get_mut(&room) else {
            self.0.insert(room, Linked { now: Version { number: 1, digest, at }, given: None });
            return;
        };
        if l.now.digest == digest {
            return;
        }
        l.now = match &l.given {
            // Back to what the room already has, as after an undo.
            Some(g) if g.digest == digest => g.clone(),
            given => Version { number: given.as_ref().map_or(1, |g| g.number + 1), digest, at },
        };
    }
    /// The director copied the link that says it last changed `at`.
    pub fn give(&mut self, room: RoomId, at: i64) {
        let Some(l) = self.0.get_mut(&room) else { return };
        if l.now.at == at {
            l.given = Some(l.now.clone());
        } else {
            // It changed in the moment before they pressed Copy.
            l.given = Some(Version { number: l.now.number, digest: String::new(), at });
            l.now.number += 1;
        }
    }
    pub fn now(&self, room: RoomId) -> Option<&Version> {
        self.0.get(&room).map(|l| &l.now)
    }
    pub fn given(&self, room: RoomId) -> Option<u32> {
        self.0.get(&room)?.given.as_ref().map(|g| g.number)
    }
    /// Somebody has a link that is no longer right.
    pub fn stale(&self, room: RoomId) -> bool {
        self.0.get(&room).is_some_and(|l| l.given.as_ref().is_some_and(|g| g.number != l.now.number))
    }
    /// The rooms somebody has a link for.
    pub fn out(&self) -> Vec<RoomId> {
        self.0.iter().filter(|(_, l)| l.given.is_some()).map(|(r, _)| *r).collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn versions_count_only_what_was_given_out() {
        let mut l = Links::default();
        let see = |l: &mut Links, d: &str, at| {
            l.see(1, d.into(), at);
            (l.now(1).unwrap().number, l.stale(1))
        };
        assert_eq!(see(&mut l, "a", 1), (1, false));
        assert_eq!(see(&mut l, "b", 2), (1, false), "nobody has the first one");
        l.give(1, 2);
        assert_eq!(see(&mut l, "b", 3), (1, false));
        assert_eq!(l.now(1).unwrap().at, 2);
        assert_eq!(see(&mut l, "c", 4), (2, true));
        assert_eq!(see(&mut l, "d", 5), (2, true));
        assert_eq!(see(&mut l, "b", 6), (1, false), "undone");
        assert_eq!(see(&mut l, "e", 7), (2, true));
        l.give(1, 7);
        assert_eq!(see(&mut l, "b", 8), (3, true), "the room has the newer one now");
        l.give(1, 7);
        assert_eq!(see(&mut l, "b", 9), (4, true), "it changed just before the link was copied");
    }
}
