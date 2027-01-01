//! Brackets where results decide who plays next: elimination, Swiss pairing and a final with an advantage.
//!
//! As in a card system, teams hold numbered seats, and a round's games are between seats. In an elimination
//! bracket the winner of a game takes the lower seat of the two, so the whole bracket can be written down
//! before anyone has played.

use std::collections::HashSet;

use serde::{Deserialize, Serialize};

use crate::model::*;
use crate::schedule::Pair;
use crate::standings;

/// How the teams of one group come to play each other.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
#[serde(rename_all = "kebab-case")]
pub enum Style {
    /// Everyone plays everyone.
    #[default]
    RoundRobin,
    /// One loss and a team is out, except that the teams that lose the semifinals play for third.
    Elimination,
    /// Two losses and a team is out.
    DoubleElimination,
    /// Each round pairs teams with the same record who have not met.
    Swiss,
    /// A final where the first team may need only one win and the second two.
    AdvantageFinal,
    /// These teams have played their last game. They are ranked by everything they played.
    Done,
}

impl Style {
    /// Results decide who plays whom within the group.
    pub fn decides(self) -> bool {
        !matches!(self, Style::RoundRobin | Style::Done)
    }
    /// Places come from the bracket and not from records.
    pub fn is_bracket(self) -> bool {
        matches!(self, Style::Elimination | Style::DoubleElimination | Style::AdvantageFinal)
    }
}

fn size(teams: usize) -> usize {
    teams.next_power_of_two()
}

/// First seed plays last, second plays second to last, and the best meet as late as they can. Where there are
/// not enough teams, the top seeds sit out the first round.
pub fn elimination(teams: usize) -> Vec<Vec<Pair>> {
    let mut out: Vec<Vec<Pair>> = vec![];
    let mut m = size(teams);
    while m > 1 {
        out.push((0..m / 2).map(|i| (i, m - 1 - i)).filter(|(_, b)| *b < teams).collect());
        m /= 2;
    }
    if teams >= 4 {
        // The losers of the semifinals hold seats 2 and 3.
        out.last_mut().into_iter().for_each(|r| r.push((2, 3)));
    }
    out
}

/// The last round is a second final, needed only if the team with no losses loses the first.
pub fn double_elimination(teams: usize) -> Vec<Vec<Pair>> {
    let n = size(teams);
    // Where the team that belongs in each place of the full bracket is sitting, if there is one.
    let mut at: Vec<Option<usize>> = (0..n).map(|i| (i < teams).then_some(i)).collect();
    let mut out: Vec<Vec<Pair>> = vec![];
    let mut play = |round: usize, pairs: Vec<Pair>| -> usize {
        let mut any = false;
        for (lo, hi) in pairs {
            match (at[lo], at[hi]) {
                (Some(a), Some(b)) => {
                    out.resize(out.len().max(round), vec![]);
                    out[round - 1].push((a.min(b), a.max(b)));
                    (at[lo], at[hi]) = (Some(a.min(b)), Some(a.max(b)));
                    any = true;
                }
                (None, Some(b)) => (at[lo], at[hi]) = (Some(b), None),
                _ => {}
            }
        }
        if any { round } else { round - 1 }
    };
    let cross = |lo: usize, hi: usize| -> Vec<Pair> { (0..hi - lo).map(|i| (lo + i, hi + (hi - lo) - 1 - i)).collect() };
    let fold = |lo: usize, hi: usize| -> Vec<Pair> { (0..(hi - lo) / 2).map(|i| (lo + i, hi - 1 - i)).collect() };
    let mut upper = play(1, fold(0, n));
    let mut lower = upper;
    let mut m = n / 2;
    // Teams with one loss are in places m to 2m. The ones who lose next drop into m/2 to m.
    if m > 1 {
        lower = play(upper + 1, fold(m, 2 * m));
    }
    while m > 1 {
        upper = play(upper + 1, fold(0, m));
        m /= 2;
        lower = play(upper.max(lower) + 1, cross(m, 2 * m));
        if m > 1 {
            lower = play(lower + 1, fold(m, 2 * m));
        }
    }
    let last = play(upper.max(lower) + 1, vec![(0, 1)]);
    play(last + 1, vec![(0, 1)]);
    out
}

/// Which two seats play is fixed. Who sits in them is worked out each round.
pub fn swiss(teams: usize, rounds: u32) -> Vec<Vec<Pair>> {
    (0..rounds).map(|_| (0..teams / 2).map(|i| (2 * i, 2 * i + 1)).collect()).collect()
}

