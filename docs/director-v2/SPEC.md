# Director V2

Status, 2026-12-30: phases 0 to 3 and most of 4 and 5 are built. Section 9 says what is left, and most of that
needs real devices, a signing certificate or a real tournament.

Director V2 is a new program, not a refactor. V1, the first Director, was deleted on 2026-12-30.

## 1. What must be true when this is done

1. A ten-team Saturday event goes from an empty window to a printed schedule in under two minutes,
   without the words stage, pool, transport, revision or release appearing.
2. A result scored in a room is never lost and never counted twice, whatever happens to the Wi-Fi,
   the iPad, the browser tab or the Director laptop.
3. Closing, reloading or crashing the Director window does not stop scoring.
4. Every format in section 5 is built from the same small set of parts. No format has its own code path.
5. During a round, the director looks at one screen.

The rule from [Director product principles](../DIRECTOR_PRODUCT_PRINCIPLES.md) still governs:
complexity should be caused by the tournament, not by QBSheet.

## 2. Decisions

| #   | Decision                                                                                                                                           | Why                                                                                                                                                                                                                                                                                              |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | The engine is a separate Rust program, `qbsheet-hub`.                                                                                              | It owns the tournament. A web page that can be suspended or reloaded must not.                                                                                                                                                                                                                   |
| 2   | Tauri 2 stays, only as a window that starts the hub and shows the UI.                                                                              | It has no tournament logic, so replacing it later is cheap.                                                                                                                                                                                                                                      |
| 3   | The UI stays React and TypeScript.                                                                                                                 | The existing components carry over.                                                                                                                                                                                                                                                              |
| 4   | QBTCP is dropped from Director. **QBLink** (section 6) replaces it.                                                                                | QBTCP is plain HTTP polling. Browsers block that from `https://qbsheet.com`, and it can lose a final.                                                                                                                                                                                            |
| 5   | Scorer reaches Director through the internet mailbox (7), and directly over WebRTC wherever the network allows it.                                 | Tested: section 6.2.                                                                                                                                                                                                                                                                             |
| 6   | A QR code can carry a whole finished game.                                                                                                         | It needs no network at all.                                                                                                                                                                                                                                                                      |
| 7   | An internet mailbox is the usual route and can be turned off. A direct connection replaces it whenever one works.                                  | It covers Wi-Fi that isolates devices, separate networks and a changed address, without anyone having to notice first. The old relay was removed on purpose; this must stay small. _Changed 2026-12-27; it was off by default and last. Changed 2026-12-30; it was second to the local network._ |
| 8   | Every change is an event in an append-only log.                                                                                                    | Undo, history, crash recovery and sync all come from one mechanism.                                                                                                                                                                                                                              |
| 9   | One staff code opens every job for the whole tournament. People are who the staff list says. A name asks, and only a code or the director lets in. | The director is away from the laptop for much of the day, and students do check-in.                                                                                                                                                                                                              |

### One consequence to know about

QBTCP was also how Scorer talked to V1. It left with V1, so Scorer joins only V2 rooms and scores files.

## 3. Architecture

```
 Scorer (any browser)            Director laptop
┌──────────────────────┐        ┌───────────────────────────────────────────┐
│ scoring UI           │        │  qbsheet-hub  (Rust, no window)           │
│   │ saves first      │ QBLink │  ┌────────┐ ┌─────────┐ ┌──────────────┐  │
│ outbox (IndexedDB) ──┼────────┼─▶│  link  │▶│  engine │▶│ store        │  │
│                      │◀───────┼──│        │ │ (pure)  │ │ one .qbst    │  │
└──────────────────────┘        │  └────────┘ └─────────┘ └──────────────┘  │
        │ no network?           │                  │ local API               │
        ▼                       │  ┌───────────────▼────────────────────┐    │
   QR code on screen ───────────┼─▶│ Director window (Tauri + React)    │    │
                                │  └────────────────────────────────────┘    │
                                └───────────────────────────────────────────┘
```

### 3.1 Layout

```
crates/
  qb-engine/    Pure. Commands in, events out. No clock, disk, network or randomness.
  qb-store/     The .qbst file: SQLite, event log, snapshots, backups.
  qb-link/      QBLink: WebRTC, WebTransport, sync rules, QR bundles.
  qb-hub/       The program. Wires the three together and serves the local API.
apps/director-v2/
  src-tauri/    The installed app. Starts the hub again if it stops, and shows its page. Nothing else.
  src/          React UI.
packages/
  link-client/  QBLink for Scorer. Used by nothing else.
  hub-types/    TypeScript types generated from Rust. Never edited by hand.
```

Rules that keep this from becoming the old mess:

- `qb-engine` may not depend on tokio, SQLite, Tauri, `std::time` or `rand`. Seeds and times arrive as inputs.
- The UI never calculates standings, readiness or eligibility. It draws what the hub sends.
- The UI changes things only by sending a command.
- Tauri exposes no tournament commands. The page may ask it to print, and nothing else.
- Keep source files short. `useDirectorController.ts` in V1 is about 9,000 lines; the longest here is 1,200.

### 3.2 Hub and window are separate processes

The app starts `qbsheet-hub` and starts it again if it stops, at the same address and with the same tournament
open. Closing the window or quitting while rooms are connected or QBSheet Live is on asks whether to keep Director running. If it
does, a tray icon stays. The hub outlives a window that crashes: it writes its address, token and process to
`.hub.json` in its folder, and the next window finds it there. Opening the app twice shows the first window.

The computer is kept awake while a room is connected and for 30 minutes after, and while QBSheet Live is on and the
results are not final. Closing a laptop's lid still puts it to sleep, which the Live screen says. The hub can also run with no
window, for example on a spare laptop.

If the tournament's thread crashes, the hub opens the file again. A room's message that does it twice is not read
again, and Run names the score to type. After five crashes in two minutes it stops trying, and the window goes back to
the list of tournaments. The app adds to its log rather than starting it again, and **Save error log** gives the newest
of it.

One hub holds one tournament file, and a lock on it stops a second hub from opening it. A copy of the file on
another computer does not run the tournament until it is told to (section 6.16).

The app is called **QBSheet Director 2**, so it can be installed beside V1. To build it, run
`npm run app:build --workspace=@qbsheet/director-v2`. It is not signed, and it does not update itself.

**No administrator is needed.** The Windows installer installs for one person. `npm run app:zip` makes a zip that is
extracted anywhere, such as a USB stick, and opened without installing. Both keep tournaments in Documents, so one
finds the other's. If WebView2 is missing, Director opens in the browser, with the tray icon in place of the window.
Windows may ask about the firewall, which only an administrator can allow. Pressing Cancel is fine, because rooms
connect through the mailbox. A school that blocks every program it has not approved blocks these too, and only a
signature the school trusts, or a Director that is a web page, would get around that.

### 3.3 Local API

HTTP and WebSocket on `127.0.0.1`, random port, bearer token created at each start.

- `POST /commands` with `{ id, command }`. The `id` makes a retry harmless.
- `GET /views/{setup|run|standings|…}` returns everything one screen needs.
- `WS /watch` sends the view again when it changes.

A command returns either the events it caused, or a refusal with a plain sentence and a suggested fix.

### 3.4 Storage

A tournament is one SQLite file, `Name.qbst`.

- `events(seq, at, actor, command_id, body)` is the truth. It is never updated or deleted from.
- `link_entries(log_id, seq, hash, body)`, unique on `(log_id, seq)`, holds what rooms sent.
- `snapshots` only make opening faster. They can be deleted at any time and rebuilt.
- `synchronous=FULL`. Nothing is acknowledged to a room before it is on disk.
- A backup copy is written as each round finishes, and `Latest.qbst` at most a minute after any change. Both
  are on the same computer, and the first screen opens one.
- **A second place.** The director can choose a USB stick, a folder that iCloud, OneDrive, Google Drive or Dropbox
  keeps online, or any other folder. Each round is copied there as it finishes, and `Latest.qbst` at most every five
  minutes and when Director closes. The choice belongs to the computer (`backup-place.json`), so it is made once. The
  place is tested before it is used. Each tournament has its own folder there, named for its file and a few
  characters of its identity, so two files with the same name do not overwrite each other. Copying has its own thread (`crates/qb-hub/src/elsewhere.rs`), so a slow stick or
  a drive that hangs never holds up a score. If the place goes away, Director does not make a folder where it was; it
  says so on Run and tries again each minute. **Save a copy** is still there for one copy by hand.
