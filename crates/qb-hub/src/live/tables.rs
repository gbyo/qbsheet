//! The tables on a Live page: the standings, the stats, and the box score of each finished game.
//!
//! They are made column by column, so a figure that is added to a report later stays private until someone puts it
//! here. Names and rounding are those of Director's own reports, so that a phone and the wall agree.

use std::collections::BTreeMap;

use qb_engine::view::{PlayerWinner, TeamWinner, BestList, BestRow, GameReport, PlayerGame, PlayerReport, ReportView, RoundReport, SideReport, TeamLine};
use qb_engine::{Division, StageId};
use serde_json::{json, Value};

use super::player_id;

/// The most that QBLive takes.
const MAX_ROWS: usize = 2048;
pub const MAX_TABLES: usize = 256;
/// The most that a copy from before release 4 takes.
pub const MAX_TABLES_BEFORE: usize = 64;

/// What a column is called, what that stands for, and how to fill it in.
struct Column<'a, T> {
    id: String,
    label: String,
    kind: &'static str,
    about: String,
    cell: Box<dyn Fn(&T) -> Value + 'a>,
}

fn column<'a, T>(id: &str, label: &str, kind: &'static str, about: &str, cell: impl Fn(&T) -> Value + 'a) -> Column<'a, T> {
    Column { id: id.into(), label: label.into(), kind, about: about.into(), cell: Box::new(cell) }
}

/// Which games a table covers: an id for it, and what people call it.
type Scope<'a> = (&'a str, &'a str);
const OVERALL: Scope<'static> = ("overall", "Overall");

/// `who` gives each row its id, and says which team or player it is about.
fn table<T>(id: &str, title: &str, (scope, label): Scope, columns: &[Column<T>], rows: &[T], who: impl Fn(&T) -> Value) -> Value {
    let heads: Vec<Value> = columns
        .iter()
        .map(|c| {
            let side = if matches!(c.kind, "team" | "player" | "text") { "leading" } else { "trailing" };
            json!({ "id": c.id, "label": c.label, "kind": c.kind, "alignment": side, "description": c.about })
        })
        .collect();
    let rows: Vec<Value> = rows
        .iter()
        .take(MAX_ROWS)
        .map(|row| {
            let mut made = who(row);
            made["cells"] = columns.iter().map(|c| (c.cell)(row)).collect();
            made
        })
        .collect();
    json!({ "id": id, "title": title, "scope": scope, "scopeLabel": label, "columns": heads, "rows": rows })
}

// Whole numbers and names go without a `display`, which is only needed where the page could word a value differently.
fn whole(n: impl Into<i64>) -> Value {
    json!({ "value": n.into() })
}
fn text(s: &str) -> Value {
    json!({ "value": s })
}
fn entity(name: &str, id: &str) -> Value {
    json!({ "value": name, "entityId": id })
}
fn worded(x: Option<f64>, places: i32, word: impl Fn(f64) -> String) -> Value {
    let Some(x) = x else { return json!({ "value": null, "display": "–" }) };
    let unit = 10f64.powi(places);
    json!({ "value": (x * unit).round() / unit, "display": word(x) })
}
fn rate(x: Option<f64>, places: i32) -> Value {
    let shown = places as usize;
    worded(x, places, |x| format!("{x:.shown$}"))
}
fn percent(x: Option<f64>) -> Value {
    worded(x.map(|x| x * 100.0), 1, |x| format!("{x:.1}%"))
}
/// ".750", the way records are written in standings.
fn won(x: Option<f64>) -> Value {
    worded(x, 3, |x| format!("{x:.3}").trim_start_matches('0').into())
}

fn team_id(team: impl std::fmt::Display) -> String {
    format!("team-{team}")
}

/// "division-2", which a page finds in its list of divisions.
pub fn division_id(division: impl std::fmt::Display) -> String {
    format!("division-{division}")
}

