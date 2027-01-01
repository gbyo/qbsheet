//! Formats made of several stages, written down as text.
//!
//! `7+7 > 6c / 4 / 4` is two pools of seven, then a bracket of six that keeps its earlier results and two
//! brackets of four that start again. `+` puts groups side by side, `/` starts the next set of places, `>`
//! starts the next stage, `x2` plays a round robin twice, `c` carries results over, `F` is a final, and
//! `32k5` is 32 teams playing five rounds of a card system. `8e` is an elimination bracket, `8d` double
//! elimination, `8s5` five rounds of Swiss pairing, and `4o` four teams with no more games. `F2` is a final where first place has an advantage.

use std::collections::{BTreeSet, HashSet};

use serde::{Deserialize, Serialize};

use crate::model::*;
use crate::plan::{deal, place, Built, Shape};
use crate::schedule::{fit, round_robin, Pair};
use crate::swaps::{self, Style};

/// Groups that play side by side for the same places.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct Tier {
    pub groups: Vec<u32>,
    /// How many times everyone in a group plays everyone else in it. For Swiss pairing, how many rounds.
    pub legs: u32,
    /// Teams that have already met keep that result and do not play again.
    pub carry: bool,
    #[serde(default)]
    pub style: Style,
}

impl Tier {
    fn new(groups: Vec<u32>) -> Self {
        Tier { groups, legs: 1, carry: false, style: Style::RoundRobin }
    }

    /// Who plays in each round of one group.
    fn rounds(&self, teams: usize) -> Vec<Vec<Pair>> {
        match self.style {
            Style::Elimination => swaps::elimination(teams),
            Style::DoubleElimination => swaps::double_elimination(teams),
            Style::Swiss => swaps::swiss(teams, self.legs),
            Style::Done => vec![],
            _ => repeated(teams, self.legs),
        }
    }

    fn size(&self) -> usize {
        self.groups.iter().sum::<u32>() as usize
    }
}