- An event this version does not know means the file came from a newer Director. It says to update, and not that the
  file is damaged.

V1 rewrites the whole tournament twice on every save. V2 appends one row.

## 4. Engine

```rust
fn decide(state: &Tournament, command: Command) -> Result<Vec<Event>, Refusal>;
fn apply(state: Tournament, event: &Event) -> Tournament;
fn view(state: &Tournament, screen: Screen) -> View;
```

These three functions are the whole public surface. The same events always produce the same tournament,
which is what makes every bug report replayable.

Two people can change the desk at once, so its events say what changed, such as one team that came, not the whole
list. Otherwise a student's next tick would bring back what the director had just undone.

**Undo** adds a compensating event. It never removes one. Undoing something later work depends on is
refused with the name of what depends on it. Numbers of teams, rooms and games are never used again, even
after an undo, because a room may still be scoring a game that was undone. A saved copy can be older than
what rooms are scoring, so opening one skips ahead, and any number a room mentions is taken.

**Once a game has started**, a change that would make a new schedule asks first. A new room or more time does
not touch the schedule. Each game keeps the rules it began with. After the first score, the format is fixed.

**Overrides** (a moved team, a hand-set placement, a corrected score) are events like any other, so each has a time
and can be undone. Director does not ask for a reason.

**Protests.** A score with an open protest waits for the director, with what each protest is about. The director can
say it is settled, wait for a new score, or **count it for now**. A counted game keeps its open protest until the
director says the score stands or changes it, or the room settles it and submits the game again. A score from another
device or a file does not settle it. The day is not finished while one is open, and a stage that is about to be
filled says which rounds have one.

**Results** come from Scorer as a finished QBJ match. The engine does not re-score games from buzzes, so
there is only one implementation of scoring rules. It does check that the totals add up.

## 5. Formats

### 5.1 The parts

| Part             | Meaning                                        | Examples                                                                                 |
| ---------------- | ---------------------------------------------- | ---------------------------------------------------------------------------------------- |
| **Entrant**      | A team, or one player, with tags               | "Greenwood A", school, small school, exhibition                                          |
| **Slot**         | A reference to someone not known yet           | seed 3 · 2nd in Pool A · best remaining 3rd place · winner of game 41 · holder of card 7 |
| **Stage**        | Groups, a pairing rule and a set of rounds     | prelims, playoffs, superplayoffs                                                         |
| **Pairing rule** | How a group makes games                        | round robin ×n · fixed table · bracket (single, double) · cards · Swiss · by hand        |
| **Ledger**       | Which earlier games count here                 | none · games against teams in this group · everything                                    |
| **Ranking**      | Ordered criteria, ending in something decisive | record → head to head → points per tossup → tiebreaker game → director decides           |
| **Series**       | Games that may not be needed                   | advantaged final · best of three · one-game final · play-in                              |
| **Resources**    | Things that can collide                        | room, moderator, buzzer set, and _packet per team_                                       |
| **Game format**  | Ordered segments with N sides                  | tossup/bonus · 60-second round · worksheet · relay · overtime                            |

```rust
struct Stage {
    groups: Vec<Group>,            // Group { name, slots: Vec<Slot> }
    pairing: Pairing,
    rounds: RoundWindow,
    ledger: Ledger,
    ranking: Vec<Criterion>,       // the last one always resolves
    finals: Option<Series>,
    game: GameFormatId,
}
```

Two rules follow from this, and both are broken in V1:

- **Carryover is part of the stage.** The scheduler and the standings read the same ledger, so a carried
  game is both counted and not replayed. In V1 the scheduler ignores it, and a test produced prelim
  rematches with every team starting 0–0.
- **Slots go to groups by an explicit rule.** Default: 1sts and 2nds to the top bracket, and so on.
  V1 deals qualifiers round the brackets in turn, which splits A1 and A2.

#### Divisions

A tournament can hold several fields that never play each other, such as Varsity and JV. They share the rooms, the
rounds, the staff, the scoring rules, the tie steps and one Live page. Each has its own teams and seeds, format,
packets, brackets, champion, awards, reports and files. A tournament without divisions never shows the word.

- A team is in one division, and a stage belongs to one. A game's division is its stage's.
- **Start round 5** starts it for every division. A division may have fewer rounds than the others. When it is over, its
  title is settled then, while the rest play on.
- `Tournament::field(division)` returns one division as a tournament of its own. Everything that reads a tournament is
  given a field, so standings, statistics, brackets and exports have no code for divisions. It is only for reading:
  commands and events act on the whole tournament.
- Divisions can be added, removed or given another format until a round starts. A late team joins one after that.
- The first event that names a division is `DivisionsSet`. An older Director does not know it, so it stops there and
  says to update.

Older versions of YellowFruit call a pool or bracket a "division". Here those are groups in a stage.

Left for later: scoring rules for each division, rounds that start at different times, finalizing one division before
the others, different entry fees, and games between divisions.

### 5.2 What directors see

They never see section 5.1 unless they ask. They choose from a list built for their numbers:

> **24 teams, 10 rounds, 12 rooms**
> ● 4 pools of 6, then 4 playoff brackets. Everyone plays 8 to 10 games. Finishes in 10 rounds.
> ○ 3 pools of 8, then 3 playoff brackets. Everyone plays 11 games. _Needs 11 rounds._
> ○ Build my own

Each choice is a saved composition of the parts. "Change something" opens it for editing. The engine
checks every plan before it is offered: each team's game count, byes, rooms, packets, rematches.

### 5.3 Order of support

| Wave | Formats                                                                                                                    |
| ---- | -------------------------------------------------------------------------------------------------------------------------- |
| 1    | Round robin, double round robin, byes, fixed ACF-style schedules, one-game final                                           |
| 2    | Pools, carryover, tiered rebracketing, unequal pools, wildcards, tie resolution, advantaged and play-in finals, late drops |
| 3    | Superplayoffs, single and double elimination, NAQT-style cards, Swiss                                                      |
| 4    | Half-packet and timed games, lightning, worksheet, relay, three-sided games, individual events                             |

Waves 1 to 3 are built. A director starts from a ready-made format and changes it, or builds one: pools, any
number of regroupings, and for each bracket a round robin (one to four times), single or double elimination,
Swiss pairing, or no more games. A final can be one game, or give first place an advantage.

In the code a format is written on one line, which the tests use (`crates/qb-engine/src/formats.rs`):

| Written                | Meaning                                                                       |
| ---------------------- | ----------------------------------------------------------------------------- |
| `6+6 > 6c / 6c > F`    | Two pools of 6, two brackets where earlier games carry over, a one-game final |
| `6+6 > 4e / 8o`        | The top 4 play single elimination, and the other 8 are finished               |
| `16d`, `64s8`, `128k7` | Double elimination, 8 rounds of Swiss pairing, 7 rounds of cards              |
| `6x2`, `F2`            | Everyone plays twice, a final where first place has an advantage              |

Of wave 4, half-packet and timed games work through the scoring rules, and lightning, worksheet, directed and
teamwork rounds are parts of a game (5.5). Relay rounds are not scored: the director types the final score.
**Three-sided games and individual events
are not supported.** They need a different kind of game and new screens in Scorer.

**Not covered:** Scobol Solo's nine-player final, and Knowledge Bowl's room-strength bonus. Those need
hand-entered results. Any schedule can also be repaired by hand, because real tournaments break.

### 5.4 Golden tournaments

Real published tournaments are the test suite. Each is a file with the teams, the results and the known
final standings. The engine must reproduce it exactly.

What exists today: every ready-made format for 4 to 36, 41, 48, 54 and 64 teams is played to the end, and so are
72 teams in twelve pools with two regroupings, 128 teams on cards then double elimination, Swiss pairing for 64,
a 16-team double elimination and a 21-team double regrouping. A sample YellowFruit tournament opens with every
game. **Real published results are still missing.** They have to come from tournaments whose files we may use.