/// Say which division tables are about. Its id goes before theirs, and its name before the label of the games they
/// cover, so that a page that knows nothing of divisions keeps them apart too.
pub fn of_division(mut tables: Vec<Value>, division: Option<&Division>) -> Vec<Value> {
    let Some(d) = division else { return tables };
    let id = division_id(d.id);
    for table in &mut tables {
        for (key, before) in [("id", format!("{id}/")), ("scope", format!("{id}/")), ("scopeLabel", format!("{}: ", d.name))] {
            table[key] = format!("{before}{}", table[key].as_str().unwrap_or_default()).into();
        }
        table["divisionId"] = id.clone().into();
    }
    tables
}

/// No more tables than a page takes. The records of one part of the day go first, and what covers the whole day last.
pub fn fit(tables: &mut Vec<Value>, most: usize) {
    for kind in ["bests-phase:", "bests-", "rounds-phase:", "players-phase:", "teams-phase:", ""] {
        while tables.len() > most {
            let Some(at) = tables.iter().rposition(|t| t["id"].as_str().is_some_and(|id| id.contains(kind))) else { break };
            tables.remove(at);
        }
    }
}

/// A column for each value a tossup can have.
fn answers<'a, T: 'a>(report: &ReportView, counts: impl Fn(&T) -> &[u32] + Copy + 'a) -> Vec<Column<'a, T>> {
    let rules = &report.rules;
    let name = |v: i32| match v {
        _ if Some(v) == rules.power => "Powers",
        _ if Some(v) == rules.neg => "Negs",
        _ if v > rules.tossup => "Superpowers",
        _ => "Tossups",
    };
    let one = |(i, v): (usize, &i32)| {
        let label = v.to_string().replace('-', "−");
        column(&format!("value-{v}"), &label, "integer", &format!("{} ({label} points)", name(*v)), move |row: &T| {
            whole(counts(row).get(i).copied().unwrap_or(0))
        })
    };
    report.values.iter().enumerate().map(one).collect()
}

/// A column for each part of the game that is not tossups, or one for lightning rounds.
fn extras<'a, T: 'a>(report: &ReportView, how: &str, all: impl Fn(&T) -> Value + 'a, one: impl Fn(&T, usize) -> Value + Copy + 'a) -> Vec<Column<'a, T>> {
    if report.parts.is_empty() {
        let lightning = report.rules.lightning.then(|| column("lightning", "Ltg", "decimal", &format!("Lightning {how}"), all));
        return lightning.into_iter().collect();
    }
    let part = |(i, name): (usize, &String)| column(&format!("part-{i}"), name, "decimal", &format!("{name} {how}"), move |row: &T| one(row, i));
    report.parts.iter().enumerate().map(part).collect()
}

/// A team's place, and its totals.
type Ranked<'a> = (usize, &'a TeamLine);

fn about_team(row: &Ranked) -> Value {
    let id = team_id(row.1.team);
    json!({ "id": id, "teamId": id })
}
fn record(l: &TeamLine) -> String {
    if l.ties > 0 { format!("{}–{}–{}", l.wins, l.losses, l.ties) } else { format!("{}–{}", l.wins, l.losses) }
}
/// Whether any room sent more than a score. Without that, the rest of the figures are not known.
fn boxed<'a>(lines: impl IntoIterator<Item = &'a TeamLine>) -> bool {
    lines.into_iter().any(|l| l.bonuses_heard > 0 || l.counts.iter().any(|n| *n > 0))
}

fn team_and_record<'a>() -> Vec<Column<'a, Ranked<'a>>> {
    vec![
        column("team", "Team", "team", "Team", |r: &Ranked| entity(&r.1.name, &team_id(r.1.team))),
        column("record", "W–L", "record", "Wins and losses", |r: &Ranked| text(&record(r.1))),
    ]
}
fn scoring<'a>() -> Vec<Column<'a, Ranked<'a>>> {
    vec![
        column("ppg", "PPG", "decimal", "Points per game", |r: &Ranked| rate(r.1.points_per_game, 1)),
        column("papg", "PAPG", "decimal", "Points against per game", |r: &Ranked| rate(r.1.against_per_game, 1)),
    ]
}
fn per_bonus<'a>() -> Column<'a, Ranked<'a>> {
    column("ppb", "PPB", "decimal", "Points per bonus", |r: &Ranked| rate(r.1.per_bonus, 2))
}