/// Well-known formats that the simpler shapes cannot express, by field size.
const KNOWN: &str = "
4x4
6x2 > 3 / 3
5x2 > 3 / 2x2
6x2 > 4 / 2x2
7 > 4 / 3
7 > 4x2 / 3x2
8 > 4 / 4
8 > 4x2 / 4x2
9 > 3 / 3 / 3
9 > 4 / 3 / 2x2
9 > 5 / 4
10 > 4 / 3 / 3
10 > 4 / 4 / 2x2
5+6 > 6c / 5c
6+6 > 8c / 4
6+6 > 6 / 6
12 > 4 / 4 / 4
7+7 > 6c / 4 / 4
7+7 > 8c / 6c
7+7 > 6 / 8c
7+8 > 4c / 4c / 4c / 3c
7+8 > 6c / 6c / 3c
7+8 > 8c / 7c
8+8 > 6c / 6c / 4c
8+8 > 8c / 8c
5+6+6 > 6 / 6 / 5
5+6+6 > 9c / 8
6+6+6 > 6 / 6 / 6
6+6+6 > 9c / 9c
9+9 > 10c / 8c
9+10 > 6c / 6c / 4c / 3c
9+10 > 8c / 6c / 5c
9+10 > 10c / 9c
5+5+5+5 > 4+4 / 4 / 4 / 4 > F
5+5+5+5 > 8c / 8c / 4x2
10+10 > 6c / 6c / 4c / 4c
10+10 > 8c / 6c / 6c
10+10 > 10c / 10c
7+7+7 > 6c / 6c / 6c / 3
7+7+7 > 6c / 5 / 5 / 5
7+7+7 > 9c / 6c / 6c
7+7+7 > 9c / 6 / 6
5+5+6+6 > 8c / 8c / 6
7+7+8 > 6c / 6c / 6c / 4
11+11 > 4c / 4c / 4c / 4c / 4c / 2
7+7+8 > 9c / 6 / 7c
7+7+8 > 9c / 7 / 6
5+6+6+6 > 4+4 / 4 / 4 / 4 / 3 > F
5+6+6+6 > 4c+4c / 4c+4c / 3c+4c > 4c / 4c / 4c / 4c / 4c / 3c
5+6+6+6 > 6c+6c / 5c+6c > 4c / 4c / 4c / 4c / 4c / 3c
5+6+6+6 > 8c / 8c / 7c
7+8+8 > 6c / 6c / 6c / 5c
5+6+6+6 > 6c+6c / 5c+6c > 6c / 6c / 6c / 5c
6+6+6+6 > 4+4 / 4 / 4 / 4 / 4 > F
6+6+6+6 > 4c+4c / 4c+4c / 4c+4c > 4c / 4c / 4c / 4c / 4c / 4c
6+6+6+6 > 6c+6c / 6c+6c > 4c / 4c / 4c / 4c / 4c / 4c
6+6+6+6 > 8c / 8c / 8c
8+8+8 > 6c / 6c / 6c / 6c
6+6+6+6 > 6c+6c / 6c+6c > 6c / 6c / 6c / 6c
8+8+8 > 9c / 9c / 6
5+5+5+5+5 > 5 / 5 / 5 / 5 / 5
5+5+5+5+5 > 5+5 / 5 / 5 / 5 > F
5+5+5+5+6 > 5+5 / 6 / 5 / 5 > F
5+5+5+5+6 > 5+5 / 5 / 5 / 6 > F
9+9+9 > 6c / 6c / 6c / 6c / 3
9+9+9 > 9c / 9c / 9c
5+5+5+6+6 > 10c / 10c / 7
7+7+7+7 > 4+4 / 4 / 4 / 4 / 4 / 4 > F
5+5+6+6+6 > 10c / 10c / 8
5+6+6+6+6 > 10c / 10c / 9c
6+6+6+6+6 > 10c / 10c / 10c
7+7+8+8 > 8c / 8c / 8c / 6
3+4+4+4+4+4+4+4 > 4c+4c+4c+4c / 3c+4c+4c+4c > 4c+4c / 4c+4c / 4c+4c / 3c+4c > 4c / 4c / 4c / 4c / 4c / 4c / 4c / 3c
7+8+8+8 > 4c+4c / 4c+4c / 4c+4c / 3c+4c > 4c / 4c / 4c / 4c / 4c / 4c / 4c / 3c
7+8+8+8 > 8c / 8c / 8c / 7c
32k5 > 4+4 / 4 / 4 / 4 / 4 / 4 / 4 > F
4+4+4+4+4+4+4+4 > 4c+4c+4c+4c / 4c+4c+4c+4c > 4c+4c / 4c+4c / 4c+4c / 4c+4c > 4c / 4c / 4c / 4c / 4c / 4c / 4c / 4c
8+8+8+8 > 4+4 / 4c / 4c / 4c / 4c / 4c / 4c > F
8+8+8+8 > 4c+4c / 4c+4c / 4c+4c / 4c+4c > 4c / 4c / 4c / 4c / 4c / 4c / 4c / 4c
8+8+8+8 > 8c / 8c / 8c / 8c
5+5+6+6+6+6 > 6c+6c / 6c+6c / 5c+5c > 4c / 4c / 4c / 4c / 4c / 4c / 4c / 4c / 2x2
5+5+6+6+6+6 > 6c+6c / 6c+6c / 5c+5c > 6c / 6c / 6c / 6c / 6c / 4c
7+7+7+7+7 > 4+4 / 4 / 4 / 4 / 4 / 4 / 4 / 3 > F
5+6+6+6+6+6 > 6c+6c / 6c+6c / 5c+6c > 4c / 4c / 4c / 4c / 4c / 4c / 4c / 4c / 3c
5+6+6+6+6+6 > 6c+6c / 6c+6c / 5c+6c > 6c / 6c / 6c / 6c / 6c / 5c
5+6+6+6+6+6 > 6c+6c+6c / 5c+6c+6c > 6c / 6c / 6c / 6c / 6c / 5c
6+6+6+6+6+6 > 6 / 6 / 6 / 6 / 6 / 6
6+6+6+6+6+6 > 6c+6c / 6c+6c / 6c+6c > 4c / 4c / 4c / 4c / 4c / 4c / 4c / 4c / 4c
6+6+6+6+6+6 > 6c+6c / 6c+6c / 6c+6c > 6c / 6c / 6c / 6c / 6c / 6c
6+6+6+6+6+6 > 6c+6c+6c / 6c+6c+6c > 6c / 6c / 6c / 6c / 6c / 6c
";

/// The most groups a stage can have, so that every pool has a letter.
const MAX_GROUPS: usize = 26;