/// The fewest and most games a team in this group can play.
pub fn games_each(style: Style, teams: usize, rounds: u32) -> (u32, u32) {
    let k = size(teams).trailing_zeros();
    match style {
        Style::Elimination => (1, k),
        Style::DoubleElimination => (2, 2 * k + 1),
        Style::Swiss => (rounds - (teams % 2) as u32, rounds),
        _ => (0, rounds),
    }
}

/// Who holds each seat in each round, and once more after the last, with the games that are not needed.
pub fn seats(t: &Tournament, stage: &Stage, g: usize) -> (Vec<Vec<Option<TeamId>>>, Vec<GameId>) {
    let group = &stage.groups[g];
    let Some(teams) = &group.teams else { return (vec![], vec![]) };
    if group.style == Style::Swiss {
        return (swiss_seats(t, stage, g, teams), vec![]);
    }
    let (first, last) = stage.rounds;
    let mut hands: Vec<Vec<Option<TeamId>>> = vec![teams.iter().map(|x| Some(group.holder(*x, first))).collect()];
    let mut spare = vec![];
    let games = |round: u32| t.games.iter().filter(move |x| x.stage == stage.id && x.group == g && x.round == round && !x.tiebreaker);
    let lead = if group.style == Style::AdvantageFinal { lead(t, group, teams) } else { 0 };
    let mut top_lost = None;
    for round in first..=last {
        let now = hands[hands.len() - 1].clone();
        let mut then = now.clone();
        for game in games(round) {
            let [a, b] = game.seats;
            let (lo, hi) = (a.min(b), a.max(b));
            let needed = match (group.style, game.if_needed) {
                (Style::AdvantageFinal, false) => lead < 2,
                (Style::AdvantageFinal, true) => lead == 1 && top_lost != Some(false),
                (_, true) => top_lost != Some(false),
                _ => true,
            };
            let result = t.results.get(&game.id);
            if !needed && result.is_none() {
                spare.push(game.id);
                continue;
            }
            let decided = match (now[a], now[b]) {
                (Some(x), Some(y)) => winner(t, game, [x, y]).map(|w| if w == 0 { (x, y) } else { (y, x) }),
                _ => None,
            };
            (then[lo], then[hi]) = decided.map_or((None, None), |(won, lost)| (Some(won), Some(lost)));
            if (lo, hi) == (0, 1) {
                top_lost = decided.map(|(won, _)| now[0] != Some(won));
            }
        }
        // A game that has begun keeps the teams it began with.
        if let Some(old) = group.hands.get(hands.len()) {
            for game in games(round + 1) {
                let begun = t.started.contains(&game.round) || t.results.contains_key(&game.id) || t.begun.contains_key(&game.id);
                let [a, b] = game.seats;
                if let (true, Some(x), Some(y)) = (begun, old.get(a).copied().flatten(), old.get(b).copied().flatten()) {
                    (then[a], then[b]) = (Some(x), Some(y));
                }
            }
        }
        hands.push(then.into_iter().map(|x| x.map(|id| group.holder(id, round + 1))).collect());
    }
    (hands, spare)
}

/// Which side won, or goes on because the other left.
fn winner(t: &Tournament, game: &Game, sides: [TeamId; 2]) -> Option<usize> {
    let left = |id: TeamId| t.team(id).is_none_or(|x| x.dropped);
    match t.results.get(&game.id) {
        // A tie the director let stand, or two teams that both forfeited, sends on the better seat.
        Some(r) => Some(r.winner().unwrap_or(if game.seats[0] < game.seats[1] { 0 } else { 1 })),
        None if left(sides[0]) => Some(1),
        None if left(sides[1]) => Some(0),
        None => None,
    }
}

/// How many games ahead the first team is, when both come from the same bracket.
fn lead(t: &Tournament, group: &Group, teams: &[TeamId]) -> i64 {
    let place = |s: &Slot| match s {
        Slot::Place { stage, group, .. } => Some((*stage, *group)),
        _ => None,
    };
    let (Some(a), Some(b)) = (group.slots.first().and_then(place), group.slots.get(1).and_then(place)) else { return 0 };
    if a != b {
        return 0;
    }
    let rows = standings::table(t, a.0, a.1).unwrap_or_default();
    let ahead = |id: TeamId| rows.iter().find(|r| r.team == id).map_or(0, |r| r.wins as i64 - r.losses as i64);
    ((ahead(teams[0]) - ahead(teams[1])) / 2).max(0)
}

