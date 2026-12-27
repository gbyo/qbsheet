//! Fitting a set of games into rounds so nobody plays twice at once.

pub type Pair = (usize, usize);

/// Everyone plays everyone once. With an odd count, one seat sits out each round.
pub fn round_robin(seats: usize) -> Vec<Vec<Pair>> {
    if seats < 2 {
        return vec![];
    }
    let n = seats + seats % 2;
    let rounds = (0..n - 1)
        .map(|round| {
            (0..n / 2)
                .filter_map(|i| {
                    let a = if i == 0 { n - 1 } else { (round + i) % (n - 1) };
                    let b = (round + n - 1 - i) % (n - 1);
                    (a < seats && b < seats).then_some((a, b))
                })
                .collect()
        })
        .collect();
    balance(seats, rounds)
}

/// Put whichever team has been listed first less often on the first side.
fn balance(seats: usize, mut rounds: Vec<Vec<Pair>>) -> Vec<Vec<Pair>> {
    let mut lead = vec![0i32; seats];
    for pair in rounds.iter_mut().flatten() {
        if lead[pair.0] > lead[pair.1] {
            *pair = (pair.1, pair.0);
        }
        lead[pair.0] += 1;
        lead[pair.1] -= 1;
    }
    rounds
}

/// Fit any set of pairs into as few rounds as possible.
///
/// This is edge colouring: a round is a colour, and no seat may have two edges of one colour. The least
/// possible is the busiest seat's game count; one more always suffices. Each attempt repairs dead ends by
/// swapping two colours along a path (a Kempe chain) and then tries another order. Deterministic.
pub fn fit(seats: usize, pairs: &[Pair]) -> Vec<Vec<Pair>> {
    let mut degree = vec![0usize; seats];
    for &(a, b) in pairs {
        degree[a] += 1;
        degree[b] += 1;
    }
    let mut rounds = degree.iter().copied().max().unwrap_or(0);
    if rounds == 0 {
        return vec![];
    }
    // A round holds at most seats/2 games, so an odd group can need more than the busiest seat does.
    let active = degree.iter().filter(|d| **d > 0).count();
    rounds = rounds.max(pairs.len().div_ceil((active / 2).max(1)));
    loop {
        for attempt in 0..400u64 {
            if let Some(result) = colour(seats, &shuffled(pairs, attempt), rounds) {
                return balance(seats, result);
            }
        }
        rounds += 1;
    }
}

fn shuffled(pairs: &[Pair], seed: u64) -> Vec<Pair> {
    let mut out = pairs.to_vec();
    let mut x = seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1;
    if seed > 0 {
        for i in (1..out.len()).rev() {
            x ^= x << 13;
            x ^= x >> 7;
            x ^= x << 17;
            out.swap(i, (x % (i as u64 + 1)) as usize);
        }
    }
    out
}

fn colour(seats: usize, pairs: &[Pair], rounds: usize) -> Option<Vec<Vec<Pair>>> {
    // at[seat][round] is the index of the pair that seat plays then.
    let mut at: Vec<Vec<Option<usize>>> = vec![vec![None; rounds]; seats];
    let other = |edge: usize, seat: usize| if pairs[edge].0 == seat { pairs[edge].1 } else { pairs[edge].0 };
    for (edge, &(a, b)) in pairs.iter().enumerate() {
        if let Some(r) = (0..rounds).find(|r| at[a][*r].is_none() && at[b][*r].is_none()) {
            at[a][r] = Some(edge);
            at[b][r] = Some(edge);
            continue;
        }
        let free_a: Vec<_> = (0..rounds).filter(|r| at[a][*r].is_none()).collect();
        let free_b: Vec<_> = (0..rounds).filter(|r| at[b][*r].is_none()).collect();
        let mut placed = false;
        'search: for &ra in &free_a {
            for &rb in &free_b {
                // Walk from b along rounds ra, rb, ra… If it never reaches a, swapping frees ra at b.
                let (mut path, mut seat, mut want) = (vec![], b, ra);
                while let Some(e) = at[seat][want] {
                    path.push((e, want));
                    seat = other(e, seat);
                    want = if want == ra { rb } else { ra };
                }
                if seat == a {
                    continue;
                }
                for &(e, r) in &path {
                    at[pairs[e].0][r] = None;
                    at[pairs[e].1][r] = None;
                }
                for &(e, r) in &path {
                    let to = if r == ra { rb } else { ra };
                    at[pairs[e].0][to] = Some(e);
                    at[pairs[e].1][to] = Some(e);
                }
                at[a][ra] = Some(edge);
                at[b][ra] = Some(edge);
                placed = true;
                break 'search;
            }
        }
        if !placed {
            return None;
        }
    }
    Some(
        (0..rounds)
            .map(|r| {
                let mut games: Vec<usize> = at.iter().filter_map(|seat| seat[r]).collect();
                games.sort_unstable();
                games.dedup();
                games.into_iter().map(|e| pairs[e]).collect()
            })
            .collect(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    fn check(seats: usize, rounds: &[Vec<Pair>], expected: usize) {
        let mut seen = HashSet::new();
        for round in rounds {
            let mut busy = HashSet::new();
            for &(a, b) in round {
                assert!(a < seats && b < seats && a != b);
                assert!(busy.insert(a) && busy.insert(b), "a seat plays twice in one round");
                assert!(seen.insert((a.min(b), a.max(b))), "a pair meets twice");
            }
        }
        assert_eq!(seen.len(), expected);
    }

    #[test]
    fn round_robins_are_complete_for_every_size() {
        for n in 2..=40 {
            let rounds = round_robin(n);
            assert_eq!(rounds.len(), n - 1 + n % 2);
            check(n, &rounds, n * (n - 1) / 2);
        }
    }

    #[test]
    fn sides_are_balanced() {
        for n in 4..=16 {
            let mut first = vec![0i32; n];
            for (a, b) in round_robin(n).into_iter().flatten() {
                first[a] += 1;
                first[b] -= 1;
            }
            assert!(first.iter().all(|d| d.abs() <= 3), "{n}: {first:?}");
        }
    }

    #[test]
    fn crossovers_use_the_fewest_possible_rounds() {
        // `pools` pools each send `t` teams. Teams from one pool have met, so only cross-pool games are left.
        for pools in 2..=6 {
            for t in 1..=4 {
                let n = pools * t;
                let pairs: Vec<Pair> = (0..n)
                    .flat_map(|a| (a + 1..n).map(move |b| (a, b)))
                    .filter(|(a, b)| a % pools != b % pools)
                    .collect();
                let rounds = fit(n, &pairs);
                check(n, &rounds, pairs.len());
                let busiest = (pools - 1) * t;
                assert_eq!(rounds.len(), busiest + n % 2, "{pools} pools, {t} each");
            }
        }
    }
}