/// Every staged format worth offering a field of this size.
pub fn known(teams: usize) -> Vec<Shape> {
    let mut out: Vec<Shape> = KNOWN
        .lines()
        .filter(|l| !l.is_empty())
        .filter_map(read)
        .filter(|s| matches!(s, Shape::Stages { first, .. } if first.size() == teams))
        .collect();
    // From 27 teams up: pools of 5 and 6, the best twelve in two parallel brackets, and a final.
    let pools = teams.div_ceil(6);
    if teams >= 27 && pools <= MAX_GROUPS {
        let lower = even(teams - 12, 6);
        let mut tiers = vec![Tier::new(vec![6, 6])];
        tiers.extend(lower.into_iter().map(|n| Tier::new(vec![n])));
        let mut groups = even(teams, 6);
        groups.reverse();
        out.push(Shape::Stages { first: Tier::new(groups), cards: 0, then: vec![tiers], last_game: true, advantage: false });
    }
    // A card system halves the field by record each round, so it needs a field that halves evenly.
    let halvings = teams.trailing_zeros();
    if teams >= 16 && halvings >= 3 && teams != 32 {
        let mut tiers = vec![Tier::new(vec![4, 4])];
        tiers.extend((2..teams / 4).map(|_| Tier::new(vec![4])));
        if tiers.len() <= MAX_GROUPS {
            let first = Tier::new(vec![teams as u32]);
            out.push(Shape::Stages { first, cards: halvings, then: vec![tiers], last_game: true, advantage: false });
        }
    }
    out
}

/// Formats where a team that wins plays on: elimination, Swiss rounds, and pools with elimination playoffs.
pub fn brackets(teams: usize, rounds: u32) -> Vec<Shape> {
    let whole = |style, legs| Tier { groups: vec![teams as u32], legs, carry: false, style };
    let alone = |first| Shape::Stages { first, cards: 0, then: vec![], last_game: false, advantage: false };
    let mut out = vec![];
    if teams < 4 {
        return out;
    }
    out.push(alone(whole(Style::Elimination, 1)));
    out.push(alone(whole(Style::DoubleElimination, 1)));
    let few = (teams as f64).log2().ceil() as u32;
    let swiss = rounds.clamp(few, (few + 2).min(teams as u32 - 1)).min(12);
    if teams >= 8 {
        out.push(alone(whole(Style::Swiss, swiss)));
    }
    for (pools, on) in [(2, 4), (2, 8), (3, 8), (4, 8), (4, 16), (6, 16), (8, 16)] {
        let each = teams / pools;
        if !(4..=8).contains(&each) || each * pools < on {
            continue;
        }
        let groups: Vec<u32> = (0..pools).map(|i| ((teams + pools - 1 - i) / pools) as u32).rev().collect();
        let mut tiers = vec![Tier { style: Style::Elimination, ..Tier::new(vec![on as u32]) }];
        let rest = teams - on;
        let mut offer = |tiers| out.push(Shape::Stages { first: Tier::new(groups.clone()), cards: 0, then: vec![tiers], last_game: false, advantage: false });
        if rest > 0 {
            let done = Tier { style: Style::Done, ..Tier::new(vec![rest as u32]) };
            offer(vec![tiers[0].clone(), done]);
            tiers.extend(even(rest, 6).into_iter().map(|n| Tier::new(vec![n])));
        }
        if rest != 1 {
            offer(tiers);
        }
    }
    out
}

/// Split into groups of `most`, making some of them one smaller to come out even. Largest first.
fn even(teams: usize, most: usize) -> Vec<u32> {
    let groups = teams.div_ceil(most).max(1);
    (0..groups).map(|i| ((teams + groups - 1 - i) / groups) as u32).collect()
}

/// Read the notation at the top of this file.
pub fn read(text: &str) -> Option<Shape> {
    let mut parts: Vec<&str> = text.split('>').map(str::trim).collect();
    let advantage = parts.last() == Some(&"F2");
    let last_game = advantage || parts.last() == Some(&"F");
    if last_game {
        parts.pop();
    }
    let group = |word: &str| -> Option<(u32, u32, char)> {
        let (word, legs) = word.split_once('x').map_or(Some((word, 1)), |(w, l)| Some((w, l.parse().ok()?)))?;
        if let Some((teams, rounds)) = word.split_once('s') {
            return Some((teams.parse().ok()?, rounds.parse().ok()?, 's'));
        }
        let kind = word.chars().last().filter(char::is_ascii_alphabetic).unwrap_or(' ');
        Some((word.trim_end_matches(['c', 'e', 'd', 'o']).parse().ok()?, legs, kind))
    };
    let tier = |text: &str| -> Option<Tier> {
        let groups: Vec<_> = text.split('+').map(|w| group(w.trim())).collect::<Option<_>>()?;
        let style = match groups[0].2 {
            'e' => Style::Elimination,
            'd' => Style::DoubleElimination,
            's' => Style::Swiss,
            'o' => Style::Done,
            _ => Style::RoundRobin,
        };
        Some(Tier { legs: groups[0].1, carry: groups[0].2 == 'c', style, groups: groups.iter().map(|g| g.0).collect() })
    };
    let (first, cards) = match parts[0].split_once('k') {
        Some((n, rounds)) => (tier(n)?, rounds.parse().ok()?),
        None => (tier(parts[0])?, 0),
    };
    let then = parts[1..].iter().map(|s| s.split('/').map(|w| tier(w.trim())).collect()).collect::<Option<_>>()?;
    Some(Shape::Stages { first, cards, then, last_game, advantage })
}

