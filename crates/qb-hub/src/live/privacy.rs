//! What must never reach a public page.
//!
//! Every private place in a tournament, and in what its rooms are doing, is filled with one marker. A page is then
//! published with each choice the director has, and the marker may not be in anything that is sent.

use std::collections::{BTreeMap, BTreeSet};

use qb_engine::desk::{Can, Condition, Desk, Fees, Job, Kind, Person, Post, Presence, School, Task, Thing, When};
use qb_engine::history::{Actor, History};
use qb_engine::plan::Shape;
use qb_engine::view::{run, LiveCall, LiveDevice, LiveGame, LiveMessage, NextStep};

use super::tests::{copy_that_answers, two_divisions};
use super::*;

const SECRET: &str = "QBSHEET-PRIVATE-DO-NOT-PUBLISH-8f3a1c";
/// Published only if the director shows players.
const PLAYERS: [&str; 2] = ["Dana Cruz", "Lee Park"];

/// A new field in any of these stops this from compiling. Decide whether it may be public. If it may not, fill it in
/// [`seed`], so that it is watched.
#[allow(dead_code)]
fn every_field_is_accounted_for(t: Tournament, team: Team, player: Player, details: Details, result: GameResult, live: Live, desk: Desk) {
    let Tournament {
        name: _, rules: _, teams: _, rooms: _, rounds_wanted: _, plan: _, stages: _, games: _, breaks: _, started: _, results: _,
        held: _, protests: _, settled: _, ties: _, swaps: _, arranged: _, begun: _, strays: _, placed: _, again: _,
        gone_rooms: _, packets: _, spare_packets: _, read: _, came_late: _, fixes: _, times: _, tie_order: _, details: _,
        desk: _, awards: _, divisions: _, next_id: _,
    } = t;
    let Team { id: _, name: _, school: _, players: _, dropped: _, tags: _, division: _ } = team;
    let Player { name: _, grade: _, tags: _ } = player;
    let Details { date: _, place: _, question_set: _ } = details;
    let GameResult { points: _, outcome: _, source: _, tossups: _, qbj: _ } = result;
    let Live { games: _, devices: _, notices: _, calls: _, messages: _, began: _ } = live;
    let Desk { staff: _, posts: _, things: _, arrived: _, schools: _, fees: _, tasks: _ } = desk;
}

fn go(h: &mut History, command: Command) {
    let record = h.prepare(&command, Actor::Director, 0).unwrap_or_else(|e| panic!("{command:?}: {}", e.message)).unwrap();
    h.commit(record);
}

fn play(h: &mut History, game: GameId) {
    let [a, b] = h.state().sides(h.state().game(game).unwrap()).unwrap();
    let points = if a < b { [300, 200] } else { [200, 300] };
    go(h, Command::EnterResult { game, points, outcome: Outcome::Played, sheet: None, settles: false, force: false });
}

/// Eight teams in two pools, and then brackets.
fn pools() -> History {
    let mut h = History::default();
    let names = ('A'..='H').map(|x| format!("Team {x}")).collect::<Vec<_>>().join("\n");
    go(&mut h, Command::AddTeams { text: names, division: None, force: false });
    go(&mut h, Command::SetRoomCount { count: 4 });
    go(&mut h, Command::ChoosePlan { division: None, shape: Shape::Pools { pools: 2, per_tier: 2 }, force: false });
    h
}

/// The third round is being played, and nobody knows the brackets yet.
fn mid_morning() -> Tournament {
    let mut h = pools();
    for round in 1..=3 {
        go(&mut h, Command::StartRound { round });
        let games: Vec<GameId> = h.state().games.iter().filter(|g| g.round == round).map(|g| g.id).collect();
        for game in games.into_iter().skip(usize::from(round == 3)) {
            play(&mut h, game);
        }
    }
    h.state().clone()
}

/// The brackets are chosen, and the first of their rounds has not started.
fn brackets_chosen() -> Tournament {
    let mut h = pools();
    for round in 1..=3 {
        go(&mut h, Command::StartRound { round });
        let games: Vec<GameId> = h.state().games.iter().filter(|g| g.round == round).map(|g| g.id).collect();
        games.into_iter().for_each(|game| play(&mut h, game));
    }
    while let Some(step) = run(h.state(), &Live::default(), None).decisions.first().map(|d| d.step.clone()) {
        let answer = match step {
            NextStep::SettleTie { stage, group, teams, .. } => Command::BreakTie { stage, group, order: teams.iter().map(|x| x.team).collect() },
            NextStep::ConfirmBrackets { stage, groups, .. } => {
                Command::ConfirmBrackets { stage, groups: groups.iter().map(|g| g.seats.iter().map(|s| s.team).collect()).collect() }
            }
            NextStep::StartRound { .. } => break,
        };
        go(&mut h, answer);
    }
    h.state().clone()
}

