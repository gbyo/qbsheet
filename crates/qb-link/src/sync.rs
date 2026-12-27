//! What to do with entries a device offers. No network and no storage, so it can be tested hard.

use crate::proto::{entry_hash, WireEntry};

#[derive(Debug, PartialEq, Eq)]
pub enum Verdict {
    /// Store these (possibly none), then acknowledge the head.
    Take(Vec<WireEntry>),
    /// Different content under a number we already hold.
    Fork(u64),
    /// The hashes do not add up, so this was damaged or made up.
    Broken,
}

/// `head` is what Director has; `hash_at` looks up an entry it already holds.
pub fn judge(log: &str, head: Option<(u64, String)>, hash_at: impl Fn(u64) -> Option<String>, offered: &[WireEntry]) -> Verdict {
    let (mut seq, mut hash) = head.unwrap_or_default();
    let mut take = vec![];
    for e in offered {
        if e.seq <= seq && take.is_empty() {
            match hash_at(e.seq) {
                Some(have) if have == e.hash => continue,
                _ => return Verdict::Fork(e.seq),
            }
        }
        if e.seq != seq + 1 {
            // A hole. Take what came before it; the acknowledgement tells the device where to resume.
            break;
        }
        if entry_hash(&hash, log, e.seq, &e.body) != e.hash {
            // The device built this on a different entry than the one we hold.
            return if take.is_empty() && seq > 0 { Verdict::Fork(e.seq) } else { Verdict::Broken };
        }
        (seq, hash) = (e.seq, e.hash.clone());
        take.push(e.clone());
    }
    Verdict::Take(take)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn log(bodies: &[&str]) -> Vec<WireEntry> {
        let mut hash = String::new();
        bodies
            .iter()
            .enumerate()
            .map(|(i, b)| {
                hash = entry_hash(&hash, "L", i as u64 + 1, b);
                WireEntry { seq: i as u64 + 1, hash: hash.clone(), body: b.to_string() }
            })
            .collect()
    }
    fn offer(have: &[WireEntry], send: &[WireEntry]) -> Verdict {
        let head = have.last().map(|e| (e.seq, e.hash.clone()));
        judge("L", head, |s| have.get(s as usize - 1).map(|e| e.hash.clone()), send)
    }

    #[test]
    fn takes_new_entries_and_ignores_repeats() {
        let all = log(&["a", "b", "c", "d"]);
        assert_eq!(offer(&[], &all), Verdict::Take(all.clone()));
        assert_eq!(offer(&all[..2], &all), Verdict::Take(all[2..].to_vec()));
        assert_eq!(offer(&all, &all[1..3]), Verdict::Take(vec![]));
    }

    #[test]
    fn never_skips_a_hole() {
        let all = log(&["a", "b", "c", "d"]);
        assert_eq!(offer(&all[..1], &all[2..]), Verdict::Take(vec![]));
        assert_eq!(offer(&all[..1], &[all[1].clone(), all[3].clone()]), Verdict::Take(vec![all[1].clone()]));
    }

    #[test]
    fn notices_two_different_histories() {
        let (one, two) = (log(&["a", "b", "c"]), log(&["a", "x", "y"]));
        assert_eq!(offer(&one, &two), Verdict::Fork(2));
        assert_eq!(offer(&one[..2], &two[2..]), Verdict::Fork(3), "the next number, built on a different past");
    }

    #[test]
    fn refuses_entries_whose_hash_is_wrong() {
        let mut all = log(&["a", "b"]);
        all[1].body = "changed on the way".into();
        assert_eq!(offer(&[], &all), Verdict::Broken);
    }

    /// Drop, repeat, delay and reorder batches at random. Every entry still arrives once, in order.
    #[test]
    fn a_bad_network_only_makes_it_slower() {
        let mut x = 99u64;
        let mut dice = move |n: u64| {
            x ^= x << 13;
            x ^= x >> 7;
            x ^= x << 17;
            x % n
        };
        for _ in 0..300 {
            let bodies: Vec<String> = (0..60).map(|i| format!("event {i}")).collect();
            let all = log(&bodies.iter().map(String::as_str).collect::<Vec<_>>());
            let (mut have, mut acked, mut air): (Vec<WireEntry>, usize, Vec<Vec<WireEntry>>) = (vec![], 0, vec![]);
            let mut turns = 0;
            while acked < all.len() {
                turns += 1;
                assert!(turns < 10_000, "stuck");
                let end = (acked + 1 + dice(8) as usize).min(all.len());
                if dice(3) > 0 {
                    air.push(all[acked..end].to_vec());
                }
                if air.is_empty() {
                    continue;
                }
                let i = dice(air.len() as u64) as usize;
                let batch = if dice(4) == 0 { air[i].clone() } else { air.remove(i) };
                match offer(&have, &batch) {
                    Verdict::Take(new) => have.extend(new),
                    other => panic!("{other:?}"),
                }
                if dice(3) > 0 {
                    acked = have.len();
                }
            }
            assert_eq!(have, all);
        }
    }
}