/// A group as the next stage sees it: how many teams, and which first-stage pools they may have come from.
struct From {
    tier: usize,
    size: usize,
    pools: BTreeSet<usize>,
}

pub fn lay_out(
    first: &Tier,
    cards: u32,
    then: &[Vec<Tier>],
    (last_game, advantage): (bool, bool),
    teams: &[TeamId],
    schools: &[String],
    next: &mut impl FnMut() -> u32,
) -> Result<Built, String> {
    check(first, cards, then, teams.len())?;
    let top = then.last().map_or(first, |tiers| &tiers[0]);
    if last_game && top.style.is_bracket() {
        return Err("An elimination bracket already ends with a final. Choose “No final”.".into());
    }
    let id = next();
    let mut games = vec![];
    let mut round;
    let groups: Vec<Group>;
    if cards > 0 {
        games.extend(place(&card_rounds(teams.len(), cards), id, 0, 1, next));
        round = cards;
        groups = vec![Group::known("Card system", teams.to_vec())];
    } else {
        // Dealing fills the first pools fullest, so hand them out by the sizes asked for.
        let members = deal(&first.groups, teams, schools);
        round = 0;
        for (g, pool) in members.iter().enumerate() {
            let rounds = first.rounds(pool.len());
            round = round.max(rounds.len() as u32);
            games.extend(mark_last(first.style, place(&rounds, id, g, 1, next)));
        }
        let alone = members.len() == 1;
        let name = |g: usize| if alone { "Everyone".to_string() } else { format!("Pool {}", (b'A' + g as u8) as char) };
        groups = members.into_iter().enumerate().map(|(g, m)| Group { style: first.style, ..Group::known(&name(g), m) }).collect();
    }
    let mut from: Vec<From> =
        groups.iter().enumerate().map(|(g, x)| From { tier: 0, size: x.slots.len(), pools: BTreeSet::from([g]) }).collect();
    let first_name = if cards > 0 {
        "Card system"
    } else if groups.len() == 1 {
        match first.style {
            Style::Elimination | Style::DoubleElimination => "Bracket",
            Style::Swiss => "Swiss rounds",
            _ => "Round robin",
        }
    } else {
        "Prelims"
    };
    let mut stages =
        vec![Stage { id, name: first_name.into(), groups, ledger: Ledger::Fresh, rounds: (1, round), cards: cards > 0, division: None }];

    for (n, tiers) in then.iter().enumerate() {
        let source = stages[stages.len() - 1].id;
        let id = next();
        let start = round + 1;
        let mut groups = vec![];
        let mut now: Vec<From> = vec![];
        let mut seats = rank(&from).into_iter();
        let mut top = 1;
        let mut row = seats.next();
        let mut used = 0;
        for (t, tier) in tiers.iter().enumerate() {
            // Take whole rows (all the first places, then all the second places) until the tier is full.
            let mut taken: Vec<Seat> = vec![];
            while taken.len() < tier.size() {
                let Some(line) = row.as_ref() else { return Err("There are not enough teams for these brackets.".into()) };
                let want = tier.size() - taken.len();
                let left = line.groups.len() - used;
                if used == 0 && left <= want {
                    taken.extend(line.groups.iter().map(|g| Seat { slot: line.slot(source, *g), from: Some(*g) }));
                    used += left;
                } else {
                    // Only some of this row fits, so the best of them get in as wild cards.
                    let many = want.min(left);
                    taken.extend((0..many).map(|k| Seat { slot: line.wild(source, used + k + 1), from: None }));
                    used += many;
                }
                if used == line.groups.len() {
                    row = seats.next();
                    used = 0;
                }
            }
            let split = if tier.carry {
                split_by_source(taken, &tier.groups, &from).ok_or_else(|| {
                    format!(
                        "{} cannot keep earlier results, because nobody can know before the day which of its teams will have met. Have everyone play again, or change its size.",
                        places(top, tier.size())
                    )
                })?
            } else {
                split_evenly(taken, &tier.groups)
            };
            let parallel = split.len() > 1;
            for (k, members) in split.into_iter().enumerate() {
                let g = groups.len();
                let rounds = if tier.carry { fit(members.len(), &unmet(&members)) } else { tier.rounds(members.len()) };
                round = round.max(start - 1 + rounds.len() as u32);
                games.extend(mark_last(tier.style, place(&rounds, id, g, start, next)));
                let letter = if parallel { format!(" {}", (b'A' + k as u8) as char) } else { String::new() };
                now.push(From {
                    tier: t,
                    size: members.len(),
                    pools: members.iter().flat_map(|m| m.from).flat_map(|f| from[f].pools.iter().copied()).collect(),
                });
                groups.push(Group {
                    name: format!("{}{letter}", places(top, tier.size())),
                    slots: members.into_iter().map(|m| m.slot).collect(),
                    tier: t as u32,
                    fresh: !tier.carry,
                    style: tier.style,
                    ..Group::default()
                });
            }
            top += tier.size();
        }
        let ledger = if tiers.iter().any(|t| t.carry) { Ledger::CarryOver } else { Ledger::Fresh };
        stages.push(Stage { id, name: stage_name(n, then.len()), groups, ledger, rounds: (start, round), cards: false, division: None });
        from = now;
    }

    if last_game {
        let best = &stages[stages.len() - 1];
        let tops: Vec<usize> = best.groups.iter().enumerate().filter(|(_, g)| g.tier == 0).map(|(i, _)| i).collect();
        let slot = |group, place| Slot::Place { stage: best.id, group, place };
        let slots = match tops[..] {
            [one] => vec![slot(one, 1), slot(one, 2)],
            [a, b] => vec![slot(a, 1), slot(b, 1)],
            _ => return Err("A final needs one or two brackets that play for first place.".into()),
        };
        let id = next();
        let mut stage = Stage::final_game(id, slots, round + 1);
        if advantage {
            stage.groups[0].style = Style::AdvantageFinal;
            stage.rounds.1 += 1;
            games.extend(mark_last(Style::AdvantageFinal, place(&[vec![(0, 1)], vec![(0, 1)]], id, 0, round + 1, next)));
        } else {
            games.extend(place(&[vec![(0, 1)]], id, 0, round + 1, next));
        }
        stages.push(stage);
    }
    Ok(Built { stages, games })
}

