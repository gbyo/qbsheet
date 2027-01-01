//! Tournament plans: which ones suit these numbers, and how each becomes stages and games.

use std::collections::HashSet;

use serde::{Deserialize, Serialize};

use crate::formats::{self, repeated, Tier};
use crate::model::*;
use crate::schedule::{fit, round_robin, Pair};
use crate::swaps::{self, Style};

/// A plan before any names are attached. Every shape is built from the same stages, groups and slots.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
#[serde(tag = "kind", rename_all = "kebab-case")]
pub enum Shape {
    /// Everyone plays everyone, `legs` times, then optionally first plays second.
    RoundRobin { legs: u32, last_game: bool },
    /// The first few rounds of a round robin.
    SomeRounds { rounds: u32 },
    /// Pools, then brackets made of the top `per_tier` of each pool, the next `per_tier`, and so on.
    /// Teams that met in a pool keep that result and do not play again.
    Pools { pools: u32, per_tier: u32 },
    /// Anything else: a first stage, then any number of regroupings.
    Stages { first: Tier, cards: u32, then: Vec<Vec<Tier>>, last_game: bool, #[serde(default)] advantage: bool },
    /// Came with its schedule already made, so it cannot be laid out again.
    File,
}

impl Shape {
    /// Nobody plays more games because they win.
    fn is_even(&self) -> bool {
        match self {
            Shape::Stages { first, then, .. } => !then.iter().flatten().chain([first]).any(|t| t.style.decides()),
            _ => true,
        }
    }