Random tournaments are tested too. Whatever the format: nobody plays twice in a round, nobody hears a
packet twice, every game has two different teams, every ranking is complete, and replaying the log gives
the same state.

### 5.5 Building rounds

A game is a list of **parts**, played in order. Without one, it is tossups to the end.

- **Tossups:** how many, and whether they have bonuses.
- **Turns:** questions for one team at a time. It has a name, turns for each team, answers in a turn, points for
  each, extra for a full turn, a time limit, and whether the other team may answer what is missed. Directed,
  teamwork, lightning and worksheet rounds are all this with different numbers.
- What comes after it: nothing, a break or halftime.

Two parts with one name are one figure in every report. Totals such as the number of tossups come from the parts
and are never typed twice. The same list drives Scorer's prompts, the typed box score, the paper scoresheet, the
report columns and the exported files. QBJ and YellowFruit files have one lightning score, so the parts add up to
it there, and QBSheet's own copy keeps each one.

Timeouts, halves on a clock, substitutions only at breaks, overtime to a number of tossups, and games that stop
at a score or a number of bonuses are rules of the game too, and Scorer follows them.

**Templates** are named rules, with how to settle ties if the director wants that saved too. National and state
sets come with the app. **State rules change and these were read in December 2026, so the app tells directors to
check them;** Virginia's could not be read from an official source. The director's own templates are kept in one
file beside the tournaments, so the next tournament on that computer has them.

### 5.6 What goes wrong on the day

- **A late team** takes over the games of a team that left, or joins a group and plays whoever has a bye. Its
  missed games are not losses and its missed rounds are not byes. It gets a place in the next stage too, unless
  that stage is a final or has no room, and then the director is told to add those games.
- **Ties** are settled by the steps the director chose, in order. One of the steps can be a tiebreaker game.
- **A wrong name** is fixed on the team, and finished games follow. Two names that become one are one player, even
  in the same box score. A device that sends the old name later is corrected too.
- **A wrong packet:** the director says what a game read. If a team is due to hear that packet later, Director
  asks for another one, and offers a backup packet nobody in that game has heard.
- **Nobody came:** a game that both teams forfeit is a loss for both and a win for nobody. Where a bracket needs one
  of them, Director asks first, and the higher seed goes on.
- **A room is lost:** **Close this room** sends the games it still has to rooms that are free, all to one if that can
  be done. A game being played there can finish. If a round has no free room, the director is told to add one first.
  Its staff and buzzers stay where they are listed, and Run says what the new room needs.
- **A score corrected after the brackets were used:** if the standings now put anyone in another bracket, Run asks
  again before the first round in them can start, and the director uses the new brackets or keeps the old ones. A team
  that leaves counts too. After that round starts they stay, because a room on paper does not say when it begins.
- **Running late:** rounds can have planned times. A late round pushes the rest back, except where the plan has
  a gap to catch up in. This only informs: nothing starts by itself.
- **Prelims and playoffs** each have every report, besides the reports over all games. Web pages and SQBS files
  can be saved for one of them. QBJ and YellowFruit files always hold every game.

## 6. QBLink: how Scorer and Director talk

### 6.1 The idea

Scorer saves each action on the device first. A background sender keeps offering it to Director, by any
route, until Director says it is on disk. **Routes can fail in any order. The log does not care which one
delivered an entry, or how many times.**

### 6.2 Routes

Scorer uses whichever of these opens first, and moves to route 1 later if it can (6.11):

| #   | Route                                              | Needs                  | Covers                                                            |
| --- | -------------------------------------------------- | ---------------------- | ----------------------------------------------------------------- |
| 1   | **WebRTC direct**                                  | Same network           | Normal case, all modern browsers                                  |
| 2   | **WebTransport** with a pinned certificate         | Same network           | Browsers where route 1 fails                                      |
| 3   | **Scorer served by Director** at `http://<laptop>` | Same network           | No internet and Scorer never opened before                        |
| 4   | **Result code or Copy result** (6.7)               | A camera, or any app   | No network at all, or no way to reach Director                    |
| 5   | **Send file** (6.7)                                | Any way to share it    | Results too long for the others                                   |
| 6   | **Internet mailbox** (on by default)               | Internet on both sides | Wi-Fi that blocks device-to-device traffic, and separate networks |