/// These formats end with a game that may not be needed.
fn mark_last(style: Style, mut games: Vec<Game>) -> Vec<Game> {
    if matches!(style, Style::DoubleElimination | Style::AdvantageFinal) {
        games.last_mut().into_iter().for_each(|g| g.if_needed = true);
    }
    games
}

/// Why a format cannot work with this many teams, before trying to make its schedule.
fn check(first: &Tier, cards: u32, then: &[Vec<Tier>], teams: usize) -> Result<(), String> {
    let holds = |what: &str, n: usize| match n.cmp(&teams) {
        std::cmp::Ordering::Equal => Ok(()),
        _ => Err(format!("{what} {} {n} teams, and you have {teams}.", if what.ends_with('s') { "hold" } else { "holds" })),
    };
    let sound = |what: &str, t: &Tier| {
        let least = match t.style {
            Style::DoubleElimination => 3,
            Style::Done => 1,
            _ => 2,
        };
        if t.groups.is_empty() || t.groups.iter().any(|n| *n < least) {
            let teams = if least == 1 { "team" } else { "teams" };
            return Err(format!("{what} needs at least {least} {teams}."));
        }
        if t.style == Style::Swiss && t.groups.iter().any(|n| t.legs >= *n) {
            return Err(format!("{what} has too many Swiss rounds for its size, so teams would have to meet twice."));
        }
        if !(1..=12).contains(&t.legs) || t.style == Style::RoundRobin && t.legs > 8 {
            return Err(format!("{what} has too many rounds."));
        }
        if t.style == Style::AdvantageFinal || t.carry && t.style != Style::RoundRobin {
            return Err(format!("{what} can keep earlier results only if everyone in it plays everyone."));
        }
        Ok(())
    };
    let many = |n: usize| if n > MAX_GROUPS { Err(format!("A stage can have at most {MAX_GROUPS} groups.")) } else { Ok(()) };
    sound("Every pool", first)?;
    many(first.groups.len())?;
    holds("The pools", first.size())?;
    if first.style == Style::Done || then.iter().any(|s| s.first().is_some_and(|t| t.style == Style::Done)) {
        return Err("The teams playing for 1st place need games.".into());
    }
    if first.carry {
        return Err("The first stage has no earlier results to keep.".into());
    }
    if cards > 0 && (first.groups.len() != 1 || teams.trailing_zeros() < cards) {
        let each = 1u64 << cards.min(20);
        return Err(format!("{cards} rounds of a card system need a number of teams that divides by {each}, and you have {teams}."));
    }
    for (n, stage) in then.iter().enumerate() {
        if stage.is_empty() {
            return Err("Every stage needs a bracket.".into());
        }
        let mut top = 1;
        for tier in stage {
            sound(&places(top, tier.size().max(1)), tier)?;
            top += tier.size();
        }
        many(groups_in(stage))?;
        holds(if then.len() > 1 { ["The first set of brackets", "The next set of brackets"][n.min(1)] } else { "The brackets" }, top - 1)?;
    }
    Ok(())
}