fn swiss_seats(t: &Tournament, stage: &Stage, g: usize, teams: &[TeamId]) -> Vec<Vec<Option<TeamId>>> {
    let n = teams.len();
    let half = n / 2;
    let group = &stage.groups[g];
    // Everything here is counted for the team a seat was dealt to, whoever plays for it now.
    let dealt = |id: TeamId, round: u32| teams.iter().copied().find(|x| group.holder(*x, round) == id).unwrap_or(id);
    let took_over = |hand: Vec<Option<TeamId>>, round: u32| -> Vec<Option<TeamId>> {
        hand.into_iter().map(|x| x.map(|id| group.holder(id, round))).collect()
    };
    // To begin with, the best of the top half plays the best of the bottom half.
    let mut first: Vec<Option<TeamId>> = (0..half).flat_map(|i| [Some(teams[i]), Some(teams[half + i])]).collect();
    first.extend((n % 2 == 1).then(|| Some(teams[n - 1])));
    let mut hands = vec![took_over(first, stage.rounds.0)];
    let mut met: HashSet<(TeamId, TeamId)> = HashSet::new();
    let mut byes: HashSet<TeamId> = HashSet::new();
    let mut score: Vec<(TeamId, i32, i32)> = teams.iter().map(|x| (*x, 0, 0)).collect();
    for round in stage.rounds.0..stage.rounds.1 {
        let now = hands[hands.len() - 1].clone();
        let games: Vec<&Game> = t.games.iter().filter(|x| x.stage == stage.id && x.group == g && x.round == round && !x.tiebreaker).collect();
        let mut done = !games.is_empty();
        for game in games {
            let [Some(a), Some(b)] = game.seats.map(|s| now[s]) else {
                done = false;
                continue;
            };
            let [a, b] = [a, b].map(|id| dealt(id, round));
            met.extend([(a, b), (b, a)]);
            match t.results.get(&game.id) {
                Some(r) => {
                    for (me, id) in [a, b].into_iter().enumerate() {
                        let Some(row) = score.iter_mut().find(|x| x.0 == id) else { continue };
                        row.1 += (r.mark(me).wins() * 2.0) as i32;
                        row.2 += r.points[me];
                    }
                }
                None => done &= t.is_off(game),
            }
        }
        if n % 2 == 1 {
            byes.extend(now[n - 1].map(|id| dealt(id, round)));
        }
        let old = stage.groups[g].hands.get(hands.len()).filter(|h| h.len() == n && t.round_begun(round + 1) && h.iter().all(Option::is_some));
        hands.push(match old {
            Some(kept) => took_over(kept.clone(), round + 1),
            None if done => {
                let left = |id: &TeamId| t.team(group.holder(*id, round + 1)).is_none_or(|x| x.dropped);
                took_over(pair_up(left, &score, &met, &byes), round + 1)
            }
            None => vec![None; n],
        });
    }
    hands
}

/// Best record first, each against the closest record they have not met. Teams that left go last.
fn pair_up(
    left: impl Fn(&TeamId) -> bool,
    score: &[(TeamId, i32, i32)],
    met: &HashSet<(TeamId, TeamId)>,
    byes: &HashSet<TeamId>,
) -> Vec<Option<TeamId>> {
    let mut order: Vec<(TeamId, i32, i32)> = score.to_vec();
    order.sort_by_key(|(id, wins, points)| (left(id), -wins, -points));
    let mut order: Vec<TeamId> = order.into_iter().map(|x| x.0).collect();
    let mut bye = None;
    if order.len() % 2 == 1 {
        let at = order.iter().position(&left).or_else(|| order.iter().rposition(|x| !byes.contains(x))).unwrap_or(order.len() - 1);
        bye = Some(order.remove(at));
    }
    let mut out = vec![];
    let mut tries = 0;
    if !matched(&order, met, &mut out, &mut tries) {
        // Everyone left has met, so some have to meet again.
        out = order;
    }
    out.into_iter().chain(bye).map(Some).collect()
}

fn matched(left: &[TeamId], met: &HashSet<(TeamId, TeamId)>, out: &mut Vec<TeamId>, tries: &mut u32) -> bool {
    let Some((first, rest)) = left.split_first() else { return true };
    for (i, other) in rest.iter().enumerate().filter(|(_, x)| !met.contains(&(*first, **x))) {
        *tries += 1;
        if *tries > 20_000 {
            return false;
        }
        out.extend([*first, *other]);
        let others: Vec<TeamId> = rest.iter().enumerate().filter(|(k, _)| *k != i).map(|(_, x)| *x).collect();
        if matched(&others, met, out, tries) {
            return true;
        }
        out.truncate(out.len() - 2);
    }
    false
}