/// Put the marker in every private place, and say what the rooms are doing.
fn seed(t: &mut Tournament) -> Live {
    let s = || SECRET.to_string();
    let side = |player: &str| {
        json!({
            "team": { "name": SECRET }, "notes": SECRET, "bonuses_heard": 8, "bonus_points": 130,
            "match_players": [{
                "player": { "name": player, "year": SECRET, "notes": SECRET }, "tossups_heard": 20, "notes": SECRET,
                "answer_counts": [{ "number": 8, "answer": { "value": 10 } }],
            }],
        })
    };
    let qbj = json!({
        "tossups_read": 20, "moderator": SECRET, "scorekeeper": SECRET, "notes": SECRET, "location": SECRET, "packets": SECRET,
        "serial": SECRET, "match_teams": [side(PLAYERS[0]), side(PLAYERS[1])],
    });

    for team in &mut t.teams {
        team.tags = vec![Tag::SmallSchool];
        team.players = PLAYERS.iter().map(|name| Player { name: (*name).into(), grade: s(), tags: vec![Tag::JuniorVarsity] }).collect();
    }
    for result in t.results.values_mut() {
        result.source = Source::Room { log: s() };
        result.tossups = Some(20);
        result.qbj = Some(qbj.clone());
    }
    // Stages whose teams nobody has chosen. What they are called can give away who is in them.
    let started = t.started.clone();
    for stage in t.stages.iter_mut().filter(|x| !started.iter().any(|r| (x.rounds.0..=x.rounds.1).contains(r))) {
        if stage.groups.iter().any(|g| g.teams.is_none()) {
            stage.name = s();
            stage.groups.iter_mut().for_each(|g| g.name = s());
        }
    }

    let (team, room, game) = (t.teams[0].id, t.rooms[0].id, t.games[0].id);
    let teams = [team, t.teams[1].id];
    let result = GameResult { points: [10, 0], outcome: Outcome::Played, source: Source::Room { log: s() }, tossups: Some(20), qbj: Some(qbj.clone()) };
    let protest = Protest { question: 3, team: Some(0), about: s(), text: s() };
    t.details = Details { date: "2026-07-04".into(), place: "Greenwood High".into(), question_set: s() };
    t.packets = vec![s(); 8];
    t.spare_packets = vec![s()];
    for division in &mut t.divisions {
        division.packets = vec![s(); 8];
    }
    t.read = t.games.iter().map(|g| (g.id, Reading { packet: Some(s()), also: vec![s()], agreed: true })).collect();
    t.gone_rooms = vec![Room { id: 999, name: s(), closed: true }];
    t.held = vec![Held { game, reason: HoldReason::Protest, result: result.clone(), protest: true, protests: vec![protest.clone()] }];
    t.protests = BTreeMap::from([(game, BTreeMap::from([(s(), vec![protest.clone()])]))]);
    t.settled = BTreeMap::from([(game, vec![protest.clone()])]);
    t.swaps = vec![PlaceSwap { teams, reason: s() }];
    t.strays = vec![Stray { log: s(), teams: Some(teams), names: [s(), s()], protest: true, protests: vec![protest], result }];
    t.placed = BTreeMap::from([(s(), game)]);
    t.fixes = vec![NameFix { team, from: s(), to: PLAYERS[0].into() }];
    let person = Person { id: 1, name: s(), phone: s(), school: s(), can: Can::Both, job: s(), state: Presence::Here };
    let school = School { contact: s(), phone: s(), paid: 100, change: -5, why: s() };
    t.desk = Desk {
        staff: vec![person],
        posts: vec![Post { room, job: Job::Moderator, from: 1, person: Some(1) }],
        things: vec![Thing { id: 1, kind: Kind::Device, name: s(), from: s(), room: Some(room), state: Condition::Works }],
        arrived: BTreeSet::from([team]),
        schools: BTreeMap::from([(s(), school.clone()), (t.teams[0].school.clone(), school)]),
        fees: Fees::default(),
        tasks: Some(vec![Task { when: When::Before, text: s(), done: false }]),
    };

    let under_way = t.games.iter().filter(|g| t.started.contains(&g.round) && !t.results.contains_key(&g.id));
    Live {
        games: under_way.map(|g| (g.id, LiveGame { points: [45, -5], question: 6 })).collect(),
        devices: vec![LiveDevice { id: s(), name: s(), room, connected: true, last_heard: Some(1), waiting: true, number: Some(s()), who: Some(s()) }],
        notices: vec![s()],
        calls: vec![LiveCall { room, reason: s(), packet: true, game: Some(game), at: 1, coming: true, who: Some(s()), ruling: true }],
        messages: vec![LiveMessage { at: 1, text: s(), room: None, seen: BTreeSet::new() }],
        began: BTreeMap::from([(1, 1_000)]),
    }
}