fn groups_in(stage: &[Tier]) -> usize {
    stage.iter().map(|t| t.groups.len()).sum()
}

fn stage_name(n: usize, of: usize) -> String {
    match (n, of) {
        (_, 1) => "Playoffs".into(),
        (n, of) if n + 1 == of => "Superplayoffs".into(),
        (_, 2) => "Playoffs".into(),
        (n, _) => format!("Playoffs {}", n + 1),
    }
}

/// "Championship", or the places a lower bracket plays for.
pub fn places(top: usize, size: usize) -> String {
    if top == 1 { "Championship".into() } else { format!("Places {top}–{}", top + size - 1) }
}

/// All the teams that finished in one place of one tier.
struct Line {
    place: usize,
    groups: Vec<usize>,
}
impl Line {
    fn slot(&self, stage: StageId, group: usize) -> Slot {
        Slot::Place { stage, group, place: self.place }
    }
    fn wild(&self, stage: StageId, nth: usize) -> Slot {
        Slot::Wild { stage, groups: self.groups.clone(), place: self.place, nth }
    }
}
struct Seat {
    slot: Slot,
    /// `None` for a wild card, which could come from any group.
    from: Option<usize>,
}

/// Best places first: everyone's first places, then second places, tier by tier.
fn rank(from: &[From]) -> Vec<Line> {
    let tiers = from.iter().map(|f| f.tier).max().unwrap_or(0);
    (0..=tiers)
        .flat_map(|tier| {
            let here: Vec<usize> = (0..from.len()).filter(|g| from[*g].tier == tier).collect();
            let deepest = here.iter().map(|g| from[*g].size).max().unwrap_or(0);
            (1..=deepest).map(move |place| Line { place, groups: here.iter().copied().filter(|g| from[*g].size >= place).collect() })
        })
        .collect()
}

/// Deal seats back and forth between parallel groups, keeping teams from one pool apart where possible.
fn split_evenly(seats: Vec<Seat>, sizes: &[u32]) -> Vec<Vec<Seat>> {
    let index: Vec<u32> = (0..seats.len() as u32).collect();
    let pools: Vec<String> = seats.iter().map(|s| s.from.map_or(String::new(), |f| f.to_string())).collect();
    let order = deal(sizes, &index, &pools);
    let mut seats: Vec<Option<Seat>> = seats.into_iter().map(Some).collect();
    order.into_iter().map(|g| g.into_iter().filter_map(|i| seats[i as usize].take()).collect()).collect()
}

/// Send whole blocks of teams from the same group to the same bracket, so that who has already met is known
/// before anyone plays. `None` when it cannot be known.
fn split_by_source(seats: Vec<Seat>, sizes: &[u32], from: &[From]) -> Option<Vec<Vec<Seat>>> {
    let mut sources: Vec<usize> = seats.iter().map(|s| s.from).collect::<Option<_>>()?;
    sources.sort_unstable();
    sources.dedup();
    let mut home = vec![usize::MAX; from.len()];
    for (i, s) in sources.iter().enumerate() {
        let (lap, at) = (i / sizes.len(), i % sizes.len());
        home[*s] = if lap % 2 == 0 { at } else { sizes.len() - 1 - at };
    }
    let mut out: Vec<Vec<Seat>> = sizes.iter().map(|_| vec![]).collect();
    for seat in seats {
        out[home[seat.from?]].push(seat);
    }
    let count = |mut v: Vec<usize>| {
        v.sort_unstable();
        v
    };
    if count(out.iter().map(Vec::len).collect()) != count(sizes.iter().map(|n| *n as usize).collect()) {
        return None;
    }
    for (i, a) in sources.iter().enumerate() {
        for b in &sources[i + 1..] {
            if home[*a] == home[*b] && !from[*a].pools.is_disjoint(&from[*b].pools) {
                return None;
            }
        }
    }
    Some(out)
}

