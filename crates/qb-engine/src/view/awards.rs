//! Who gets an award: the first few places, the top scorers, and the best team and player with each mark.

use serde::{Deserialize, Serialize};

use super::{PlayerReport, ReportSection, TeamReport};
use crate::model::*;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct AwardReport {
    pub settings: Awards,
    /// The first part of the day, when there is more than one. Player awards can be for that part alone.
    pub part: Option<String>,
    pub teams: Vec<TeamAward>,
    pub players: Vec<PlayerAward>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct TeamAward {
    pub title: String,
    pub rows: Vec<TeamWinner>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct TeamWinner {
    /// Its place among everyone, whichever list this is.
    pub rank: usize,
    pub shared: bool,
    pub team: TeamId,
    pub name: String,
    pub wins: u32,
    pub losses: u32,
    pub ties: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct PlayerAward {
    pub title: String,
    pub rows: Vec<PlayerWinner>,
    /// Would be on the list, but heard too few of their team's tossups.
    pub left_out: Vec<PlayerWinner>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct PlayerWinner {
    /// Among everyone who can be on this list. 0 for somebody who was left out.
    pub rank: usize,
    pub shared: bool,
    pub name: String,
    pub team: TeamId,
    pub team_name: String,
    /// Points for each full game's worth of tossups, which puts them in order.
    pub per_regulation: Option<f64>,
    /// The share of the team's tossups that this player heard, between 0 and 1.
    pub heard: Option<f64>,
}

const MARKS: [(Tag, &str); 4] = [
    (Tag::SmallSchool, "small school"),
    (Tag::JuniorVarsity, "JV"),
    (Tag::Undergraduate, "undergraduate"),
    (Tag::DivisionTwo, "Division II"),
];

/// `part` is the first part of the day, when there is more than one.
pub(super) fn awards(t: &Tournament, part: Option<String>, teams: &[TeamReport], players: &[PlayerReport], sections: &[ReportSection]) -> AwardReport {
    let settings = t.awards.clone();
    // Until the second part has games, the first part is all there is.
    let first = sections.first().filter(|_| settings.first_part && part.is_some());
    let (from_teams, from) = first.map_or((teams, players), |s| (&s.teams[..], &s.players[..]));
    let heard = |p: &PlayerReport| {
        let all = from_teams.iter().find(|x| x.line.team == p.team).map_or(0, |x| x.line.heard);
        (all > 0).then(|| f64::from(p.heard) / f64::from(all))
    };
    let enough = |p: &PlayerReport| heard(p).is_none_or(|share| share * 100.0 + 1e-9 >= f64::from(settings.least_heard));

    let mut made = AwardReport { settings: settings.clone(), part, teams: vec![], players: vec![] };
    let mut add_teams = |title: String, most: usize, able: &dyn Fn(&TeamReport) -> bool| {
        let able: Vec<&TeamReport> = teams.iter().filter(|x| able(x)).collect();
        // Everyone level with the last of them is on the list too.
        let last = most.checked_sub(1).and_then(|n| able.get(n).or(able.last())).map_or(0, |x| x.rank);
        let rows: Vec<TeamWinner> = able.iter().filter(|x| x.rank <= last).map(|x| team(x)).collect();
        if !rows.is_empty() {
            made.teams.push(TeamAward { title, rows });
        }
    };
    add_teams("Top teams".into(), settings.teams as usize, &|_| true);
    for (tag, name) in MARKS {
        add_teams(format!("Top {name} team"), 1, &|x| x.line.tags.contains(&tag));
    }

    let mut add_players = |title: String, most: usize, able: &dyn Fn(&PlayerReport) -> bool| {
        let rate = |p: &PlayerReport| p.per_regulation.unwrap_or(f64::MIN);
        let able: Vec<&PlayerReport> = from.iter().filter(|p| p.points > 0 && able(p)).collect();
        let (can, cannot): (Vec<&PlayerReport>, Vec<&PlayerReport>) = able.into_iter().partition(|p| enough(p));
        let ahead = |p: &PlayerReport| can.iter().filter(|x| rate(x) > rate(p)).count();
        let row = |p: &PlayerReport, rank: usize, shared: bool| PlayerWinner {
            rank,
            shared,
            name: p.name.clone(),
            team: p.team,
            team_name: p.team_name.clone(),
            per_regulation: p.per_regulation,
            heard: heard(p),
        };
        let level = |p: &PlayerReport| can.iter().filter(|x| rate(x) == rate(p)).count() > 1;
        let rows: Vec<PlayerWinner> = can.iter().filter(|p| ahead(p) < most).map(|p| row(p, ahead(p) + 1, level(p))).collect();
        let left_out: Vec<PlayerWinner> = cannot.iter().filter(|p| ahead(p) < most).map(|p| row(p, 0, false)).collect();
        if !rows.is_empty() || !left_out.is_empty() {
            made.players.push(PlayerAward { title, rows, left_out });
        }
    };
    add_players("Top scorers".into(), settings.players as usize, &|_| true);
    for (tag, name) in MARKS {
        // A mark on a team is about everyone on it. Only some marks can be given to one player.
        let team = |p: &PlayerReport| t.team(p.team).is_some_and(|x| x.tags.contains(&tag));
        add_players(format!("Top {name} scorer"), 1, &|p| p.tags.contains(&tag) || team(p));
    }
    made
}

fn team(x: &TeamReport) -> TeamWinner {
    let l = &x.line;
    TeamWinner { rank: x.rank, shared: x.shared, team: l.team, name: l.name.clone(), wins: l.wins, losses: l.losses, ties: l.ties }
}
