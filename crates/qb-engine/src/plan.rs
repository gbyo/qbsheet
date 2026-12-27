//! Tournament plans: which ones suit these numbers, and how each becomes stages and games.

use serde::{Deserialize, Serialize};

use crate::model::*;
use crate::schedule::{fit, round_robin, Pair};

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
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct Offer {
    pub shape: Shape,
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
}

/// One stage of a plan, enough to draw it: how long it lasts and how many teams are in each group.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct OfferStage {
    pub rounds: u32,
    pub groups: Vec<u32>,
}

pub struct Built {
    pub stages: Vec<Stage>,
    pub games: Vec<Game>,
}

const ORDINALS: [&str; 8] = ["Top", "Second", "Third", "Fourth", "Fifth", "Sixth", "Seventh", "Eighth"];

/// The best few plans, best first. Plans that nearly fit follow, saying what they would need.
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
    let mut all: Vec<(i64, Offer)> = shapes.into_iter().filter_map(|s| offer(s, teams, rooms, rounds)).collect();
    all.sort_by_key(|(score, o)| (!o.fits, -*score));

    // One choice per way of dividing the field: near-duplicates only make the list harder to read.
    let mut kept: Vec<Offer> = vec![];
    let (mut fitting, mut near) = (0, 0);
    for (_, o) in all {
        let same = |k: &Offer| match (&k.shape, &o.shape) {
            (Shape::Pools { pools: a, .. }, Shape::Pools { pools: b, .. }) => a == b,
            _ => false,
        };
        let room = if o.fits { fitting < 4 } else { near < 2 && o.rounds <= rounds + 4 };
        if room && !kept.iter().any(same) {
            if o.fits { fitting += 1 } else { near += 1 }
            kept.push(o);
        }
    }
    // Within the ones that need more, the smallest step up comes first.
    kept.sort_by_key(|o| if o.fits { 0 } else { o.rounds });
    kept
}

fn offer(shape: Shape, teams: usize, rooms: u32, rounds: u32) -> Option<(i64, Offer)> {
    let ids: Vec<TeamId> = (0..teams as u32).collect();
    let schools = vec![String::new(); teams];
    let built = lay_out(&shape, &ids, &schools, 0)?;
    let last = built.games.iter().map(|g| g.round).max()?;
    let needs = (1..=last).map(|r| built.games.iter().filter(|g| g.round == r).count()).max()? as u32;

    // Count games per seat path: prelim games plus the games in whichever bracket a team lands in.
    let per_group = |stage: &Stage, g: usize| -> Vec<u32> {
        (0..stage.groups[g].slots.len())
            .map(|seat| {
                built.games.iter().filter(|x| x.stage == stage.id && x.group == g && x.seats.contains(&seat)).count()
                    as u32
            })
            .collect()
    };
    let optional = matches!(shape, Shape::RoundRobin { last_game: true, .. });
    let sure = if optional { 1 } else { built.stages.len() };
    let (mut least, mut most) = (0, 0);
    for stage in &built.stages[..sure] {
        let counts: Vec<u32> = (0..stage.groups.len()).flat_map(|g| per_group(stage, g)).collect();
        least += counts.iter().min()?;
        most += counts.iter().max()?;
    }
    if most > least + 2 || least == 0 {
        return None;
    }
    let slots_per_round = teams / 2;
    let byes = (1..=last).any(|r| {
        let playing = built.games.iter().filter(|g| g.round == r).count();
        playing < slots_per_round || teams % 2 == 1
    }) && !(optional && teams % 2 == 0);

    let mut problems = vec![];
    if last > rounds {
        problems.push(format!("{last} rounds"));
    }
    if needs > rooms {
        problems.push(format!("{needs} rooms"));
    }
    let (title, detail) = describe(&shape, &built.stages, (least, most));
    let mut score = least as i64 * 10 - (most - least) as i64 * 4 - if byes { 3 } else { 0 };
    score += match shape {
        Shape::SomeRounds { .. } => -45,
        Shape::RoundRobin { last_game: true, .. } => 1,
        Shape::RoundRobin { .. } => 4,
        // Groups of three make for thin pools and odd brackets, so offer them only when little else fits.
        Shape::Pools { .. } => {
            let thin_pools = built.stages[0].groups.iter().any(|g| g.slots.len() < 4);
            let thin_top = built.stages[1].groups[0].slots.len() < 4;
            -(if thin_pools { 25 } else { 0 }) - if thin_top { 15 } else { 0 }
        }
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
                    groups: s.groups.iter().map(|g| g.slots.len() as u32).collect(),
                })
                .collect(),
            games: (least, most),
            byes,
            fits: problems.is_empty(),
            problem: (!problems.is_empty()).then(|| format!("Needs {}", problems.join(" and "))),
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
        Shape::RoundRobin { legs: 1, last_game: false } => {
            ("Everyone plays everyone".into(), format!("Each team plays {games}. The best record wins."))
        }
        Shape::RoundRobin { legs: 1, last_game: true } => (
            "Everyone plays everyone, then a final".into(),
            format!("Each team plays {games}. Then the top two play for the title."),
        ),
        Shape::RoundRobin { legs, .. } => (
            format!("Everyone plays everyone {}", if *legs == 2 { "twice".into() } else { format!("{legs} times") }),
            format!("Each team plays {games}."),
        ),
        Shape::SomeRounds { .. } => (
            "As many different opponents as fit".into(),
            format!("Each team plays {games}, never the same team twice. Not everyone meets."),
        ),
        Shape::Pools { pools, .. } => {
            let sizes: Vec<usize> = stages[0].groups.iter().map(|g| g.slots.len()).collect();
            let (small, big) = (*sizes.iter().min().unwrap(), *sizes.iter().max().unwrap());
            let size = if small == big { format!("{small}") } else { format!("{small} or {big}") };
            let brackets = &stages[1].groups;
            let then = if brackets.iter().all(|b| b.slots.len() == 2) {
                "After the pools, each team plays whoever finished in the same place in the other pool.".to_string()
            } else {
                "The top teams from each pool then play for the title, and the rest play for place.".into()
            };
            (
                format!("{pools} pools of {size}, then playoffs"),
                format!("Each team plays {games}. {then}"),
            )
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
    let everyone = |name: &str| Group {
        name: name.into(),
        slots: teams.iter().map(|t| Slot::Team { team: *t }).collect(),
        teams: Some(teams.to_vec()),
    };
    match shape {
        Shape::RoundRobin { legs, last_game } => {
            let stage = next();
            let once = round_robin(teams.len());
            let rounds: Vec<Vec<Pair>> = (0..*legs)
                .flat_map(|leg| once.iter().map(move |r| r.iter().map(|&(a, b)| if leg % 2 == 1 { (b, a) } else { (a, b) }).collect()))
                .collect();
            let last = rounds.len() as u32;
            let mut stages = vec![Stage {
                id: stage,
                name: "Round robin".into(),
                groups: vec![everyone("Everyone")],
                ledger: Ledger::Fresh,
                rounds: (1, last),
            }];
            let mut games = place(&rounds, stage, 0, 1, &mut next);
            if *last_game {
                if teams.len() < 3 {
                    return None;
                }
                let final_stage = next();
                stages.push(Stage {
                    id: final_stage,
                    name: "Final".into(),
                    groups: vec![Group {
                        name: "Final".into(),
                        slots: (1..=2).map(|place| Slot::Place { stage, group: 0, place }).collect(),
                        teams: None,
                    }],
                    ledger: Ledger::Fresh,
                    rounds: (last + 1, last + 1),
                });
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
                    groups: vec![everyone("Everyone")],
                    ledger: Ledger::Fresh,
                    rounds: (1, *rounds),
                }],
                games: place(some, stage, 0, 1, &mut next),
            })
        }
        Shape::Pools { pools, per_tier } => pools_then_playoffs(*pools as usize, *per_tier as usize, teams, schools, &mut next),
    }
}

