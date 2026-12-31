# Divisions and awards: plan

Status, 2026-12-31: a plan. Nothing here is built. It comes from reading the code at `2981c24d` on
`director-v2-live-stats`; none of it has been tried. Line numbers are left out because they move. Search for the names.

**Goal.** One tournament can hold several fields that never play each other, such as Varsity and JV. Each has its own
teams, format, packets, standings, statistics and champion. They share the building: rooms, staff, round times, check-in
and one Live page. Separately, Director makes the list of awards.

## Why

- [NAQT's schedule](https://www.naqt.com/schedule/) lists tournaments with Varsity, JV and Middle School divisions,
  some reading different question sets.
- NAQT's [qualifying rules](https://www.naqt.com/hsnct/qualification.jsp) cover a field split into Varsity and JV that
  do not play each other.
- [Michigan's state championship](https://hsquizbowl.org/forums/viewtopic.php?t=28667) gives individual awards in each
  division, to players who heard at least 75% of their team's tossups.

These came from search results. Both sites refuse automated reading, so check them by hand before quoting them.

**Words.** Older YellowFruit called a pool or bracket a "division". Director has those already, as groups in a stage.
Here a division is a separate field.

## What happens today

- Two pools with no playoffs is the closest thing. Teams are dealt into pools by seed, and pools cannot be named.
- A regrouping takes teams from every pool, so the pools cannot have separate playoffs.
- `finishing_order` gives equal places in parallel groups the same rank. Two pool winners share first place, and Live's
  `champions()` then calls them **co-champions**. This is wrong now, without divisions. Step 0 fixes it.
- Small school, JV, undergraduate and Division II marks are shown beside names and rank nothing.

## Decisions

| #   | Decision                                                                                       | Why                                                                                                        |
| --- | ---------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| 1   | Divisions live in one tournament file, not one file each                                       | They share rooms, staff and a Live link, and one computer runs one file (SPEC 6.16)                        |
| 2   | Rounds are shared. **Start round 5** starts it for every division                              | One schedule on the wall, one lunch, one button. A division may have fewer rounds                          |
| 3   | A team is in exactly one division, and two divisions never play each other                     | That is what makes them divisions. JV teams in the main field with a JV trophy need a mark, not a division |
| 4   | A tournament with no divisions looks and behaves exactly as it does now                        | Most tournaments have one field. "Division" must not appear until it is asked for                          |
| 5   | Each division has its own packets. Scoring rules and tie steps are shared in the first version | Divisions can read different sets. Rules reach far more code; see Later                                    |
| 6   | YellowFruit, SQBS, QBJ and web page files are saved for one division at a time                 | A `.yft` file is a list of stages in order, so stages side by side do not fit                              |
| 7   | No division's format can change once any round has started                                     | The started rounds are shared, so a new schedule would land in the middle of them                          |

**For Gibson to confirm before step 1:** 2 and 5. If divisions must start rounds at different times, or JV plays by
different rules, the design changes.

## The main idea

Do not teach every function about divisions. Make one function that returns **a division as a tournament of its own**:

```rust
impl Tournament {
    /// Only this division, as if it were the whole tournament. The tournament itself when it has none.
    pub fn field(&self, division: Option<DivisionId>) -> Cow<'_, Tournament>;
}
```

It keeps that division's teams, stages and games, and everything keyed by those games or stages: `results`, `held`,
`protests`, `settled`, `begun`, `read`, `again`, `ties`, `swaps`, `came_late`, `fixes`, `strays`. It puts the division's
`plan`, `rounds_wanted`, `packets` and `arranged` where the tournament's normally are. It empties `divisions`. IDs stay
the same, so whatever comes back works on the real tournament.

Code that assumes one field is then right without changes, because it is given one. Much of it does assume that: it
reads `stages.last()`, `stages[0]`, or `stages.get(n + 1)` as "the next stage".

**Rule: `field()` is for reading. Commands and events always act on the whole tournament.**

Results hold whole QBJ matches, so copying them for each division on every change has a cost. Borrow when there are no
divisions, and measure a 64-team day with three before optimizing.

## The model

In `crates/qb-engine/src/model.rs`. Every new field needs `#[serde(default)]`, so that existing files open.

```rust
pub struct Division {
    pub id: DivisionId,
    pub name: String,
    pub plan: Option<Shape>,
    pub rounds_wanted: Option<u32>,
    pub packets: Vec<String>,
    pub arranged: bool,
}
// Tournament { divisions: Vec<Division>, .. }   empty when there are none; the order is the director's
// Team       { division: Option<DivisionId>, .. }
// Stage      { division: Option<DivisionId>, .. }
```

A game's division is its stage's. Do not store it twice.

| Command (new or changed)                          | Event                                                  |
| ------------------------------------------------- | ------------------------------------------------------ |
| `SetDivisions { names }`, with ids for those kept | `DivisionsSet { divisions }`                           |
| `AssignTeams { teams, division }`                 | `TeamsAssigned { teams, division }`                    |
| `ChoosePlan { division, shape, force }`           | `PlanSet { division, .. }`, `PlanCleared { division }` |
| `SetRounds`, `SetPackets`: add `division`         | The same on their events                               |
| `OrderTeams`: seeds within a division             | `TeamsOrdered`                                         |
| `NewTeam`: add `division: Option<String>`         | `TeamsAdded`                                           |

- The first division takes over the teams and format there now, so turning divisions on loses nothing.
- Removing the last extra division goes back to a tournament with none.
- Both are refused once a round has started.
- An older Director stops at `DivisionsSet` and says to update, because it does not know that event. Test this: the new
  `division` field on an event it does know would be silently ignored, so `DivisionsSet` must always come first.

## Where one field is assumed

### Must change: these write, or see the whole building

| Where                                                        | Problem                                                                                    | Do                                                                                                       |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------- |
| `apply.rs` `PlanSet`, `PlanCleared`, `forget_play`           | **Replaces every stage and game, and erases every result**                                 | Replace and forget only that division's. Leave `started` alone                                           |
| `apply.rs` `PlanSet`                                         | Drops breaks after the last round of the new plan                                          | Use the last round of the whole tournament                                                               |
| `decide.rs` `plan_event`                                     | Uses every team, and gives rooms from the first one on                                     | Lay out `field(d)`. Then give each game a room that is free in its round, keeping other divisions' rooms |
| `decide.rs` `replan`                                         | A new team remakes the whole schedule                                                      | Remake only that team's division. A change to the rooms remakes all of them                              |
| `plan.rs` `offers`, `check`                                  | Rooms are compared with all rooms                                                          | Pass the rooms left: all of them, less the most any one round of the other divisions uses                |
| `decide.rs` `add_game`                                       | Takes the first stage covering that round                                                  | Look in the two teams' `field`. Refuse teams from different divisions                                    |
| `decide.rs` `move_round`                                     | `stages.last()` decides who may add a round                                                | Use the last stage of the game's division                                                                |
| `decide.rs` `SetPackets`                                     | One packet in two rounds is refused                                                        | Check within a division. Two divisions may read the same set                                             |
| `model.rs` `packet`, `packets.rs`                            | A packet belongs to a round                                                                | Ask by game: `packet_for(game)` looks in its division. Change every caller of `packet(round)`            |
| `model.rs` `deal_cards`                                      | Deals cards for the first card stage only                                                  | Every card stage                                                                                         |
| `run.rs` `next_step`                                         | One step, from the first undecided stage. The title is only looked at after the last round | See Run                                                                                                  |
| `run.rs` `round_view`, `setup.rs` `schedule`, `view/desk.rs` | A round has one stage name, taken from its first game                                      | Give each game its division and stage. Name the round only when all agree                                |
| `setup.rs` `byes`                                            | Goes by the stages playing this round, so it may already work                              | Test it, and name the division                                                                           |

`day.rs` opens a finished schedule from a file and makes one field. Keep that.

### Give them `field(division)`

`view::reports`, `finishing_order`, `late::spots`, `run.rs` `title` and `brackets`, `setup.rs` `offers` and
`try_format`, `view/yft.rs`, `view/qbj.rs`, and Live's `tables.rs`.

### Leave alone

`start_round`, `round_done`, `is_free`, `free_room`, staff, equipment, fees, check-in, messages, matching a result to a
game, the links and the mailbox. They work on rooms, rounds or games, which divisions share.

## Screens

House style is short, plain text, few divider lines, one main button on a screen and shared left and right edges.

**Setup → Teams.** A quiet **Add divisions** link under the list. It asks for names, with Varsity and JV filled in, and
suggests who goes where from a JV mark or a name such as "Greenwood JV". The director confirms. After that the list has
a heading for each division, teams drag between them, and seeds restart in each. A pasted or imported list can have a
division column, and an SQBS file's divisions are read (`sqbs.ts` already parses them).

**Setup → Format, Packets, Schedule.** A row of division names at the top, like the one in Stats. Format and Packets
show one division at a time. Schedule shows all of them, with the division on each game. Format says how many rooms the
others use. **Next** stays disabled until every division has a format.

**Run.** Rounds across the top as now. The games in a round are grouped by division.

- **Start round** waits if any division still needs its brackets confirmed for that round.
- Return every division's decision, not only the first: `next` keeps the start button and `decisions` lists brackets
  and ties, each with its division. One division being unready must not hide another's.
- A division that ends early gets its title decision then. A JV tie must not wait for Varsity's last round, or stop it.
- **All games are finished** and **Finalize results** wait for every division.

**Paper and rooms.** The division is on the schedule, desk cards, door signs and scoresheets, because a room can
have Varsity one round and JV the next. Add an optional `division` name to `RoomGame` and show it in Scorer beside the
round. Check that an older Scorer ignores a field it does not know before relying on that.

**Stats.** Division names above the parts of the day. `Screen::Reports` returns a list of named `ReportView`s, one of
them unnamed when there are no divisions. Everything below the switch takes one `ReportView`, as now. Exports name the
division in the file name. Web pages get a folder for each.

## QBSheet Live

- **`facts()` in `live.rs` copies only what it names.** Add the divisions and each team's and stage's division, or they
  will be missing. Keep packets and marks out.
- **A leak to avoid.** `public()` decides which brackets are still secret by stage **name**. Two divisions can both have
  "Playoffs", so starting one would publish the other's. Match by stage id.
- **Table ids and scopes** repeat between divisions. Put the division in both, and its name in `scopeLabel`, so that
  pages that know nothing of divisions still label every table.
- **The table limit.** A page takes 64 statistics tables and Director silently cuts the rest. A division with prelims
  and playoffs makes up to 24 (8 for each of 3 scopes), so three make 72 and the last loses some. Raise `maxTables` in both
  validators and the schema, and for older copies drop the record lists of single stages first.
- **Protocol**, all optional: `tournament.divisions: [{ id, name }]`, and `divisionId` on teams and tables. Update the
  types, both validators, the JSON schema, the fixtures and the iOS models. Set the service's `RELEASE` to 4, and test
  that a release 3 copy still takes scores.
- **The page.** A division switch on Schedule, Standings and Stats, starting on the followed team's. Home, team and game
  pages name the division. The final screen has one champion for each division, with the followed team's first. The
  projector and TV views name the division on every slide.
- `champions()` and `finalTable()` in `state/derive.ts` take a division.

## Awards

Separate from divisions, and useful without them.

- **Teams:** the first few places in each division.
- **Players:** the top scorers in each division, in the order the reports already use. The director picks how many
  (suggest 5), and the least share of their team's tossups a player must have heard. Show the players just left out by
  that, so nobody is dropped unseen. The share is `PlayerReport.heard` over the team's `TeamLine.heard`.
- **Marks:** the best small school, JV, undergraduate and Division II team, and the best player with each. Only marks in
  use appear.
- **Which games:** the whole day, or prelims only. Michigan uses prelims.
- Stored in the tournament as `awards` with an `AwardsSet` event. Worked out in a new `view/awards.rs`, never in the page.
- A new **Awards** page in Stats, with Print. A tie for the last place includes everyone tied.
- Live's final screen shows them once results are final, and player awards only when player names are on.

## Steps

One pull request each, in this order. Each leaves Director working.

| #   | What                                                                               | Done when                                                                                 |
| --- | ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| 0   | Live stops saying co-champions for groups that never met: name each group's winner | A page test with two pools and no playoffs names two pool winners                         |
| 1   | Awards                                                                             | A test tournament gives the right list with ties, marks and the least share               |
| 2   | Engine: model, commands, events, `field()`, planning. No screens                   | The engine tests below pass, and no existing test had to change what it expects           |
| 3   | Setup screens and import                                                           | A Varsity and JV day can be set up by hand and from a pasted list                         |
| 4   | Run, paper, Scorer's label                                                         | The whole-day test below passes                                                           |
| 5   | Stats and exports                                                                  | Each division's files open again in Director with the same standings                      |
| 6   | Live                                                                               | `services.mjs` sees both divisions, and one's brackets stay hidden when the other's start |
| 7   | `SPEC.md` (5.1, 7, 8), `YELLOWFRUIT_PARITY.md` and `QBLIVE.md` say what was built  | This file is deleted, or cut down to what is left                                         |

### Tests

Engine, in `crates/qb-engine/tests`:

- For every existing test tournament, `field(None)` equals the tournament.
- Two divisions played to the end give the same standings, statistics and brackets as the same two fields played as
  separate tournaments. **This is the test that matters most.** Run it over random formats and sizes.
- Changing JV's format before play leaves Varsity's games, rooms and packets exactly as they were.
- No room has two games in a round, and nobody hears a packet twice.
- Divisions of different lengths: the short one ends, its title is settled, and the long one goes on.
- Undo and replaying the log give the same state. A file from before divisions opens unchanged.

Whole day, a new `apps/director-v2/e2e/divisions.mjs`: 8 Varsity and 6 JV teams, separate playoffs, different packets, a
room that changes division between rounds, a late JV team and a tie for JV's title. Look at every new screen at
1366×768 and phone width, light and dark.

## Working here

- Branch from `director-v2` once [#1476](https://github.com/gbyo/qbsheet/pull/1476) and
  [#1477](https://github.com/gbyo/qbsheet/pull/1477) are merged. Until then, from `director-v2-live-stats`. Steps 0, 1
  and 6 need #1477's final screen.
- **No `cargo` or app builds on Gibson's Mac without asking.** Push and let GitHub build. TypeScript tests are fine to run.
- `packages/hub-types/src/index.ts` is generated from the Rust types. Without a build, edit it by hand to match; CI
  checks it.
- After changing `packages/qblive-protocol`, run `node apps/qblive-backend-cloudflare/scripts/sync-protocol.mjs`.
- Do not run Prettier over all of `docs/`. It rewrites files that are left alone on purpose.
- Leave the first Director alone. YellowFruit is AGPL: compare behavior, never copy code or text.
- Do not merge, deploy or touch the Live server without Gibson's OK.

## Later

- **Scoring rules for each division.** A room can already be sent rules for one game (`RoomGame.rules`), so the link is
  ready. The reports, scoresheets and answer columns are not.
- Rounds that start at different times in each division, and finalizing one division before the others.
- Different entry fees, and games between divisions.
- Three-sided games and individual events, which need a different kind of game in Scorer (SPEC 5.3).