**Route 1** follows the design libp2p calls
[WebRTC Direct v2](https://github.com/libp2p/specs/blob/master/webrtc/webrtc-direct.md). A browser
normally needs a server to introduce it to another machine. Here the QR code already contains
everything the browser needs: Director's addresses, port and identity fingerprint. The browser builds
the other half of the handshake itself. We use the connection method only, not libp2p.

**What the prototype showed on 2026-12-26:**

| Test                                                         | WebRTC                                  | WebTransport                        | Plain HTTP (today)         |
| ------------------------------------------------------------ | --------------------------------------- | ----------------------------------- | -------------------------- |
| Chrome 159, from the live `https://qbsheet.com`              | Works, no prompt, 89 ms                 | Only after local-network permission | Blocked without permission |
| Playwright Chromium 159, same page                           | Works, 73 ms                            | Only after local-network permission | Blocked without permission |
| iPad Safari 27.0 in the simulator                            | Works, 1.5 s first time, 158 ms after   | Works, 69 ms                        | Not tested                 |
| Desktop WebKit 26.5 (Playwright), from `https://qbsheet.com` | **Failed**                              | Works, 35 ms                        | Blocked                    |
| Firefox                                                      | **Not tested**; it would not start here | Not tested                          | Not tested                 |

Also shown: 60 rooms sending 3,600 events while Director was force-killed twice, with every room's log
complete, in order and without duplicates; a wrong fingerprint and a wrong pairing code both refused.

The simulated iPad shares this Mac's network and its page came from a local test address, not
`qbsheet.com`. **A real iPad on real Wi-Fi is the first test of phase 1.**

### 6.3 Known limits, stated plainly

- **Chrome plans to put WebRTC behind its local-network permission.** The scorekeeper would then tap
  Allow once. Scorer shows a picture of the prompt before it appears.
- **WebTransport certificates may last at most 14 days.** Director makes new ones and sends upcoming
  fingerprints to devices that are already paired.
- **Windows Firewall may block incoming connections**, and school laptops may not let the director allow
  them. Not yet tested. If it is blocked, Director says so during setup and offers routes 4 to 6.
- **Some Wi-Fi isolates every device.** No local route can work there. Options are a phone hotspot,
  a cheap travel router, QR hand-in or the mailbox.

### 6.4 Joining a room

Each room gets a printed card with a QR code and a short address.

- **iPad, phone:** point the camera at the code. It opens `https://qbsheet.com/j#…` already joined.
  Everything after `#` stays on the device and is never sent to our web server.
- **No camera:** go to `qbsheet.com/join`, type the room's short code and tell the director the number that
  appears. Section 6.12.
- **No camera and no internet:** Director's screen also shows its address, such as `192.168.7.137:4780`. Open
  it on the same Wi-Fi and pick the room. It is not on the printed card, because it can change.

The code holds Director's fingerprint, its addresses, its local name, the room and a one-time pairing
secret. After joining, the device has its own secret, and the card can be reused only if Director allows
a second device. If the page is already open, scanning a code starts it again in that room; the game is saved.

**Director's address can change** during the day. The code therefore also carries a random `.local` name
that Director answers to on the network. In the prototype, Chrome and simulated iPad Safari both connected using
only that name. Some networks block these names, so a connected Scorer also remembers every address
Director has told it about. As a last resort, scan the code again: the game in progress is kept.

### 6.5 Scorer → Director: the game log

```
entry  = { logId, seq, prev, at, op }          hash = SHA-256(prev + entry)
op     = begin(teams, rules, at) | add(event, after) | replace(event) | remove(eventId) | roster(team, players) | summary | final(qbj, protests)
```

- One log per game per device. `seq` starts at 1 and has no gaps.
- `remove` and `replace` exist because Scorer's undo and corrections change its event list. The log
  records the change; it never rewrites an earlier entry.
- `begin` is first in every log. It says who is playing and by which rules, so a result can never be
  counted for other teams. `at` is when that attempt at the game began. Of several logs for a game, the
  latest to begin is the one on screen and the one carried on, whatever order they arrive in. A device
  carrying on puts its `at` after the one it follows.
- `summary` carries the current score and question for the Run screen.
- A corrected final is another `final`. V1 has no way to send one. It replaces that log's earlier score if
  one is still waiting for the director, and it stays with the game that score went to, also after the
  director edits it.
- **A device dies in the middle of a game.** The room's state says which games have `begun`. A second
  device that is let in offers to carry on with everything in the latest log, or to start again.
- `hello` lists every log the device holds, not only unsent ones. If Director has less than it once
  confirmed, because it opened an older copy, the rest is sent again.

| Message                                               | From     | Meaning                                                                        |
| ----------------------------------------------------- | -------- | ------------------------------------------------------------------------------ |
| `hello { device, proof, logs: [{logId, seq, hash}] }` | Scorer   | Who I am and what I have                                                       |
| `welcome { acks: [{logId, seq, hash}], room }`        | Director | What I have on disk, and your room's current state                             |
| `push { logId, entries }`                             | Scorer   | The next entries                                                               |
| `ack { logId, seq, hash }`                            | Director | Everything up to `seq` is **on disk**                                          |
| `fork { logId, seq }`                                 | Director | Your entry differs from mine at this point                                     |
| `copy { game }`                                       | both     | Scorer asks for a game another device began; Director answers with its entries |
| `room { rev, state }` / `roomAck { rev }`             | both     | Section 6.6                                                                    |

Rules:

1. An entry leaves the outbox only after an `ack` with a matching hash. Finished logs stay on the device
   for 30 days regardless.
2. The same entry twice is ignored. A **different** entry with the same number is a `fork`: both versions
   are kept, the device continues in a new log, and Director shows "Needs you".
3. A bad credential, a new address, a changed assignment or a Director restart **pauses** sending. None
   of them deletes anything.
4. Sending restarts on load, on reconnect, when the tab becomes visible, and on a timer with random
   delay, up to 15 seconds.
5. **Versions.** Scorer updates itself and an installed Director does not, so they often differ. Each side has a
   version and the oldest version it can work with, `hello` carries both, and the two connect when the ranges meet.
   A field or message that can be ignored needs no new version: both sides skip what they do not know. The oldest goes
   up only when an older program would get a game wrong. When they cannot connect, `no` carries Director's version.
   A Scorer that is too old says to reload. If Director is too old, Scorer says to tell the director, keeps scoring and
   asks again every half minute, and Run names the rooms and says to update Director. Tests hold the first version's
   messages word for word, so changing one by accident fails.
6. Messages are at most 16 KB. Larger entries are split.
7. If another device takes over, it copies the acknowledged log and starts its own, linked to the first.

### 6.6 Director → Scorer: the room state

Not a log. Director sends the room's whole current state with a revision number, and the newest wins. A
device that was away for an hour needs one message.

It contains: this game, **every later game already known for this room**, rosters, game format, packet
names, decisions on results already sent, and what the director has told this room (6.14).

Sending later games in advance matters. In a round robin the room has its whole day, so it can start
Round 6 even if the network died in Round 5. If the next game was not known, the scorekeeper starts it by
hand, and Director matches it by teams and round afterwards.

### 6.7 Getting results back when a room can't connect

_All of these are built (steps 2 and 4 of the plan of 2026-12-27)._

Normally results send themselves. When a finished game has not reached Director, Scorer packs it into one
**result**: tournament and game ids, device id, log id, players, every scoring event, the final score, and a
signature if the device has paired. Every way below carries that same result, and the full QBJ is rebuilt
from it.

| Way             | How                                                                                                                                                                                   |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Result code** | One QR, or several that alternate for a long game. Director scans it with the laptop camera, or a connected scorer scans it and passes it on.                                         |
| **Copy result** | One block of text with a clear start, end and checksum. It is pasted into a text, email, shared document or form. Director finds every result in what is pasted and ignores the rest. |
| **Google Form** | A form the director made. Scorer opens it with the result already in it, or copies the result to paste. The responses are downloaded as a CSV.                                        |
| **Send file**   | A `.qbj` with the full QBJ and a QBSheet section holding the same result. Shared or downloaded. Unfinished games work too. Other programs must ignore the section.                    |

**The director chooses.** Results always send themselves. Under "How results reach you" the director can add a
Google Form, an email address and a shared folder. Each is for after every game, or only if a result hasn't
arrived. They can also write a message to scorekeepers, up to 300 characters. Connected rooms keep all of this,
so it works with the connection down. Room links carry it too (6.12). It shows in two places:

- **After a game**, Scorer always shows one screen: the score with where the result is, then one block for each
  thing the director asked for after every game, one at a time, then the director's message and a button to the
  next round. "Only if a result hasn't arrived" shows as a link under the score when Director does not have the
  result and is out of reach. Anything skipped is listed beside the game as "Still to do". A game the director
  needs scored again is listed first on every screen.
- **On the printed desk card**, under "After each game" and "If QBSheet can't reach the director".

**The form.** It has two short answer questions, Room and Round, and a paragraph question, Result. Room and Round
are only for people to read. There are no file uploads, because Google makes people sign in for them. When the
director pastes the form's link, Director opens the form's public page and reads Google's number for each question
(`crates/qb-hub/src/form.rs`). Any of its links will do, also the one in the address bar while editing it. Scorer then
opens the form with everything filled in, and the scorekeeper presses Submit. Google takes an address of about 8,000
letters and a long overtime game needs about 4,000; over 7,500, or if the numbers are not known, Scorer copies the
result and opens the form for pasting. Director says so at once if the form asks people to sign in, is closed, is not
published, or has nowhere to put the result. Google does not document that page, so when it cannot be read nothing
breaks: results are pasted. QBSheet uses no Google sign-in and no Google API.

`apps/director-v2/src/setup/formTemplate.ts` holds the link for copying QBSheet's own form. A copy may get new
numbers, which does not matter, because Director reads them from the copy.

**The text.** A line naming the game, a line with the score, and `[[QBSHEET1:…]]`. Inside the brackets is the
file's QBSheet section, without the checksum of the rest of the file, compressed with zlib and written in
standard base64, because apps change `_`, `*` and `--`. A long overtime game is about 3,600 characters. Over
45,000, Scorer offers only the file. Director ignores line breaks and `>` marks inside the brackets. It looks in
every cell of a CSV, so the names and order of columns do not matter. It also opens zips, which is how Google
downloads responses and folders.

**The codes.** The same compressed bytes as the text, cut into pieces of 296 bytes. Each piece is one QR code:
`QBSR1/<game>/<number>/<how many>/<piece in base 45>`, where `<game>` is the start of the result's checksum. Base
45 has only the letters that make a QR code small. The codes take turns every 350 ms, which is under three
changes a second, and can be read in any order. A 20-tossup game with overtime takes 10 codes. A code has to be
about 3 pixels a square for the slower reader that Safari, Firefox and Windows use, so it looks at a picture
1,280 pixels wide. `packages/link-client/src/codes.ts` writes and reads them. Director has **Scan a result** in
the Import box and stays ready for the next one. A connected room has **Scan a result** at the bottom of its
screen: it sends the text to Director as `hand`, and Director answers with what became of it. Only QBSheet's own
results are accepted that way. The device that showed the code keeps saying that the director has not confirmed it
until it reconnects.

**The file.** An ordinary QBJ 2.1.1 file with one more key, `_qbsheet`, beside `version` and `objects`. Its
section has the ids, the room, round and team names, every log entry exactly as it was recorded, a checksum of
the section, a checksum of the rest of the file, and a signature. The signature is an HMAC with the key
Director gave the device when it joined. There is never a `null` or a key called `id` inside it, because
YellowFruit stops at the first and other readers can trip over the second. `packages/link-client/src/result.ts`
writes it and `crates/qb-link/src/result.rs` reads it. Chrome will not share a `.qbj` from a web page, so there
the file is shared as `.qbj.txt`. Director goes by what is inside a file and ignores its name.

**Files from other apps** have no section. Director finds the game by teams and round, asks which game it is
when that is not enough, and always asks before counting the score.

**One Import box** takes scans, pasted text, CSVs and files, through one code path:

1. Check that the result is complete and undamaged. If not, name the room and round if they can be read, and
   say to send it again.
2. Match it to a game by tournament and game id.
3. If the same result is already here, ignore it and say so.
4. If it is signed by a device paired with this tournament and nothing conflicts, count it.
5. If it came from a room link only, is unsigned or altered, or differs from a result already here, it goes
   to "Needs you". Nothing is ever overwritten silently.
6. Show a summary: counted, already had, need review, couldn't read.

A signed file goes through the same code as the live connection, so the two can arrive in any order, and a
finished game counts once. A signed unfinished game is kept, and another device in the room can carry on from
it. If the rest of a file was edited, the director is offered the score Scorer recorded. Files can be dropped
anywhere on Director's window. "Use all" covers only results that replace nothing and were not edited.

Director cannot tell an offline device that its result arrived. Scorer says "Copied" or "Shared", never
"The director has this result", until it reconnects and Director confirms. The game stays on the device either way.

**The test that decides it.** Director makes a room link. A device that has never paired opens it and scores
a whole game with Director and the mailbox unreachable, then copies the result into a real Google Form. The
director imports the CSV. The score, player stats and history match the original, and the game waits in
"Needs you" until the director accepts it. Also: long games, overtime, substitutions, protests, corrections,
long names and unfinished games, and long links in real browsers and messaging apps.

### 6.8 What the scorekeeper sees

Rules for every Scorer screen between games: one column, one left and one right edge, one block for each kind of
thing, one blue button, and three sizes of text with the score biggest. An icon goes before a heading, a button or
a status. Scorekeepers may not know what Director is, so Scorer says "the director" for the person and "the
director's computer" for the program.

| Status                                   | Means                                          |
| ---------------------------------------- | ---------------------------------------------- |
| **Saved on this device**                 | On this device. Director does not have it yet. |
| **The director has this result**         | On Director's disk. Safe to close the tab.     |
| **Accepted**                             | Counted in the standings.                      |
| **The director is checking this result** | Received, and a person is looking at it.       |

Scorer never says "sent" or "still trying". Those are what let V1 mislead people.

### 6.9 What happens when things go wrong

| Failure                                    | Result                                                                                                                               |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| Wi-Fi drops mid-game                       | Scoring continues. Everything sends on reconnect.                                                                                    |
| iPad sleeps or Safari drops the connection | Reconnects when the screen wakes.                                                                                                    |
| Tab closed while the final is sending      | The final is still in the outbox and sends the next time Scorer opens. Director shows the room as "No contact", with its last score. |
| iPad dies for good                         | Director has everything up to the last `ack`. Another device takes over from there.                                                  |
| Browser data cleared before sending        | Unsent entries are lost. This is why Scorer sends after every action and not only at the end.                                        |
| Director crashes or loses power            | Rooms keep scoring. On restart it reads the file and rooms resume where it left off.                                                 |
| Director laptop is destroyed               | Open the last saved copy elsewhere. Rooms scan their code again, then resend the logs they still hold.                               |
| Two devices score the same game            | Two logs. Director shows every different score and asks which one counts.                                                            |
| Result arrives for a game that was moved   | Counted. It is the same game in another room.                                                                                        |
| Result arrives for a replaced schedule     | Kept, and shown as "Needs you": use it for the same matchup, or leave it out.                                                        |
| Director turns a score down                | The room is told the director needs a new score.                                                                                     |
| Whole network fails                        | Section 6.7. The game stays on the device either way.                                                                                |

### 6.10 Security

The threat is a bored student on the school Wi-Fi, not a government.

- The QR code pins Director's identity, so nobody can pretend to be Director to a device that scanned it.
- A typed code (6.12) is not a secret. Scorer and Director both show a six-digit number to compare. The device
  commits to its key before it sees Director's, so somebody in the middle has one chance in a million and
  cannot search for keys that give the same number.
- A typed address is weaker than both. That first page is plain HTTP and shows no number, so somebody on the
  same Wi-Fi could stand in for Director. The director still has to let the device in. It is only for
  when there is no internet.
- All traffic is encrypted. V1 sends results in plain text.
- A device can write only its own logs and read only its own room. A staff device (6.15) can do only what the hub
  allows for the jobs the director shares, whatever its page says.
- A name is never enough to get in. It only tells the director who is asking.
- Connection attempts are rate-limited, and rejected before memory is spent on them.
- Director can remove a device. Its earlier results remain.
- Packet text is never sent over QBLink.

### 6.11 The internet mailbox

A small Cloudflare service, `apps/mailbox`, that Director and the rooms both connect **out** to. It is one
more route: the messages in 6.5 and 6.6 go through it unchanged, sealed so that the service cannot read
them. Only a real `ack` from Director counts, whichever way it came.

- **Assignments go out through it.** Director leaves each room's current state (6.6) in the mailbox and
  replaces it whenever it changes. A device that scans a desk card gets its room's games from there, even
  while Director is away.
- **Results come back through it.** While Director is connected, they arrive live. While it is not, a
  device leaves its unconfirmed entries in the mailbox, again after every change, and Director takes them
  when it returns. So a device can be switched off as soon as its game ends. It still keeps its own copy
  until Director acknowledges them.
- **Mailbox first, then direct.** A device tries WebRTC at once and the mailbox 0.3 seconds later, so on good Wi-Fi
  the mailbox may not be used at all. A room that came through the mailbox looks for a direct connection straight
  away with the addresses Director just gave it, then after 15 seconds, a minute, and every 5 minutes, and at once
  when the network changes. When one opens it moves over: Director closes the old connection as the device says
  hello on the new one, and whatever was on its way is still unsent and goes again. If the direct one is lost, the
  mailbox is there. WebTransport waits longer, because some browsers ask for permission.
- **Newest wins.** State carries the time Director wrote it, by Director's clock, so an old copy in the
  mailbox never replaces something newer that arrived locally.

| Thing                     | Made from                           | Lets you                                          |
| ------------------------- | ----------------------------------- | ------------------------------------------------- |
| Director's token          | Random, kept in the tournament file | Be Director in this mailbox                       |
| Mailbox id, on every card | A hash of the token                 | Find the mailbox                                  |
| Slot, one per room card   | A hash of the room's secret         | Connect as a device in that room                  |
| Key, one per room card    | HKDF of the room's secret           | Read and write that room's messages (AES-256-GCM) |

The service sees the ids, message sizes and times, and network addresses. It never sees names or scores.
A room opened from the typed address uses its own slot, and nothing is left there, because that card is
handed out before the director has let the device in.

Turning it off erases the mailbox. A mailbox nobody has directed for 30 days erases itself. The id stays
on the cards when it is off, so turning it on in the middle of an outage works without new cards.

It holds no accounts and no tournament logic. If it needs either, or more than about 500 lines, we stop.

**Quiet when nothing happens.** The service says at once when either side hangs up. An idle device therefore
checks in only once a minute, in case a connection died without a word.

**A director's own copy.** Director can also use a copy the director deployed to their own Cloudflare
account. It needs a setup secret, so strangers cannot use it. Its address is on the desk cards. Rooms try it
first and the hosted one 2 seconds later, and Director stays connected to both and leaves the same things in
both. So one copy failing changes nothing, and cards printed before the change still work.

**Where QBSheet Live runs.** QBSheet hosts the service for everyone, in one container on a server of its own
([deploy/live](../../deploy/live/README.md), planned in [HOSTED_LIVE.md](HOSTED_LIVE.md)). Turning it on is one press.
Director makes the page's key, and the page's address is made from the key, so a server that lost everything gets the
same page back at the same link. Director sends only the parts that changed. A director can use a copy in their own
Cloudflare account instead. The page itself, `live.qbsheet.com`, is static and works with either.

**What Live shows** is the director's choice, under Rooms. Team names, rooms, scores and standings always show. Rounds
that have not started are off until the director turns them on. Players' names and stats are on until the director turns
them off. Turning players off, or
taking back an announcement, also removes them from the server's history of updates. The director can mark the results as
final: once every game is in, the Run screen offers it, and the page then shows who won. Starting another round opens
the page again. The page's code can be printed for a wall.

**QBSheet Live can never stop a tournament.** Live is a separate choice, off by default, and only for
spectators. Cloudflare counts its free allowance for a whole account, and has no limit for one service in
it. Directors are not asked for a second account. Instead:

- If a director's own Live uses up the account, rooms carry on through the hosted mailbox, which is in a different account.
- Live runs on its own thread in Director. It reads the newest state, skips what it missed, sends at most
  every 10 seconds, and waits 5 minutes after "over the limit".
- Nothing in scoring, starting a round or saving waits for it.

`apps/director-v2/e2e/services.mjs` tests all of this with Live down, slow and over its limit.

### 6.12 Getting assignments into Scorer when the room code is not enough

_Steps 3 and 5 of the plan of 2026-12-27. Both are built._ This is one direction only. Results going back are in
6.7, and the two never share a code or a link.

| Way            | Carries                     | Needs                                     | Stays up to date        |
| -------------- | --------------------------- | ----------------------------------------- | ----------------------- |
| **Room code**  | Pairing details, not games  | A camera, and a way to reach Director     | Yes                     |
| **Typed code** | A request to join           | Internet, and the director pressing Allow | Yes                     |
| **Room link**  | The room's games, as a copy | Internet once, to open the page           | No, changes need a link |

**Typed code.** The card says "No camera? Go to qbsheet.com/join and type K7M4PX". Each room has its own
random code. It is kept in the tournament file, so it stays the same if Director's address or computer changes.

1. The code only sends Director a request to join. It is not a key and unlocks nothing.
2. The device and Director make fresh keys and both show the same six-digit number. The director compares
   them and presses Allow.
3. The device receives, encrypted, what the room code holds, and from then on works the same way. It then says
   which device it is, so that the director is not asked again when the room already has one.

The exchange, in `crates/qb-link/src/asking.rs` and `packages/link-client/src/join.ts`:

| From     | Message | Holds                                                                 |
| -------- | ------- | --------------------------------------------------------------------- |
| Device   | `ask`   | SHA-256 of its fresh P-256 key and a random number                    |
| Director | `key`   | Its own fresh P-256 key and a random number                           |
| Device   | `show`  | The key and number it committed to, and its name, sealed              |
| Director | `card`  | After Allow: the room card, sealed                                    |
| Device   | `me`    | Its id in this tournament, and its key if it was there before, sealed |
| Director | `done`  | Or `no` at any point, with a reason                                   |

The number and the key both come from the room's code, both public keys and both random numbers.

**Finding the right Director.** The hosted mailbox keeps, for each code, only which mailbox has it. Director
claims its codes when it connects. A code another tournament already has is refused, and Director picks another
before showing it to anyone. Turning the internet connection off gives the codes back, and a code that nobody has
used for 30 days is free again. If one is taken by then, Director makes a new one and says to print that card
again. A request to join is passed on and never stored, so Director has to be open and online.

**Limits.** 60 codes a minute from one network address, 3 devices waiting for one room, 30 for one tournament and
200 codes for one tournament. Director lets a request go after 5 minutes. There are 191 million codes, and
guessing one only puts a request in front of the director.

**When there is no code.** The internet connection is off, or the mailbox has not confirmed the code yet. The card
and Director's screen then leave it out. A director's own copy of the mailbox does not take part, because
`qbsheet.com/join` only asks the hosted one.

**Room link.** For a room that cannot connect at all.

1. The link holds, after the `#`: the tournament and game ids, that room's known games, teams, players and
   rules, how the director wants results sent (6.7), and a version number. It must not hold the pairing secret, because
   links get forwarded.
2. The director texts, emails or posts it, after a warning that anyone with it can see the player names.
3. Scorer reads the games from the link and saves them on the device. It never contacts Director or the
   mailbox. The page needs internet to open unless Scorer is already saved on that device.
4. Scorer shows the version, and an older link never replaces newer assignments. Director says when a room
   needs a new link, after rebracketing or a room change.

`crates/qb-link/src/room_link.rs` writes the link and `packages/link-client/src/room-link.ts` reads it. It is the
room's state as compressed JSON, in letters and digits only, so that nothing in a message ends it early. A
checksum catches a link that was cut short.

- **Versions.** Director remembers the version it last copied for each room (`crates/qb-hub/src/links.rs`). The
  number goes up only when something in the link changed after somebody was given it. Scores do not count as a
  change. Undoing goes back to the old number. A room with a device connected needs no new link.
- **A device already in the room** takes a newer link's games and stays joined, so its results are still signed.
- **A link for another room** asks before changing rooms.
- **After a game,** Scorer asks for one of the ways the director set up, or shows Send result if there is none.
- **Results** from a device that never joined are unsigned, so they go to "Needs you" (6.7). If it joins later
  with the room's code, its own log arrives and settles that.

**Length.** A room with 8 rounds and 5 players on each team needs under 1,900 letters. Discord allows 2,000 in a
message and GroupMe is reported to cut at 1,000, so Director suggests email for a link over 1,000. Tested in
Chromium and WebKit with `apps/director-v2/e2e/links.mjs`, not in real messaging apps.

### 6.13 Getting the director

A room presses **Get the director** and says why. It is one message, `call`, named by the time it was pressed, and
is sent again after every reconnect until the room or the director ends it. The director's screen shows it under
"Needs you" with **On my way** and **Done**, and the room is told which. It is kept in the tournament, so closing
Director does not lose it. Until Director has it, the room says so and to send someone. A device that only has a
room link has no button, because nothing would hear it.

### 6.14 Telling rooms something

**Send a message** on Run sends one line, up to 200 characters, to every room, to one, or to everyone who follows
QBSheet Live. It is part of the room's
state, so a room that was away gets it on reconnecting. Scorer shows it above the next game, or above the scoresheet
during one, until somebody presses **OK**. That is `seen`, named by the time the message was sent, and is sent again
after a reconnect until Director has it. Director shows which rooms have not read it, says before sending which
rooms have no device, and can take a message back. A message goes away after three hours. It is kept in the
tournament. Room links do not carry messages, because they would be old by the time they were opened.

### 6.15 The staff code

One code for the whole tournament. A desk card opens its room; the staff code opens a list of jobs. To the link
it is one more place beside the rooms, numbered 0, so joining, sealing, the mailbox and coming back after a lost
connection all work as they do for a room (`crates/qb-hub/src/staff.rs`, `src/director-link/staff`).

**Getting in.** Everyone says who they are, and a name alone never lets anybody in: a student can guess one.

| How                      | The director                                              | Needs                                     |
| ------------------------ | --------------------------------------------------------- | ----------------------------------------- |
| Scan the staff code      | Is not asked. The person then picks their name.           | A camera                                  |
| Type the staff code      | Compares a number and presses Allow, as for a room (6.12) | Internet                                  |
| Only a name, at `/join`  | The same                                                  | Internet, on the same network as Director |
| Director's address (6.4) | Presses Allow. It shows no number, so it is weaker        | The same Wi-Fi                            |

**With only a name.** The mailbox keeps which staff codes belong to Directors connected from each network, by a
hash of the network's address, for as long as they stay connected. `GET /v1/near` answers with the ones on the
asker's network. It learns no names of people or tournaments. If two tournaments share a network, the page asks for
the code. A phone on mobile data is on another network, so it needs the code too. Director can turn this off.

**Names are the staff list.** Director shows who is asking and what the list says about them. Signing in marks the
person as here. A name that is not on the list is added to it. Anyone let in may let in others only if the director
says so for that device, which is how the director's own phone or a deputy is set up.

**Jobs.** A device asks (`act`) and the hub decides, so what a device may do never depends on its page. Each act has
an id and is stored once. A device keeps what it has done until Director confirms it, also in the mailbox.

| Job               | Does                                                                           | Unless the director changes it |
| ----------------- | ------------------------------------------------------------------------------ | ------------------------------ |
| Score a room      | Becomes that room's device. If the room has one already, the director is asked | Always                         |
| Check in          | Ticks teams and staff                                                          | On                             |
| Help rooms        | Answers calls, moves buzzers, shows how far the round is                       | On                             |
| Type paper scores | Final scores for games in rooms that use paper and have none yet               | Off, because it counts at once |

Contacts' phone numbers and what each school owes stay on Director's computer until the director shares them.
Undo on Director passes over what staff did, as it does for results. A new staff code signs everyone out; rooms being
scored carry on.

Any helper can go to a room that called, but a call for a **Protest or rules question** (`ruling`) can only be ended by
somebody directing, or by the room. A helper pressing Done would leave the director not knowing there was a protest.

### 6.16 One computer runs a tournament

A tournament's file can be on several computers: a backup opened on a spare laptop, say. Only one runs it,
which means rooms talk to it. The file says which computer that is and holds a number, the time it took over.

- **Opening a copy elsewhere takes nothing over.** It shows the tournament and refuses changes, with two
  buttons. **Ask that computer** sends a request through the mailbox, and its director presses Hand over or
  Not now. **Run it here** takes over without asking, for a laptop that is lost or switched off.
- **The higher number wins.** Rooms send the highest they have heard and ignore a computer with a lower one.
  The mailbox turns it away. A computer that hears of a higher number from the mailbox, or from a device it
  let in, stands down: it stops answering rooms, publishing QBSheet Live and writing to the second backup
  place.
- **What it does not do.** It moves no data: hand over a copy made just before, or the director's latest
  changes stay behind, and Director warns when that is so. With no internet, an old laptop carries on with
  rooms that never heard from the new one. The request guards against accidents, not against somebody who has
  the file, who has all its keys.

### 6.17 More than one person directing

Two windows can be open on one tournament, and other devices can direct it.

- **Who did it.** Each change in the log can name the device it came from (`by`). One without a name was made at the
  computer that runs the tournament.
- **Undo is one list, newest first,** whoever made the change. One undo for each person would take away things that a
  later change by somebody else was built on. The button names a change by another person ("Undo Sam’s change: start
  round 4") and asks first. It sends the number of the change it named, so a change that arrives as it is pressed is
  never the one that is undone.
- **Old screens.** Every view has the number of the last change it shows, and a command says which number was on the
  screen it came from; if parts of the screen are behind each other, it is the furthest behind. For something that is
  filled in and then sent, that is when it was opened. Director refuses the
  command if, since then, another person directing changed anything, or something arrived about the same game, team,
  person or equipment. A score from another room is not a reason, except that brackets and ties depend on every score
  in the standings that decide them. The refusal says what changed and lets the person
  do it anyway (`crates/qb-engine/src/seen.rs`).

### 6.18 Directing from another device

Somebody the director chooses can use Director's own screens on a phone or in another browser. It is a window onto the
tournament on the laptop. The laptop is still the only computer that runs it, and its local API (3.3) stays closed to
the network.

- **Letting someone in.** Under Setup, Staff: **Let someone direct**, then who it is for. That makes a QR code, or a
  link for a computer with no camera. It works for one device, once, and stops working after 10 minutes. A person on
  the staff page cannot be given this by name, because anyone can pick a name there.
- **A key for each device.** The code (`#d=` and a card, as in 6.4) has its own number and secret, so each of these
  devices has its own place in the mailbox, sealed with a key that no other device has. The device also makes up a
  key before it first connects, and only that key works from then on. **Remove** ends one device, and a new staff code
  ends all of them.
- **What it can ask for.** The requests of the window, over the sealed connection: `ask` has a route and a body, and
  `answer` has what the API would have answered. `Core::do_asked` in `crates/qb-hub/src/directing.rs` lists the routes.
  Everything else is refused, so a new route is for the laptop only until somebody adds it there.
- **Only on the laptop:** opening, closing, importing and exporting tournaments; backups and printing; how rooms
  connect, the mailbox and QBSheet Live; saved rules, which belong to that computer; handing over to another computer;
  giving or ending this access, and a new staff code. The pages leave these out, and the hub refuses them.
- **Its screens come from the laptop.** The hub sends the pages it was installed with, so they always match it, and
  the device keeps them until they change. `apps/director-v2` is built a second time with `--mode away` for this, into
  one script and one stylesheet. They run in a sandboxed frame on qbsheet.com with no access to the games that Scorer
  keeps in that browser. A message port is all they have, and `transport.ts` uses it in place of the local API.
- **Views** are sent whole and compressed, at most once a second, and at most every 3 seconds when only live scores
  changed.
- **When the laptop cannot be reached,** the last screen stays, with the time it is from, and its controls are off.
  Nothing is kept to send later: a round started ten minutes late, by a phone that came back into range, is worse than
  one that was not started. If the connection goes between a request and its answer, the device connects again and asks
  whether that request was carried out (`was-done`), and shows the answer. It never sends the request again.
- **Noticing.** A request without an answer for 8 seconds counts as a lost connection. Through the mailbox, these
  devices check every 15 seconds, and only while the page is on the screen. Rooms still check once a minute.
- **A sound when a room calls,** and a vibration where the browser has one, which iPhones do not. It works only while
  the page is open. There are no push notifications. A button in the bar turns it off. Staff who help rooms (6.15) have
  the same sound with a switch under Help rooms. The laptop makes no sound, because teams may be playing near it.
- **Handing over.** Access is in the tournament file, and the device follows the computer with the highest number, as
  rooms do (6.16). It never offers to run the tournament. If the other computer opened a copy made before somebody was
  let in, they need a new code there. A copy made before somebody was removed still lets them in.

## 7. The app

Three places. V1 has twelve.

### 7.1 Setup

1. **Paste your teams.** One per line, or drop in a YellowFruit, SQBS, QBJ or CSV file. "Greenwood A" and
   "Greenwood B" become one school automatically. No dialogs.
2. **How many rounds and rooms?** Two numbers, already filled in with a sensible guess.
3. **Pick a plan** (section 5.2).
4. **How will rooms keep score?** QBSheet (already chosen), Paper or Another app. It applies to every room,
   and any room can be changed at any time, including during a round. It only changes what Director shows and
   prints: a device with the room's code can always connect.
   - **QBSheet** asks two more questions, with the recommended answer marked and what each one gives up side by
     side. What to do if a room can't connect is folded away: Send file, Copy as text, and Import results.
     - **How will rooms connect?** Automatic (recommended) uses the mailbox and moves to a direct connection.
       This Wi-Fi only turns the mailbox off. Room links gives each room its games in a link (6.12) in place of
       a code, and the mailbox stays on for a room that can connect after all.
     - **How will results reach you?** A Google Form is recommended with every one of them, after every game, also
       when results arrive by themselves. It opens filled in, so it costs the scorekeeper one press, and a result
       that arrives twice is counted once.
     - **Done choosing** folds the questions into one line, with Change beside it.
   - **Paper:** a scoresheet for each game and a blank one. Scores are typed on the Run screen.
   - **Another app:** how to export QBJ and where to import it. Name an app here only after testing a real
     export from it.
   - **QBSheet Live** is below this and separate, because it is for spectators.
5. **Print** the schedule, desk cards or scoresheets, and door signs. A desk card has the room's code, its games
   and what to do after each game. A door sign never has the code.

**Add divisions**, under the list of teams, suggests who goes where from a JV mark or a name such as "Greenwood JV". A
list with a division column, and a file whose groups are named like divisions, can bring them in. After that, Teams has a
heading for each. Format and Packets show one division at a time, Schedule shows all of them, and **Next** waits until
each has a format.

Rosters, packets, staff and times can be added now, later or never. Nothing is red because it is empty.

**For the day** is a second group under the four steps. Every page in it is optional.

- **Staff** has two lists. Rooms shows who moderates and keeps score in each, and People shows who has arrived,
  where they are and their phone number. A name in a room is there for the whole day, with the rounds that differ
  under it. Director can fill empty rooms, and trade moderators so that nobody reads for their own school where
  that can be avoided.
- **Equipment** says which room each buzzer set is in, whose it is, and what is spare, broken or given back.
- **Check-in and fees**, also on other devices with the staff code (6.15), ticks off teams and adds up each school's bill, with a discount for each buzzer set and
  staff member it brought. Director records what was paid. It never takes a payment.
- **Checklist** starts with the usual jobs before, during and after a tournament, and can be changed.

Staff names go to the room, the printed scoresheets and the exported files. Phone numbers stay
out of all three, and out of QBSheet Live.

### 7.2 Run

One screen for the day: rounds across the top including lunch, every room in the middle, the next round at
the bottom.

- Each room shows its teams, live score, question number and one state: Not started, Playing, Final,
  Needs you, No contact.
- **"Needs you" is the only red**, and each one has its answer on the same row.
- A round still being played is normal and looks normal.
- **"Round 6 still needs"** lists teams and staff who have not arrived, and rooms without a moderator or buzzers.
  It never stops a round from starting, and only shows what the director has chosen to keep track of.
- A room that says its buzzers are broken can be sent the spare set from the same row. One missing a team shows
  that team's phone number.
- **Start Round 6** is one button. If Round 5 still has games, it says which rooms and what that affects. A
  result that arrives early does not take the button away while other rooms are waiting.
- **Open protests** lists games that count while a protest in them waits, whatever round is on screen, with **Score
  stands** and **Change score**. It is not red, because nothing has to be done yet.
- With divisions, a round's games are grouped under each one's name. Brackets and ties are asked about for every
  division at once, and a round waits only for the brackets it needs. Scorer, the schedule, desk cards, door signs and
  scoresheets name the division, because a room can have another one next round.
- "No contact" is grey, with the time last heard. The room is probably fine.
- Typing a score by hand is always available on the row.

#### Where the director is

Hosting guides agree that a director should have as little as possible to do on the day, and needs somebody for
check-in and somebody for statistics. So nothing on the day may need the director to be at the laptop, except deciding.

| When            | The director is                              | The laptop               | Who does the work instead                                                  |
| --------------- | -------------------------------------------- | ------------------------ | -------------------------------------------------------------------------- |
| Before check-in | Unlocking rooms and testing buzzers          | At the desk or in a bag  | Staff sign in as they arrive, which ticks them off. Someone places buzzers |
| Check-in        | Finding a missing moderator, meeting coaches | At the desk              | Two or three students tick off teams, each on a phone                      |
| Rounds          | At the desk, or in a room settling a protest | At the desk, often alone | Rooms send results. A helper answers calls. Rooms see who is on the way    |
| Lunch           | At the desk, rebracketing                    | Needed                   | A helper chases the last paper scores and types them                       |
| End             | Giving prizes                                | Showing standings        | Staff give back buzzers                                                    |

### 7.3 Standings

Teams, players and brackets; tie explanations in words ("Greenwood is ahead of Riverton on head to
head"); awards, reports, exports and QBSheet Live. With divisions, a switch chooses whose. A file is saved for one
division and has its name, and the web pages have a folder for each.

### 7.4 Checks before calling a screen done

Usable at 1366×768. Works by keyboard. Readable from a metre away. No state shown by colour alone. A
person who has run a tournament but never seen Director finishes setup without help.

## 8. Moving from V1

| V1                                                      | V2                                                                                                                                               |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `packages/tournament-formats` (YFT, SQBS, QBJ, reports) | Kept. Called from the UI at first, ported only if needed                                                                                         |
| `packages/ui`                                           | Kept                                                                                                                                             |
| QBSheet Live                                            | Kept. Gets a new adapter from hub views                                                                                                          |
| `src/director`, `apps/director`                         | Deleted                                                                                                                                          |
| `crates/qbtcp-server`                                   | Deleted                                                                                                                                          |
| `crates/tournament-store`                               | Deleted                                                                                                                                          |
| Scorer's scoring code                                   | Unchanged                                                                                                                                        |
| Scorer's `useConnectedRuntime`, `ResultDelivery`        | Replaced by `link-client` and deleted                                                                                                            |
| V1 tournament files                                     | Opened by an importer (`setup/readOld.ts`), with teams, games and box scores. The original is not changed. V1's raw `.json` backups are not read |

## 9. Build order

Each phase ends with something a person can use.

| Phase                        | Delivers                                                              | Done when                                                                                                            |
| ---------------------------- | --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| **0. Protect today's users** | Fix the V1 Scorer bugs that can strand a final                        | A final survives a closed tab and a rejected credential                                                              |
| **1. One thin slice**        | Hub, QBLink, link client and a plain Run screen for one round robin   | Two real iPads, a Chromebook, a phone and a Windows Director finish a ten-team day with the Wi-Fi switched off twice |
| **2. The normal Saturday**   | Setup, Run, Standings, printing, QR hand-in, wave 1 formats           | An outside director sets up ten teams in two minutes and runs a mock day                                             |
| **3. Real brackets**         | Wave 2 formats, manual repair, V1 import, reports                     | Every wave 1–2 golden tournament matches exactly                                                                     |
| **4. Replace V1**            | Signed installers for Mac and Windows, QBSheet Live, a full rehearsal | It runs a real tournament                                                                                            |
| **5. Everything else**       | Waves 3 and 4                                                         | Per format                                                                                                           |

Where each phase stands:

| Phase | Built                                                                                                         | Still needed                                                                                  |
| ----- | ------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| 0     | All of it                                                                                                     | Nothing                                                                                       |
| 1     | All of it, plus the internet connection, joining with a code, results as codes, text or files, and room links | The ten-team day on real iPads, a Chromebook, a phone and Windows, and the mailbox put online |
| 2     | All of it                                                                                                     | An outside director trying it                                                                 |
| 3     | All of it, plus building a format, box scores, tiebreakers and saving `.yft`                                  | Real published tournaments to compare with (5.4)                                              |
| 4     | Installers for Mac, Windows and Linux, and QBSheet Live                                                       | Signing certificates, updates, a rehearsal and a real tournament                              |
| 5     | Wave 3, and the parts of wave 4 that are only scoring rules                                                   | Three-sided games and individual events                                                       |

Phase 1 comes before the rich engine because the connection is the largest unknown. Its test list
includes the things a lab cannot fake: Windows Firewall, real school Wi-Fi, iPad sleep, Firefox, and a
managed Chromebook.

## 10. Testing

- **Engine:** golden tournaments, random tournaments, log replay.
- **Link:** a simulated network that drops, repeats, delays and reorders messages, with both sides killed
  at random. Afterwards every scored event must be on Director exactly once.
- **Whole days:** `apps/director-v2/e2e/day.mjs` plays a ten-team tournament through the real programs, and
  `trouble.mjs` breaks a room mid-game: a dead device, two tabs, a removed device, a moved game.
  `internet.mjs` plays with local connections blocked, `services.mjs` breaks the services around it, and
  `rooms.mjs` changes how rooms keep score. `files.mjs` finishes a round with no connection and imports a form's
  responses, a pasted email, and files that are good, repeated, edited, cut short, unfinished or from another app. `codes.mjs`
  shows results as codes and scans them with a stand-in camera. `changes.mjs` changes the rules, rooms, format and computer while rooms are scoring.
  `links.mjs` scores a game from a room link with everything else unreachable. `paper.mjs` types a paper
  scoresheet, `saturday.mjs` has a late team, a wrong packet, a wrong name and a game in parts, `games.mjs` opens finished tournaments and settles ties, `formats.mjs` builds formats,
  `desk.mjs` runs the staff, equipment, check-in and checklist, `directing.mjs` runs rounds and Setup from a phone while the laptop goes away and comes back, `staff.mjs` signs phones in with the staff code and
  with only a name, `told.mjs` leaves a protest open, messages rooms and loses the second backup place, and
  `crash.mjs` kills the hub with 40 rooms connected. `divisions.mjs` plays a Varsity and JV day to two champions, and opens each
  division's files again. `mended.mjs` has a double forfeit, loses a room and corrects a score after the brackets.
- **Installed app:** `app.mjs` drives the packaged program: it kills the hub, then the window, opens the app twice,
  and checks what the page may do. V1's allow list is missing 16 of its 47 native commands, and its browser-only
  tests could not notice.
- **On every pull request:** `.github/workflows/director-v2.yml` plays every whole day in Chromium, and builds,
  installs and runs the app on Mac, Windows and Linux. The installers can be downloaded from that run. The days
  have been played in WebKit by hand and are not yet part of CI.
- **Still by hand:** real devices before each release, and 60 rooms for eight hours with the window minimised.

## 11. Still open

1. Does route 1 work on a real iPad, in Firefox, and through Windows Firewall? Phase 1 answers this first.
   If WebRTC fails on real iPads, WebTransport becomes the main route there.
2. Should a second laptop be able to follow along as a live spare? Left out for now; backups cover it.