fn place(rounds: &[Vec<Pair>], stage: StageId, group: usize, first: u32, next: &mut impl FnMut() -> u32) -> Vec<Game> {
    rounds
        .iter()
        .enumerate()
        .flat_map(|(r, pairs)| pairs.iter().map(move |&(a, b)| (first + r as u32, [a, b])))
        .map(|(round, seats)| Game { id: next(), stage, group, round, room: None, seats })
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
    let members = deal(pools, teams, schools);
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
    if tiers.len() < 2 || tiers.len() > ORDINALS.len() {
        return None;
    }

    let playoffs = next();
    let mut last = prelim_rounds;
    let mut groups = vec![];
    for (g, tier) in tiers.iter().enumerate() {
        let pairs: Vec<Pair> = (0..tier.len())
            .flat_map(|a| (a + 1..tier.len()).map(move |b| (a, b)))
            .filter(|(a, b)| tier[*a].0 != tier[*b].0)
            .collect();
        let rounds = fit(tier.len(), &pairs);
        last = last.max(prelim_rounds + rounds.len() as u32);
        games.extend(place(&rounds, playoffs, g, prelim_rounds + 1, next));
        groups.push(Group {
            name: format!("{} bracket", ORDINALS[g]),
            slots: tier.iter().map(|(pool, place)| Slot::Place { stage: prelims, group: *pool, place: place + 1 }).collect(),
            teams: None,
        });
    }
    let pool_groups = members
        .iter()
        .enumerate()
        .map(|(i, pool)| Group {
            name: format!("Pool {}", (b'A' + i as u8) as char),
            slots: pool.iter().map(|t| Slot::Team { team: *t }).collect(),
            teams: Some(pool.clone()),
        })
        .collect();
    Some(Built {
        stages: vec![
            Stage { id: prelims, name: "Prelims".into(), groups: pool_groups, ledger: Ledger::Fresh, rounds: (1, prelim_rounds) },
            Stage { id: playoffs, name: "Playoffs".into(), groups, ledger: Ledger::CarryOver, rounds: (prelim_rounds + 1, last) },
        ],
        games,
    })
}

/// Deal seeds back and forth across the pools, then swap within a row where that keeps a school's teams apart.
fn deal(pools: usize, teams: &[TeamId], schools: &[String]) -> Vec<Vec<TeamId>> {
    let mut seats: Vec<Vec<usize>> = vec![vec![]; pools];
    for (row, chunk) in (0..teams.len()).collect::<Vec<_>>().chunks(pools).enumerate() {
        let mut order: Vec<usize> = (0..pools).collect();
        if row % 2 == 1 {
            order.reverse();
        }
        let mut left: Vec<usize> = chunk.to_vec();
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

/// Give every game a room, keeping each group's games next to each other. `None` if there are too few.
pub fn give_rooms(games: &mut [Game], rooms: &[Room]) -> Option<()> {
    let last = games.iter().map(|g| g.round).max().unwrap_or(0);
    for round in 1..=last {
        for (i, game) in games.iter_mut().filter(|g| g.round == round).enumerate() {
            game.room = Some(rooms.get(i)?.id);
        }
    }
    Some(())
}