    /// Ends with one game for the title, which most teams are not in.
    pub fn has_final(&self) -> bool {
        matches!(self, Shape::RoundRobin { last_game: true, .. } | Shape::Stages { last_game: true, .. })
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct Offer {
    pub shape: Shape,
    /// The same format as separate parts, to start from when building another.
    pub parts: Shape,
    pub title: String,
    pub detail: String,
    pub rounds: u32,
    pub rooms: u32,
    pub stages: Vec<OfferStage>,
    /// Fewest and most games any team is sure to play.
    pub games: (u32, u32),
    pub byes: bool,
    pub fits: bool,
    /// "Needs 11 rounds", when it does not fit.
    pub problem: Option<String>,
    /// One of the few to show first.
    pub best: bool,
}

/// One stage of a plan, enough to draw it: how long it lasts and how many teams are in each group.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct OfferStage {
    pub rounds: u32,
    pub groups: Vec<u32>,
}

pub struct Built {
    pub stages: Vec<Stage>,
    pub games: Vec<Game>,
}

/// More brackets than this is a list nobody can read.
const MAX_BRACKETS: usize = 8;

/// Every plan for this many teams: the best few first, then the ones that nearly fit, then all the others.
pub fn offers(teams: usize, rooms: u32, rounds: u32) -> Vec<Offer> {
    if teams < 2 {
        return vec![];
    }
    let mut shapes = vec![
        Shape::RoundRobin { legs: 1, last_game: false },
        Shape::RoundRobin { legs: 1, last_game: true },
        Shape::RoundRobin { legs: 2, last_game: false },
        Shape::RoundRobin { legs: 3, last_game: false },
    ];
    let whole = (teams - 1 + teams % 2) as u32;
    if rounds > 0 && rounds < whole {
        shapes.push(Shape::SomeRounds { rounds });
    }
    for pools in 2..=(teams / 3).min(16) as u32 {
        for per_tier in 1..=4 {
            shapes.push(Shape::Pools { pools, per_tier });
        }
    }
    shapes.extend(formats::known(teams));
    shapes.extend(formats::brackets(teams, rounds));
    let mut all: Vec<(i64, Offer)> = shapes.into_iter().filter_map(|s| offer(s, teams, rooms, rounds, false)).collect();
    all.sort_by_key(|(score, o)| (!o.fits, -*score));

    // Two shapes can describe the same day. Keep the better-scoring one.
    let mut seen = HashSet::new();
    all.retain(|(_, o)| seen.insert((o.stages.clone(), how_played(&o.shape, teams))));
    tell_apart(&mut all);

    // One suggestion per way of dividing the field: near-duplicates only make the list harder to read.
    let mut divided = HashSet::new();
    let (mut fitting, mut near) = (0, 0);
    for (_, o) in &mut all {
        let pools = o.stages[0].groups.len();
        let room = o.parts.is_even() && if o.fits { fitting < 4 } else { near < 2 && o.rounds <= rounds + 4 };
        if room && (pools == 1 || divided.insert(pools)) {
            if o.fits { fitting += 1 } else { near += 1 }
            o.best = true;
        }
    }
    let mut kept: Vec<Offer> = all.into_iter().map(|(_, o)| o).collect();
    // Within the ones that need more, the smallest step up comes first.
    kept.sort_by_key(|o| (!o.best, if o.fits { 0 } else { o.rounds }));
    kept
}

/// What the sizes of the groups do not say: how each one plays, what it keeps, and how a final is won.
fn how_played(shape: &Shape, teams: usize) -> (Vec<Vec<(Style, bool)>>, bool) {
    let ids: Vec<TeamId> = (0..teams as u32).collect();
    let stages = lay_out(shape, &ids, &vec![String::new(); teams], 0).map_or(vec![], |b| b.stages);
    let groups = stages.iter().enumerate().map(|(i, s)| {
        // The first stage has nothing to keep.
        s.groups.iter().map(|g| (g.style, i > 0 && (g.fresh || s.ledger != Ledger::CarryOver))).collect()
    });
    (groups.collect(), matches!(shape, Shape::Stages { advantage: true, .. }))
}

/// Give plans that would share a title a few more words, and drop any that are the same day again.
fn tell_apart(all: &mut Vec<(i64, Offer)>) {
    let mut days = HashSet::new();
    all.retain(|(_, o)| days.insert((o.title.clone(), o.rounds, o.games)));
    let carries = |s: &Shape| !matches!(s, Shape::Stages { then, .. } if then.iter().flatten().all(|t| !t.carry));
    let shared = |all: &[(i64, Offer)], title: &str| all.iter().filter(|(_, o)| o.title == title).count() > 1;
    for i in 0..all.len() {
        if shared(all, &all[i].1.title) && !carries(&all[i].1.shape) {
            all[i].1.title += ", no carryover";
        }
    }
    for i in 0..all.len() {
        if shared(all, &all[i].1.title) {
            let o = &mut all[i].1;
            o.title += &format!(", {}", count(o.rounds, "round"));
        }
    }
}

/// What a format the director is building would be like, or why it cannot work.
pub fn check(shape: &Shape, teams: usize, rooms: u32, rounds: u32) -> Result<Offer, String> {
    if let Shape::Stages { first, cards, then, last_game, advantage } = shape {
        let ids: Vec<TeamId> = (0..teams as u32).collect();
        let mut id = 0;
        let mut next = || {
            id += 1;
            id - 1
        };
        formats::lay_out(first, *cards, then, (*last_game, *advantage), &ids, &vec![String::new(); teams], &mut next)?;
    }
    offer(shape.clone(), teams, rooms, rounds, true).map(|x| x.1).ok_or_else(|| "That format does not work with this many teams.".into())
}

/// The format as pools and brackets that can each be changed.
fn parts(shape: &Shape, built: &Built) -> Shape {
    let legs = match shape {
        Shape::Stages { .. } | Shape::File => return shape.clone(),
        Shape::RoundRobin { legs, .. } => *legs,
        _ => 1,
    };
    let size = |g: &Group| g.slots.len() as u32;
    let tier = |groups: Vec<u32>, carry| Tier { groups, legs, carry, style: Style::RoundRobin };
    let last_game = shape.has_final();
    let sure = built.stages.len() - last_game as usize;
    let bracket = |g: &Group| tier(vec![size(g)], !g.fresh);
    Shape::Stages {
        first: tier(built.stages[0].groups.iter().map(size).collect(), false),
        cards: 0,
        then: built.stages[1..sure].iter().map(|s| s.groups.iter().map(bracket).collect()).collect(),
        last_game,
        advantage: false,
    }
}

/// `asked` for one the director is building, which is described even when it is lopsided.
fn offer(shape: Shape, teams: usize, rooms: u32, rounds: u32, asked: bool) -> Option<(i64, Offer)> {
    let ids: Vec<TeamId> = (0..teams as u32).collect();
    let schools = vec![String::new(); teams];
    let built = lay_out(&shape, &ids, &schools, 0)?;
    let last = built.games.iter().map(|g| g.round).max()?;
    let needs = (1..=last).map(|r| built.games.iter().filter(|g| g.round == r).count()).max()? as u32;

    // Count games per seat path: prelim games plus the games in whichever bracket a team lands in.
    let per_group = |stage: &Stage, g: usize| -> Vec<u32> {
        let group = &stage.groups[g];
        if group.style.decides() {
            // The group's own rounds. A longer group beside it makes the stage longer, not this one.
            let own: HashSet<u32> =
                built.games.iter().filter(|x| x.stage == stage.id && x.group == g).map(|x| x.round).collect();
            let (least, most) = swaps::games_each(group.style, group.slots.len(), own.len() as u32);
            return vec![least, most];
        }
        (0..stage.groups[g].slots.len())
            .map(|seat| {
                built.games.iter().filter(|x| x.stage == stage.id && x.group == g && x.seats.contains(&seat)).count()
                    as u32
            })
            .collect()
    };
    let optional = shape.has_final();
    let sure = built.stages.len() - optional as usize;
    let (mut least, mut most) = (0, 0);
    for stage in &built.stages[..sure] {
        let counts: Vec<u32> = (0..stage.groups.len()).flat_map(|g| per_group(stage, g)).collect();
        least += counts.iter().min()?;
        most += counts.iter().max()?;
    }
    let spread = if matches!(shape, Shape::Stages { .. }) { 5 } else { 2 };
    let uneven = built.stages.iter().flat_map(|s| &s.groups).any(|g| g.style != Style::RoundRobin);
    if least == 0 || most > least + spread && !asked && !uneven {
        return None;
    }
    let slots_per_round = teams / 2;
    let byes = (1..=last - optional as u32).any(|r| {
        let playing = built.games.iter().filter(|g| g.round == r).count();
        playing < slots_per_round || teams % 2 == 1
    });

    let mut problems = vec![];
    if last > rounds {
        problems.push(format!("{last} rounds"));
    }
    if needs > rooms {
        problems.push(format!("{needs} rooms"));
    }
    let (title, detail) = describe(&shape, &built.stages, (least, most));
    let mut score = least as i64 * 10 - (most - least) as i64 * 4 - if byes { 3 } else { 0 };
    // Most quiz bowl tournaments promise everyone the same number of games. These are there for the ones that do not.
    if uneven {
        score -= 200;
    }
    score += match &shape {
        Shape::SomeRounds { .. } => -45,
        Shape::RoundRobin { last_game: true, .. } => 1,
        Shape::RoundRobin { .. } => 4,
        // Groups of three make for thin pools and odd brackets, so offer them only when little else fits.
        Shape::Pools { .. } => {
            let thin_pools = built.stages[0].groups.iter().any(|g| g.slots.len() < 4);
            let thin_top = built.stages[1].groups[0].slots.len() < 4;
            -(if thin_pools { 25 } else { 0 }) - if thin_top { 15 } else { 0 }
        }
        // Worth suggesting when it makes better use of the day than a simpler format does.
        Shape::File => 0,
        Shape::Stages { cards, then, .. } => -(9 * then.len() as i64) - if *cards > 0 { 20 } else { 0 },
    };
    Some((
        score,
        Offer {
            title,
            detail,
            rounds: last,
            rooms: needs,
            stages: built
                .stages
                .iter()
                .map(|s| OfferStage {
                    rounds: s.rounds.1 + 1 - s.rounds.0,
                    groups: s.groups.iter().filter(|g| g.style != Style::Done).map(|g| g.slots.len() as u32).collect(),
                })
                .collect(),
            games: (least, most),
            byes,
            fits: problems.is_empty(),
            best: false,
            problem: (!problems.is_empty()).then(|| format!("Needs {}", problems.join(" and "))),
            parts: parts(&shape, &built),
            shape,
        },
    ))
}

fn count(n: u32, one: &str) -> String {
    format!("{n} {one}{}", if n == 1 { "" } else { "s" })
}

/// What a chosen plan is called, once it has been laid out.
pub fn title(shape: &Shape, stages: &[Stage]) -> String {
    describe(shape, stages, (0, 0)).0
}

fn describe(shape: &Shape, stages: &[Stage], (least, most): (u32, u32)) -> (String, String) {
    let games = match most - least {
        0 => count(least, "game"),
        1 => format!("{least} or {most} games"),
        _ => format!("{least} to {most} games"),
    };
    match shape {
        Shape::File => ("The schedule from your file".into(), String::new()),
        Shape::RoundRobin { legs: 1, last_game: false } => {
            ("Single round robin".into(), format!("Everyone plays everyone once, {games} each. The best record wins."))
        }
        Shape::RoundRobin { legs: 1, last_game: true } => (
            "Single round robin, final".into(),
            format!("Everyone plays everyone once, {games} each. Then the top two play for the title."),
        ),
        Shape::RoundRobin { legs, .. } => (
            if *legs == 2 { "Double round robin".into() } else { "Triple round robin".into() },
            format!("Everyone plays everyone {}, {games} each. The best record wins.", if *legs == 2 { "twice" } else { "three times" }),
        ),
        Shape::SomeRounds { .. } => (
            "Partial round robin".into(),
            format!("As much of a round robin as fits. Each team plays {games}, never the same team twice, but not everyone meets."),
        ),
        Shape::Pools { pools, .. } => {
            let sizes: Vec<usize> = stages[0].groups.iter().map(|g| g.slots.len()).collect();
            let (small, big) = (*sizes.iter().min().unwrap(), *sizes.iter().max().unwrap());
            let size = if small == big { format!("{small}") } else { format!("{small} or {big}") };
            let brackets = &stages[1].groups;
            let each: Vec<String> = brackets.iter().map(|b| b.slots.len().to_string()).collect();
            let (name, then) = if brackets.iter().all(|b| b.slots.len() == 2) {
                ("crossover games".to_string(), "Then each team plays whoever finished in the same place in the other pool.".to_string())
            } else {
                let tiers: Vec<(u32, usize)> = brackets.iter().map(|b| (b.slots.len() as u32, 1)).collect();
                (
                    format!("{} playoffs", each.join("/")),
                    format!(
                        "Then teams are regrouped by how they finished.{} Teams that have already met do not play again, and that result carries over.",
                        formats::playing_for(&tiers)
                    ),
                )
            };
            (
                format!("{pools} pools of {size}, {name}"),
                format!("Teams are split into {pools} pools, and everyone plays the others in their pool once. {then} Each team plays {games}."),
            )
        }
        Shape::Stages { first, cards, then, last_game, advantage } => {
            let (title, detail) = formats::describe(first, *cards, then, (*last_game, *advantage));
            (title, format!("{detail} Each team plays {games}."))
        }
    }
}

/// Turn a shape into stages and games for real teams, listed strongest first.
pub fn lay_out(shape: &Shape, teams: &[TeamId], schools: &[String], first_id: u32) -> Option<Built> {
    let mut id = first_id;
    let mut next = || {
        id += 1;
        id - 1
    };
    let everyone = || Group::known("Everyone", teams.to_vec());
    match shape {
        Shape::File => None,
        Shape::RoundRobin { legs, last_game } => {
            let stage = next();
            let rounds = repeated(teams.len(), *legs);
            let last = rounds.len() as u32;
            let mut stages = vec![Stage {
                id: stage,
                name: "Round robin".into(),
                groups: vec![everyone()],
                ledger: Ledger::Fresh,
                rounds: (1, last),
                cards: false,
                division: None,
            }];
            let mut games = place(&rounds, stage, 0, 1, &mut next);
            if *last_game {
                if teams.len() < 3 {
                    return None;
                }
                let final_stage = next();
                let slots = (1..=2).map(|place| Slot::Place { stage, group: 0, place }).collect();
                stages.push(Stage::final_game(final_stage, slots, last + 1));
                games.extend(place(&[vec![(0, 1)]], final_stage, 0, last + 1, &mut next));
            }
            Some(Built { stages, games })
        }
        Shape::SomeRounds { rounds } => {
            let stage = next();
            let all = round_robin(teams.len());
            let some = all.get(..*rounds as usize)?;
            Some(Built {
                stages: vec![Stage {
                    id: stage,
                    name: "Rounds".into(),
                    groups: vec![everyone()],
                    ledger: Ledger::Fresh,
                    rounds: (1, *rounds),
                    cards: false,
                    division: None,
                }],
                games: place(some, stage, 0, 1, &mut next),
            })
        }
        Shape::Pools { pools, per_tier } => pools_then_playoffs(*pools as usize, *per_tier as usize, teams, schools, &mut next),
        Shape::Stages { first, cards, then, last_game, advantage } => {
            formats::lay_out(first, *cards, then, (*last_game, *advantage), teams, schools, &mut next).ok()
        }
    }
}

pub(crate) fn place(rounds: &[Vec<Pair>], stage: StageId, group: usize, first: u32, next: &mut impl FnMut() -> u32) -> Vec<Game> {
    rounds
        .iter()
        .enumerate()
        .flat_map(|(r, pairs)| pairs.iter().map(move |&(a, b)| (first + r as u32, [a, b])))
        .map(|(round, seats)| Game { id: next(), stage, group, round, room: None, seats, teams: None, tiebreaker: false, if_needed: false })
        .collect()
}

fn pools_then_playoffs(
    pools: usize,
    per_tier: usize,
    teams: &[TeamId],
    schools: &[String],
    next: &mut impl FnMut() -> u32,
) -> Option<Built> {
    if teams.len() < pools * 3 {
        return None;
    }
    let sizes: Vec<u32> = (0..pools).map(|p| ((teams.len() + pools - 1 - p) / pools) as u32).collect();
    let members = deal(&sizes, teams, schools);
    let (small, big) = (teams.len() / pools, teams.len().div_ceil(pools));
    if small <= per_tier && pools * small <= per_tier {
        return None;
    }
    let prelims = next();
    let mut games = vec![];
    let mut prelim_rounds = 0;
    for (g, pool) in members.iter().enumerate() {
        let rounds = round_robin(pool.len());
        prelim_rounds = prelim_rounds.max(rounds.len() as u32);
        games.extend(place(&rounds, prelims, g, 1, next));
    }

    // Tier 1 takes places 1..=t of every pool, tier 2 the next t, and a leftover too small to play joins the last.
    let mut tiers: Vec<Vec<(usize, usize)>> = vec![];
    for from in (0..big).step_by(per_tier) {
        let tier: Vec<(usize, usize)> = (from..from + per_tier)
            .flat_map(|place| (0..pools).map(move |pool| (pool, place)))
            .filter(|(pool, place)| *place < members[*pool].len())
            .collect();
        if tier.len() < 3.min(pools * per_tier) && !tiers.is_empty() {
            tiers.last_mut()?.extend(tier);
        } else if !tier.is_empty() {
            tiers.push(tier);
        }
    }
    if tiers.len() < 2 || tiers.len() > MAX_BRACKETS {
        return None;
    }

    let playoffs = next();
    let mut last = prelim_rounds;
    let mut groups = vec![];
    let mut top = 1;
    for (g, tier) in tiers.iter().enumerate() {
        let pairs: Vec<Pair> = (0..tier.len())
            .flat_map(|a| (a + 1..tier.len()).map(move |b| (a, b)))
            .filter(|(a, b)| tier[*a].0 != tier[*b].0)
            .collect();
        let rounds = fit(tier.len(), &pairs);
        last = last.max(prelim_rounds + rounds.len() as u32);
        games.extend(place(&rounds, playoffs, g, prelim_rounds + 1, next));
        groups.push(Group {
            name: formats::places(top, tier.len()),
            slots: tier.iter().map(|(pool, place)| Slot::Place { stage: prelims, group: *pool, place: place + 1 }).collect(),
            tier: g as u32,
            ..Group::default()
        });
        top += tier.len();
    }
    let pool_groups = members
        .iter()
        .enumerate()
        .map(|(i, pool)| Group::known(&format!("Pool {}", (b'A' + i as u8) as char), pool.clone()))
        .collect();
    Some(Built {
        stages: vec![
            Stage { id: prelims, name: "Prelims".into(), groups: pool_groups, ledger: Ledger::Fresh, rounds: (1, prelim_rounds), cards: false, division: None },
            Stage { id: playoffs, name: "Playoffs".into(), groups, ledger: Ledger::CarryOver, rounds: (prelim_rounds + 1, last), cards: false, division: None },
        ],
        games,
    })
}

/// Deal seeds back and forth across pools of these sizes, then swap within a row where that keeps a
/// school's teams apart.
pub(crate) fn deal(sizes: &[u32], teams: &[TeamId], schools: &[String]) -> Vec<Vec<TeamId>> {
    let mut seats: Vec<Vec<usize>> = vec![vec![]; sizes.len()];
    let mut waiting = 0..teams.len();
    for row in 0.. {
        let mut order: Vec<usize> = (0..sizes.len()).filter(|p| seats[*p].len() < sizes[*p] as usize).collect();
        if row % 2 == 1 {
            order.reverse();
        }
        let mut left: Vec<usize> = waiting.by_ref().take(order.len()).collect();
        if left.is_empty() {
            break;
        }
        for (i, &pool) in order.iter().enumerate() {
            if left.is_empty() {
                break;
            }
            let clash = |t: usize, pool: usize| !schools[t].is_empty() && seats[pool].iter().any(|s| schools[*s] == schools[t]);
            // Prefer a team that fits here; among those, one that would clash in the most pools still to fill.
            let pick = (0..left.len())
                .filter(|k| !clash(left[*k], pool))
                .max_by_key(|k| (order[i..].iter().filter(|p| clash(left[*k], **p)).count(), std::cmp::Reverse(*k)))
                .unwrap_or(0);
            seats[pool].push(left.remove(pick));
        }
    }
    seats.into_iter().map(|p| p.into_iter().map(|t| teams[t]).collect()).collect()
}

/// Give every game a room that is not `taken` in its round, keeping each group's games next to each other. `None` if
/// there are too few.
pub fn give_rooms(games: &mut [Game], rooms: &[Room], taken: &HashSet<(u32, RoomId)>) -> Option<()> {
    let last = games.iter().map(|g| g.round).max().unwrap_or(0);
    for round in 1..=last {
        let mut free = rooms.iter().map(|r| r.id).filter(|r| !taken.contains(&(round, *r)));
        for game in games.iter_mut().filter(|g| g.round == round) {
            game.room = Some(free.next()?);
        }
    }
    Some(())
}