/// The body of everything that a new page is sent, with the marker as the page's password.
fn sent(t: &Tournament, live: &Live, shows: &Shows) -> String {
    let (mut to, said) = copy_that_answers(&["200 OK"; 2]);
    to.credential = SECRET.into();
    let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    assert_eq!(runtime.block_on(publish(&to, &public(t, live, shows), &mut Page::default())), LiveStatus::On);
    let body = |_| {
        let request = said.recv_timeout(Duration::from_secs(20)).unwrap();
        let (head, body) = request.split_once("\r\n\r\n").unwrap();
        assert!(head.contains(SECRET), "the password goes with the request, not in it: {head}");
        body.to_owned()
    };
    // The box scores, and then the page.
    (0..2).map(body).collect()
}

#[test]
fn no_choice_of_what_to_show_publishes_anything_private() {
    for mut t in [mid_morning(), brackets_chosen(), two_divisions()] {
        let live = seed(&mut t);
        for choice in 0..8 {
            let [ahead, players, over] = [1, 2, 4].map(|bit| choice & bit != 0);
            let mut shows = Shows { ahead, players, over: over.then_some(t.started.len()), notes: vec![] };
            shows.change(LiveChange::Say { text: "Lunch is ready".into() }, &t, 1).unwrap();
            // Said by mistake, and taken back.
            shows.change(LiveChange::Say { text: SECRET.into() }, &t, 2).unwrap();
            shows.change(LiveChange::TakeBack { at: 2 }, &t, 3).unwrap();
            let sent = sent(&t, &live, &shows);
            let chose = format!("ahead {ahead}, players {players}, over {over}");
            if let Some(at) = sent.find(SECRET) {
                let around: String = sent[..at].chars().rev().take(200).collect::<Vec<_>>().into_iter().rev().collect();
                panic!("{chose}: something private follows {around}");
            }
            for tag in ["small-school", "junior-varsity"] {
                assert!(!sent.contains(tag), "{chose}: {tag}");
            }
            assert!(PLAYERS.iter().all(|name| sent.contains(name) == players), "{chose}");
            assert!(sent.contains("Lunch is ready") && sent.contains("Greenwood High"), "{chose}");
        }
    }
}

#[test]
fn a_stage_that_has_not_started_is_private_until_the_director_shows_it() {
    let mut t = brackets_chosen();
    let first = t.stages[1].rounds.0;
    assert_eq!((t.stages[1].name.as_str(), t.started.contains(&first)), ("Playoffs", false));
    t.breaks = vec![Break { after_round: first, name: "Dinner".into(), minutes: 30 }];
    let page = |ahead| sections(&public(&t, &Live::default(), &Shows { ahead, ..Shows::default() }), "p", &TimeZone::UTC);
    let hidden = json!(page(false)).to_string();
    for private in ["Playoffs", "Dinner", &format!("round-{first}")] {
        assert!(!hidden.contains(private), "{private}");
    }
    let shown = page(true);
    assert!(json!(shown).to_string().contains("Playoffs") && json!(shown).to_string().contains("Dinner"));
    // Standings wait for the stage to start, whatever the director chose.
    assert!(!shown["standings"].to_string().contains("Playoffs"));
}

#[test]
fn a_page_that_is_off_is_sent_nothing_but_the_order_to_hide_it() {
    let (mut t, live) = (mid_morning(), Live::default());
    seed(&mut t);
    let (to, said) = copy_that_answers(&["200 OK"]);
    let public = Arc::new(public(&t, &live, &Shows::default()));
    let (feed, to_serve) = watch::channel(Feed { public, hide: Some(to), ..Feed::default() });
    start(to_serve, |_| {}).unwrap();
    let request = said.recv_timeout(Duration::from_secs(20)).unwrap();
    assert!(request.starts_with("POST /qblive/v1/manage/tournaments/p/unpublish"), "{request}");
    assert_eq!(request.split_once("\r\n\r\n").unwrap().1, "{}");
    drop(feed);
}