/// One for each group, the latest stage first. Those of a stage that has not begun may still be secret.
pub fn standings(report: &ReportView, begun: &dyn Fn(StageId) -> bool) -> Vec<Value> {
    let mut columns = vec![column("rank", "#", "rank", "Place", |r: &Ranked| whole(r.0 as i64))];
    columns.extend(team_and_record());
    columns.extend(scoring());
    if report.rules.bonuses && boxed(report.teams.iter().map(|t| &t.line)) {
        columns.push(per_bonus());
    }
    let mut made = vec![];
    for (s, stage) in report.stages.iter().enumerate().filter(|(_, s)| begun(s.stage)) {
        for (g, group) in stage.groups.iter().enumerate() {
            let title = if stage.groups.len() > 1 { format!("{}: {}", stage.name, group.name) } else { stage.name.clone() };
            let rows: Vec<Ranked> = group.rows.iter().map(|r| (r.rank, &r.line)).collect();
            made.push(table(&format!("standings-{s}-{g}"), &title, (&format!("pool:{s}-{g}"), &title), &columns, &rows, about_team));
        }
    }
    // Before the end, the places of teams in different groups would give away who meets whom next.
    // Places the director traded show only here, so one group needs this table too.
    if report.finished && (made.len() > 1 || !report.swaps.is_empty()) {
        let rows: Vec<Ranked> = report.teams.iter().map(|t| (t.rank, &t.line)).collect();
        made.insert(0, table("standings-final", "Final", ("overall", "Final"), &columns, &rows, about_team));
    }
    made
}

/// Everything there is to know about the teams, players and rounds, for the whole day and for each part of it.
///
/// How each question went is left out: other tournaments may still have to play the same questions. The awards are
/// there once the results are final.
pub fn stats(report: &ReportView, players: bool, over: bool) -> Vec<Value> {
    if report.games.is_empty() {
        return vec![];
    }
    let mut made = vec![];
    let mut add = |scope: Scope, teams: Vec<&TeamLine>, named: &[PlayerReport], rounds: Vec<&RoundReport>, bests: &[BestList]| {
        made.push(team_stats(report, scope, teams));
        if players && !named.is_empty() {
            made.push(player_stats(report, scope, named));
        }
        if rounds.iter().any(|r| r.conversion.is_some()) {
            made.push(round_stats(report, scope, &rounds));
        }
        for (i, list) in bests.iter().enumerate().filter(|(_, b)| players || !b.names_players) {
            let columns = [
                column("value", "Best", "integer", "", |r: &BestRow| text(&r.value)),
                column("who", "By", "text", "", |r: &BestRow| text(&r.who)),
                column("detail", "Game", "text", "", |r: &BestRow| text(&r.detail)),
            ];
            let row = |r: &BestRow| json!({ "id": format!("{}-{}-{}", r.game, r.who, r.value) });
            made.push(table(&format!("bests-{}-{i}", scope.0), &list.title, scope, &columns, &list.rows, row));
        }
    };
    add(
        OVERALL,
        report.teams.iter().map(|t| &t.line).collect(),
        &report.players,
        report.rounds.iter().chain(&report.overall).collect(),
        &report.bests,
    );
    for (i, part) in report.sections.iter().enumerate() {
        let rounds = report.rounds.iter().filter(|r| part.stages.contains(&r.stage)).chain(&part.overall);
        add((&format!("phase:{i}"), &part.name), part.teams.iter().map(|t| &t.line).collect(), &part.players, rounds.collect(), &part.bests);
    }
    if over {
        made.extend(awards(report, players));
    }
    made
}