/// Games still to play when teams from the same group keep the result they have.
fn unmet(seats: &[Seat]) -> Vec<Pair> {
    (0..seats.len())
        .flat_map(|a| (a + 1..seats.len()).map(move |b| (a, b)))
        .filter(|(a, b)| seats[*a].from != seats[*b].from)
        .collect()
}

pub fn repeated(seats: usize, legs: u32) -> Vec<Vec<Pair>> {
    let once = round_robin(seats);
    (0..legs)
        .flat_map(|leg| once.iter().map(move |r| r.iter().map(|&(a, b)| if leg % 2 == 1 { (b, a) } else { (a, b) }).collect()))
        .collect()
}

/// Seats are cards. The winner of each game takes the lower card, so every round pairs equal records and
/// nobody meets twice.
fn card_rounds(teams: usize, rounds: u32) -> Vec<Vec<Pair>> {
    (0..rounds)
        .map(|r| {
            let block = teams >> r;
            (0..teams).step_by(block).flat_map(|b| (0..block / 2).map(move |i| (b + i, b + i + block / 2))).collect()
        })
        .collect()
}

/// What this kind of format is called, and how it works in plain words.
/// " The top 4 play for 1st place and the rest for 5th." Tiers are their size and how many equal brackets each has.
pub(crate) fn playing_for(tiers: &[(u32, usize)]) -> String {
    let mut from = 1;
    let mut starts = vec![];
    for (size, _) in tiers {
        starts.push(crate::view::ordinal(from as usize));
        from += size;
    }
    let (top, equal) = tiers[0];
    let split = if equal > 1 { format!(", in {equal} equal brackets,") } else { String::new() };
    if starts.len() == 1 {
        return if equal > 1 { format!(" There are {equal} equal brackets.") } else { String::new() };
    }
    let rest = match &starts[1..] {
        [one] => one.clone(),
        [some @ .., last] => format!("{} or {last}", some.join(", ")),
        [] => unreachable!(),
    };
    format!(" The top {top}{split} play for 1st place, and the rest for {rest}.")
}

fn style_words(style: Style, rounds: u32) -> Option<(String, String)> {
    Some(match style {
        Style::Elimination => ("Single elimination".into(), "A team is out after one loss.".into()),
        Style::DoubleElimination => ("Double elimination".into(), "A team is out after two losses.".into()),
        Style::Swiss => (
            format!("Swiss, {rounds} rounds"),
            "Each round pairs teams with the same record who have not met.".into(),
        ),
        _ => return None,
    })
}