/// Where each team in a bracket is or was, best first: `(team, how to rank it)`. Teams with an equal number
/// share a place, and those still in it come first with 0.
pub fn standing(t: &Tournament, stage: &Stage, g: usize) -> Vec<(TeamId, usize)> {
    let group = &stage.groups[g];
    let games: Vec<&Game> = t.games.iter().filter(|x| x.stage == stage.id && x.group == g && !x.tiebreaker).collect();
    let settled = |x: &&Game| t.is_settled(x);
    let mut rows: Vec<(TeamId, bool, u32, bool, usize)> = vec![];
    for (seed, id) in group.members().iter().flatten().enumerate() {
        let (at, seat) = group
            .hands
            .iter()
            .enumerate()
            .rev()
            .find_map(|(i, h)| Some((i as u32, h.iter().position(|x| x == &Some(*id))?)))
            .unwrap_or((0, seed));
        let replaced = group.stand_ins.iter().any(|x| x.old == *id);
        let alive = !replaced && games.iter().any(|x| x.round >= stage.rounds.0 + at && x.seats.contains(&seat) && !settled(x));
        let last = games.iter().filter(|x| t.results.contains_key(&x.id) && t.sides(x).is_some_and(|s| s.contains(id))).max_by_key(|x| x.round);
        let won = last.is_some_and(|x| {
            t.results.get(&x.id).and_then(GameResult::winner).is_some_and(|w| t.sides(x).is_some_and(|s| s[w] == *id))
        });
        rows.push((*id, alive, last.map_or(0, |x| x.round), won, seat));
    }
    let double = group.style == Style::DoubleElimination;
    rows.sort_by_key(|(_, alive, round, won, seat)| {
        let round = if double { u32::MAX - round } else { 0 };
        if *alive { (false, 0, false, *seat) } else { (true, round, double && !won, *seat) }
    });
    let mut out: Vec<(TeamId, usize)> = vec![];
    for (i, row) in rows.iter().enumerate() {
        let same = i > 0 && {
            let before = &rows[i - 1];
            if row.1 { before.1 } else { !before.1 && !before.3 && !row.3 && before.2 == row.2 }
        };
        out.push((row.0, if same { out[i - 1].1 } else { i }));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Play a bracket where the better seed always wins, or always loses, and count what everyone did.
    fn losses(rounds: &[Vec<Pair>], teams: usize, better: bool, last_needed: bool) -> Vec<u32> {
        let mut hold: Vec<usize> = (0..teams).collect();
        let mut lost = vec![0; teams];
        for (i, round) in rounds.iter().enumerate() {
            if i + 1 == rounds.len() && !last_needed {
                break;
            }
            let mut busy = HashSet::new();
            for (a, b) in round {
                assert!(busy.insert(*a) && busy.insert(*b), "a seat plays twice in round {i}");
                let (x, y) = (hold[*a], hold[*b]);
                let (won, out) = if (x < y) == better { (x, y) } else { (y, x) };
                lost[out] += 1;
                (hold[*a.min(b)], hold[*a.max(b)]) = (won, out);
            }
        }
        lost
    }

    #[test]
    fn a_team_is_out_after_one_loss() {
        for n in 2..=40 {
            let rounds = elimination(n);
            let lost = losses(&rounds, n, true, true);
            assert_eq!(lost[0], 0);
            // The loser of the game for third is the only one with two.
            assert_eq!(lost.iter().filter(|l| **l > 1).count(), usize::from(n >= 4), "{n}");
            assert!(lost[1..].iter().filter(|l| **l == 0).count() == 0, "{n}: {lost:?}");
        }
    }

    #[test]
    fn a_team_is_out_after_two_losses() {
        for n in 3..=40 {
            let rounds = double_elimination(n);
            for better in [true, false] {
                let lost = losses(&rounds, n, better, false);
                let games: usize = rounds[..rounds.len() - 1].iter().map(Vec::len).sum();
                assert_eq!(games, 2 * n - 2, "{n}: {rounds:?}");
                assert_eq!(lost.iter().filter(|l| **l == 2).count(), n - 1, "{n}: {lost:?}");
                assert_eq!(lost.iter().filter(|l| **l == 0).count(), 1, "{n}: {lost:?}");
            }
            assert_eq!(rounds.last(), Some(&vec![(0, 1)]));
        }
    }
}