fn awards(report: &ReportView, players: bool) -> Vec<Value> {
    const SCOPE: Scope = ("awards", "Awards");
    let teams = [
        column("rank", "#", "rank", "Place", |t: &TeamWinner| whole(t.rank as i64)),
        column("team", "Team", "team", "Team", |t: &TeamWinner| entity(&t.name, &team_id(t.team))),
        column("record", "W–L", "record", "Wins and losses", |t: &TeamWinner| {
            text(&if t.ties > 0 { format!("{}–{}–{}", t.wins, t.losses, t.ties) } else { format!("{}–{}", t.wins, t.losses) })
        }),
    ];
    let (short, long) = per_tossups(report);
    let named = [
        column("rank", "#", "rank", "Place", |p: &PlayerWinner| whole(p.rank as i64)),
        column("player", "Player", "player", "Player", |p: &PlayerWinner| entity(&p.name, &player_id(p.team, &p.name))),
        column("team", "Team", "team", "Team", |p: &PlayerWinner| entity(&p.team_name, &team_id(p.team))),
        column("rate", &short, "decimal", &long, |p: &PlayerWinner| rate(p.per_regulation, 2)),
    ];
    let mut made = vec![];
    for (i, a) in report.awards.teams.iter().enumerate() {
        made.push(table(&format!("awards-teams-{i}"), &a.title, SCOPE, &teams, &a.rows, |t| {
            let id = team_id(t.team);
            json!({ "id": id, "teamId": id })
        }));
    }
    for (i, a) in report.awards.players.iter().enumerate().filter(|(_, a)| players && !a.rows.is_empty()) {
        made.push(table(&format!("awards-players-{i}"), &a.title, SCOPE, &named, &a.rows, |p| {
            let id = player_id(p.team, &p.name);
            json!({ "id": id, "playerId": id, "teamId": team_id(p.team) })
        }));
    }
    made
}

/// The best record first, then most points per game. Places are for the standings to give.
fn team_stats(report: &ReportView, scope: Scope, mut lines: Vec<&TeamLine>) -> Value {
    let measure = |l: &TeamLine| (l.win_rate.unwrap_or(-1.0), l.points_per_game.unwrap_or(f64::MIN));
    lines.sort_by(|a, b| {
        let (a, b) = (measure(a), measure(b));
        b.0.total_cmp(&a.0).then(b.1.total_cmp(&a.1))
    });
    let rules = &report.rules;
    let mut columns = team_and_record();
    columns.push(column("pct", "Pct", "decimal", "Share of games won", |r: &Ranked| won(r.1.win_rate)));
    columns.extend(scoring());
    columns.push(column("margin", "Mrg", "decimal", "Average margin", |r: &Ranked| {
        rate(r.1.points_per_game.zip(r.1.against_per_game).map(|(ours, theirs)| ours - theirs), 1)
    }));
    if boxed(lines.iter().copied()) {
        columns.extend(answers(report, |r: &Ranked| &r.1.counts));
        columns.push(column("heard", "TUH", "integer", "Tossups heard", |r: &Ranked| whole(r.1.heard)));
        let (short, long) = per_tossups(report);
        columns.push(column("rate", &short, "decimal", &format!("{long}, without overtime"), |r: &Ranked| rate(r.1.per_regulation, 1)));
        if rules.bonuses {
            columns.push(column("bonuses", "BHrd", "integer", "Bonuses heard", |r: &Ranked| whole(r.1.bonuses_heard)));
            columns.push(column("bonus-points", "BPts", "integer", "Bonus points", |r: &Ranked| whole(r.1.bonus_points)));
            columns.push(per_bonus());
        }
        if rules.bouncebacks {
            columns.push(column("bouncebacks", "BB%", "percentage", "Share of the other team’s missed bonus parts answered", |r: &Ranked| percent(r.1.bounceback_rate)));
        }
        columns.extend(extras(
            report,
            "points per game",
            |r: &Ranked| rate(r.1.lightning_per_game, 1),
            |r: &Ranked, i| rate(r.1.parts.get(i).copied().flatten(), 1),
        ));
    }
    let rows: Vec<Ranked> = lines.into_iter().map(|l| (0, l)).collect();
    table(&format!("teams-{}", scope.0), "Teams", scope, &columns, &rows, about_team)
}

/// "PP20TUH", and what that stands for.
fn per_tossups(report: &ReportView) -> (String, String) {
    let n = report.rules.tossups;
    (format!("PP{n}TUH"), format!("Points per {n} tossups heard"))
}