pub fn describe(first: &Tier, cards: u32, then: &[Vec<Tier>], (last_game, advantage): (bool, bool)) -> (String, String) {
    let sizes = |groups: &[u32]| {
        let (small, big) = (groups.iter().min().unwrap_or(&0), groups.iter().max().unwrap_or(&0));
        if small == big { format!("{small}") } else { format!("{small} or {big}") }
    };
    let split = |tiers: &[Tier]| {
        let sizes: Vec<String> = tiers.iter().flat_map(|t| &t.groups).map(u32::to_string).collect();
        let twice = if tiers.iter().all(|t| t.legs == 2) { " double round robin" } else { "" };
        format!("{}{twice}", sizes.join("/"))
    };
    let n = first.groups.len();
    let times = |legs: u32| match legs {
        1 => "once",
        2 => "twice",
        3 => "three times",
        _ => "several times",
    };
    let (mut title, mut detail) = if cards > 0 {
        (
            format!("Card system, {cards} rounds"),
            format!("For {cards} rounds, teams with the same record play each other. Each winner takes the lower-numbered card, and the card says where to go next."),
        )
    } else if let Some((name, detail)) = style_words(first.style, first.legs) {
        let of = if n == 1 { String::new() } else { format!(" in {n} pools of {}", sizes(&first.groups)) };
        (format!("{name}{of}"), detail)
    } else if n == 1 {
        let name = match first.legs {
            1 => "Single round robin".to_string(),
            2 => "Double round robin".into(),
            3 => "Triple round robin".into(),
            4 => "Quadruple round robin".into(),
            k => format!("{k}× round robin"),
        };
        (name, format!("Everyone plays everyone {}.", times(first.legs)))
    } else {
        (
            format!("{n} pools of {}", sizes(&first.groups)),
            format!("Teams are split into {n} pools, and everyone plays the others in their pool {}.", times(first.legs)),
        )
    };
    for (i, tiers) in then.iter().enumerate() {
        let stage = if i == 0 { "playoffs" } else if i + 1 == then.len() { "superplayoffs" } else { "second playoffs" };
        let done: usize = tiers.iter().filter(|t| t.style == Style::Done).map(Tier::size).sum();
        let tiers: Vec<Tier> = tiers.iter().filter(|t| t.style != Style::Done).cloned().collect();
        let on: usize = tiers.iter().map(Tier::size).sum();
        title += &match (groups_in(&tiers), done) {
            (1, 1..) => format!(", top {on} play on"),
            (n, _) if n <= 6 => format!(", {} {stage}", split(&tiers)),
            (n, _) => format!(", {stage} in {n} brackets"),
        };
        detail += if i == 0 { " Then teams are regrouped by how they finished." } else { " Then they are regrouped again." };
        detail += &playing_for(&tiers.iter().map(|t| (t.groups.iter().sum(), t.groups.len())).collect::<Vec<_>>());
        if done > 0 {
            detail += &format!(" The top {on} play on, and the rest are finished.");
        }
        let styles: HashSet<Style> = tiers.iter().map(|t| t.style).collect();
        for (name, how) in [Style::Elimination, Style::DoubleElimination, Style::Swiss]
            .into_iter()
            .filter(|s| styles.contains(s))
            .filter_map(|s| style_words(s, tiers.iter().find(|t| t.style == s)?.legs))
        {
            let all = styles.len() == 1;
            title += &format!(", {}{}", if all { "" } else { "some " }, name.to_lowercase());
            detail += &if all { format!(" {how}") } else { format!(" Some brackets are {}: {}{}", name.to_lowercase(), how[..1].to_lowercase(), &how[1..]) };
        }
        if tiers.iter().any(|t| t.legs == 2 && t.style == Style::RoundRobin) {
            detail += if tiers.iter().all(|t| t.legs == 2) { " Everyone in a bracket plays twice." } else { " In some brackets everyone plays twice." };
        }
    }
    let later: Vec<&Tier> = then.iter().flatten().filter(|t| t.style != Style::Done).collect();
    if last_game {
        title += if advantage { ", advantaged final" } else { ", final" };
        detail += if advantage && then.last().unwrap_or(&vec![first.clone()])[0].groups.len() == 1 {
            " Then first plays second: once if their records are the same, or second has to win twice if it is one game behind. If it is further behind, there is no final."
        } else if then.last().is_some_and(|t| t[0].groups.len() > 1) {
            " The winners of the top two brackets play a final."
        } else {
            " The top two play a final."
        };
    }
    if !later.is_empty() {
        let carried = later.iter().filter(|t| t.carry).count();
        detail += match carried {
            0 => " Records start again at 0–0 each time.",
            c if c == later.len() => " Teams that have already met do not play again, and that result carries over.",
            _ => " In some brackets, earlier results carry over.",
        };
    }
    (title, detail)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_known_format_can_be_laid_out() {
        for line in KNOWN.lines().filter(|l| !l.is_empty()) {
            let shape = read(line).unwrap_or_else(|| panic!("cannot read {line}"));
            let Shape::Stages { first, .. } = &shape else { unreachable!() };
            let ids: Vec<TeamId> = (0..first.size() as u32).collect();
            let built = crate::plan::lay_out(&shape, &ids, &vec![String::new(); ids.len()], 0);
            assert!(built.is_some(), "cannot lay out {line}");
        }
    }

    #[test]
    fn carrying_over_is_refused_when_nobody_can_know_who_has_met() {
        // Both brackets of the second stage hold teams from every pool, so the third cannot be scheduled.
        let ids: Vec<TeamId> = (0..12).collect();
        let shape = read("6+6 > 6 / 6 > 4c / 4c / 4c").unwrap();
        assert!(crate::plan::lay_out(&shape, &ids, &vec![String::new(); 12], 0).is_none());
    }

    #[test]
    fn a_row_that_does_not_fit_becomes_wild_cards() {
        let ids: Vec<TeamId> = (0..27).collect();
        let shape = read("5+5+5+6+6 > 6+6 / 5 / 5 / 5 > F").unwrap();
        let built = crate::plan::lay_out(&shape, &ids, &vec![String::new(); 27], 0).unwrap();
        let wild: Vec<usize> = built.stages[1].groups[..2]
            .iter()
            .flat_map(|g| &g.slots)
            .filter_map(|s| if let Slot::Wild { nth, place: 3, .. } = s { Some(*nth) } else { None })
            .collect();
        assert_eq!(wild.len(), 2, "the two best third places join the ten who earned a place");
    }
}