/// Best scoring rate first, as in Director's reports. No grades, and nothing else about anyone.
fn player_stats(report: &ReportView, scope: Scope, players: &[PlayerReport]) -> Value {
    let (short, long) = per_tossups(report);
    let mut columns = vec![
        column("rank", "#", "rank", "Place", |p: &PlayerReport| whole(p.rank as i64)),
        column("player", "Player", "player", "Player", |p: &PlayerReport| entity(&p.name, &player_id(p.team, &p.name))),
        column("team", "Team", "team", "Team", |p: &PlayerReport| entity(&p.team_name, &team_id(p.team))),
        column("games", "GP", "decimal", "Games played, counting part of a game as part", |p: &PlayerReport| {
            worded(Some(p.games), 2, |x| ((x * 100.0).round() / 100.0).to_string())
        }),
    ];
    columns.extend(answers(report, |p: &PlayerReport| &p.counts));
    columns.extend([
        column("heard", "TUH", "integer", "Tossups heard", |p: &PlayerReport| whole(p.heard)),
        column("points", "Pts", "integer", "Tossup points", |p: &PlayerReport| whole(p.points)),
        column("ppg", "PPG", "decimal", "Points per game", |p: &PlayerReport| rate(p.points_per_game, 2)),
        column("rate", &short, "decimal", &long, |p: &PlayerReport| rate(p.per_regulation, 2)),
        column("share", "Team%", "percentage", "Share of the team’s tossup points", |p: &PlayerReport| percent(p.share)),
    ]);
    table(&format!("players-{}", scope.0), "Players", scope, &columns, players, |p| {
        let id = player_id(p.team, &p.name);
        json!({ "id": id, "playerId": id, "teamId": team_id(p.team) })
    })
}

/// How each round's questions played. The packet's name stays private.
fn round_stats(report: &ReportView, scope: Scope, rounds: &[&RoundReport]) -> Value {
    type R<'a> = &'a RoundReport;
    let (rules, n) = (&report.rules, report.rules.tossups);
    let mut columns = vec![
        column("round", "Round", "text", "", |r: &R| if r.round == 0 { text("All") } else { text(&r.round.to_string()) }),
        column("games", "Games", "integer", "Games finished", |r: &R| whole(r.games)),
        column("ppg", "PPG", "decimal", "Points per team in each game", |r: &R| rate(r.points_per_team, 1)),
    ];
    if rules.power.is_some() {
        columns.push(column("powers", "Pwr%", "percentage", "Share of tossups powered", |r: &R| percent(r.power_rate)));
    }
    columns.push(column("conversion", "Conv%", "percentage", "Share of tossups answered correctly", |r: &R| percent(r.conversion)));
    if rules.neg.is_some() {
        let long = format!("Negs by each team per {n} tossups");
        columns.push(column("negs", &format!("Neg/{n}"), "decimal", &long, |r: &R| rate(r.negs_per_regulation, 2)));
    }
    if rules.bonuses {
        columns.push(column("ppb", "PPB", "decimal", "Points per bonus", |r: &R| rate(r.per_bonus, 2)));
        columns.push(column("bonus-rate", "B%", "percentage", "Share of bonus points scored", |r: &R| percent(r.bonus_rate)));
    }
    if rules.bouncebacks {
        columns.push(column("bouncebacks", "BB%", "percentage", "Share of missed bonus parts bounced back", |r: &R| percent(r.bounceback_rate)));
    }
    if rules.lightning {
        columns.push(column("lightning", "Ltg", "decimal", "Lightning points per team", |r: &R| rate(r.lightning_per_team, 1)));
    }
    table(&format!("rounds-{}", scope.0), "Rounds", scope, &columns, rounds, |r| json!({ "id": format!("round-{}", r.round) }))
}

/// How each side got its points, for every finished game whose room sent that.
pub fn boxes(report: &ReportView, players: bool) -> BTreeMap<String, Value> {
    report.games.iter().filter(|g| g.detailed).map(|g| (format!("game-{}", g.id), game_box(report, g, players))).collect()
}

fn game_box(report: &ReportView, game: &GameReport, players: bool) -> Value {
    let rules = &report.rules;
    let mut columns = vec![
        column("team", "Team", "team", "Team", |s: &SideReport| entity(&s.name, &team_id(s.team))),
        column("points", "Pts", "score", "Points", |s: &SideReport| whole(s.points)),
    ];
    columns.extend(answers(report, |s: &SideReport| &s.counts));
    if rules.bonuses {
        columns.push(column("bonuses", "BHrd", "integer", "Bonuses heard", |s: &SideReport| whole(s.bonuses_heard)));
        columns.push(column("bonus-points", "BPts", "integer", "Bonus points", |s: &SideReport| whole(s.bonus_points)));
        columns.push(column("ppb", "PPB", "decimal", "Points per bonus", |s: &SideReport| rate(s.per_bonus, 2)));
    }
    if rules.bouncebacks {
        columns.push(column("bouncebacks", "BBPts", "integer", "Bounceback points", |s: &SideReport| whole(s.bounceback_points)));
    }
    columns.extend(extras(
        report,
        "points",
        |s: &SideReport| whole(s.lightning),
        |s: &SideReport, i| whole(s.parts.get(i).copied().unwrap_or(0)),
    ));
    let mut tables = vec![table("teams", "Teams", OVERALL, &columns, &game.sides, |s| {
        let id = team_id(s.team);
        json!({ "id": id, "teamId": id })
    })];
    for (i, side) in game.sides.iter().enumerate().filter(|(_, s)| players && !s.players.is_empty()) {
        let mut columns = vec![
            column("player", "Player", "player", "Player", |p: &PlayerGame| entity(&p.name, &player_id(side.team, &p.name))),
            column("heard", "TUH", "integer", "Tossups heard", |p: &PlayerGame| whole(p.heard)),
        ];
        columns.extend(answers(report, |p: &PlayerGame| &p.counts));
        columns.push(column("points", "Pts", "integer", "Tossup points", |p: &PlayerGame| whole(p.points)));
        tables.push(table(&format!("players-{i}"), &side.name, OVERALL, &columns, &side.players, |p| {
            let id = player_id(side.team, &p.name);
            json!({ "id": id, "playerId": id, "teamId": team_id(side.team) })
        }));
    }
    json!({ "gameId": format!("game-{}", game.id), "tossups": game.tossups, "overtime": game.overtime, "tables": tables })
}

#[cfg(test)]
mod tests {
    use qb_engine::history::Actor;
    use qb_engine::plan::Shape;
    use qb_engine::{Command, History, Outcome, PlaceSwap};

    use super::*;

    #[test]
    fn traded_places_reach_the_page_of_a_tournament_with_one_group() {
        let mut h = History::default();
        let go = |h: &mut History, c: Command| {
            let record = h.prepare(&c, Actor::Director, 0).unwrap().unwrap();
            h.commit(record);
        };
        go(&mut h, Command::AddTeams { text: "A\nB\nC".into(), division: None, force: false });
        go(&mut h, Command::ChoosePlan { division: None, shape: Shape::RoundRobin { legs: 1, last_game: false }, force: false });
        for g in h.state().games.clone() {
            let [a, b] = h.state().sides(&g).unwrap();
            let points = [500 - a as i32, 500 - b as i32];
            go(&mut h, Command::EnterResult { game: g.id, points, outcome: Outcome::Played, sheet: None, settles: false, force: true });
        }
        let ids = |h: &History| standings(&qb_engine::view::reports(h.state()), &|_| true).iter().map(|t| t["id"].clone()).collect::<Vec<_>>();
        assert_eq!(ids(&h), ["standings-0-0"]);
        let teams = [h.state().teams[0].id, h.state().teams[1].id];
        go(&mut h, Command::SetSwaps { swaps: vec![PlaceSwap { teams, reason: "Ineligible player".into() }] });
        assert_eq!(ids(&h), ["standings-final", "standings-0-0"]);
    }
}
