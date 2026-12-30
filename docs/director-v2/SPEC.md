# Director V2

Status: draft for review, 2026-12-26. Nothing here is built except the
[link prototype](link-prototype/README.md).

Director V2 is a new program, not a refactor. V1 keeps working until V2 can run a real tournament.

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

| #   | Decision                                                                                                            | Why                                                                                                   |
| --- | ------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| 1   | The engine is a separate Rust program, `qbsheet-hub`.                                                               | It owns the tournament. A web page that can be suspended or reloaded must not.                        |
| 2   | Tauri 2 stays, only as a window that starts the hub and shows the UI.                                               | It has no tournament logic, so replacing it later is cheap.                                           |
| 3   | The UI stays React and TypeScript.                                                                                  | The existing components carry over.                                                                   |
| 4   | QBTCP is dropped from Director. **QBLink** (section 6) replaces it.                                                 | QBTCP is plain HTTP polling. Browsers block that from `https://qbsheet.com`, and it can lose a final. |
| 5   | Scorer reaches Director over WebRTC first and WebTransport second, on the local network, with no server in between. | Tested: section 6.2.                                                                                  |
| 6   | A QR code can carry a whole finished game.                                                                          | It needs no network at all.                                                                           |
| 7   | An internet mailbox is optional, off by default and built last.                                                     | It covers Wi-Fi that isolates devices. The old relay was removed on purpose; this must stay small.    |
| 8   | Every change is an event in an append-only log.                                                                     | Undo, history, crash recovery and sync all come from one mechanism.                                   |

### One consequence to know about

QBTCP is also how Scorer talks to the current Director. Scorer **keeps its QBTCP client, frozen and in its
own folder** (`src/integrations/qbtcp`), until V2 replaces that Director. Nothing in V2 uses it.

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
  src-tauri/    Starts and supervises the hub. File dialogs, printing, updates. Nothing else.
  src/          React UI.
packages/
  link-client/  QBLink for Scorer. Used by nothing else.
  hub-types/    TypeScript types generated from Rust. Never edited by hand.
```

Rules that keep this from becoming the old mess, each enforced in CI:

- `qb-engine` may not depend on tokio, SQLite, Tauri, `std::time` or `rand`. Seeds and times arrive as inputs.
- The UI never calculates standings, readiness or eligibility. It draws what the hub sends.
- The UI changes things only by sending a command.
- Tauri exposes no tournament commands.
- No source file over 800 lines. `useDirectorController.ts` is about 9,000.

### 3.2 Hub and window are separate processes

The Tauri app starts `qbsheet-hub` and restarts it if it dies. If the window closes during a live round,
the hub keeps running and shows a tray icon. The hub can also run with no window, for example on a spare
laptop.

One hub holds one tournament file. A lock file stops a second hub from opening it.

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
  are on the same computer, so Run also offers **Save a copy** for a USB stick, and the first screen opens one.

V1 rewrites the whole tournament twice on every save. V2 appends one row.

## 4. Engine

```rust
fn decide(state: &Tournament, command: Command) -> Result<Vec<Event>, Refusal>;
fn apply(state: Tournament, event: &Event) -> Tournament;
fn view(state: &Tournament, screen: Screen) -> View;
```

These three functions are the whole public surface. The same events always produce the same tournament,
which is what makes every bug report replayable.

**Undo** adds a compensating event. It never removes one. Undoing something later work depends on is
refused with the name of what depends on it. Numbers of teams, rooms and games are never used again, even
after an undo, because a room may still be scoring a game that was undone. A saved copy can be older than
what rooms are scoring, so opening one skips ahead, and any number a room mentions is taken.

**Once a game has started**, a change that would make a new schedule asks first. A new room or more time does
not touch the schedule. Each game keeps the rules it began with. After the first score, the format is fixed.

**Overrides** (a moved team, a hand-set placement, a corrected score) are events with a reason and an
author. The calculated value stays visible beside them.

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

Wave 4 needs new screens in Scorer as well. Until those exist, Director can schedule and rank such games
with the score typed in.

**Not covered:** Scobol Solo's nine-player final, and Knowledge Bowl's room-strength bonus. Those need
hand-entered results. Any schedule can also be repaired by hand, because real tournaments break.

### 5.4 Golden tournaments

Real published tournaments are the test suite. Each is a file with the teams, the results and the known
final standings. The engine must reproduce it exactly.

Wave 1–2: ACF schedules for 5, 10, 12, 14, 17, 21 and 24 teams; YellowFruit 21-team schedules in 12 and
14 rounds; a PACE five-way tie. Wave 3: PACE NSC (72 teams), HSNCT and MSNCT cards, a 16-team double
elimination. Wave 4: one state-association game format each.

Random tournaments are tested too. Whatever the format: nobody plays twice in a round, nobody hears a
packet twice, every game has two different teams, every ranking is complete, and replaying the log gives
the same state.

## 6. QBLink: how Scorer and Director talk

### 6.1 The idea

Scorer saves each action on the device first. A background sender keeps offering it to Director, by any
route, until Director says it is on disk. **Routes can fail in any order. The log does not care which one
delivered an entry, or how many times.**

### 6.2 Routes

Scorer tries these at the same time and uses whatever works:

| #   | Route                                              | Needs                  | Covers                                     |
| --- | -------------------------------------------------- | ---------------------- | ------------------------------------------ |
| 1   | **WebRTC direct**                                  | Same network           | Normal case, all modern browsers           |
| 2   | **WebTransport** with a pinned certificate         | Same network           | Browsers where route 1 fails               |
| 3   | **Scorer served by Director** at `http://<laptop>` | Same network           | No internet and Scorer never opened before |
| 4   | **QR hand-in**                                     | A camera               | No network at all                          |
| 5   | **File**                                           | USB or AirDrop         | Broken camera                              |
| 6   | **Internet mailbox** (optional, last)              | Internet on both sides | Wi-Fi that blocks device-to-device traffic |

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
- **Chromebook, laptop:** type the short address, such as `192.168.7.137:4780`, and pick the room. That
  page then opens the same `qbsheet.com/j#…` link.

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
op     = begin(teams, rules, at) | add(event, after) | replace(event) | remove(eventId) | roster(team, players) | summary | final(qbj)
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
5. Messages are at most 16 KB. Larger entries are split.
6. If another device takes over, it copies the acknowledged log and starts its own, linked to the first.

### 6.6 Director → Scorer: the room state

Not a log. Director sends the room's whole current state with a revision number, and the newest wins. A
device that was away for an hour needs one message.

It contains: this game, **every later game already known for this room**, rosters, game format, packet
names, decisions on results already sent, and messages.

Sending later games in advance matters. In a round robin the room has its whole day, so it can start
Round 6 even if the network died in Round 5. If the next game was not known, the scorekeeper starts it by
hand, and Director matches it by teams and round afterwards.

### 6.7 QR hand-in

When a final is not acknowledged after 20 seconds, Scorer shows **"Show code to Director"**. The code
holds the complete game. Director scans it with the laptop camera, or **any connected Scorer can scan it
and pass it on**, so a runner with a phone can clear a whole hallway.

A simulated 28-tossup game with names, teams and an authentication code compresses to about 630 bytes, which fits a
mid-size code. Longer games use a few codes that alternate. The bundle is authenticated with the device's
secret, and goes through the same rules as any other entry, so scanning it twice is harmless.

### 6.8 What the scorekeeper sees

| Status                      | Means                                          |
| --------------------------- | ---------------------------------------------- |
| **Saved here**              | On this device. Director does not have it yet. |
| **Director has it**         | On Director's disk. Safe to close the tab.     |
| **Accepted**                | Counted in the standings.                      |
| **Director needs to check** | Received, and a person is looking at it.       |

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
| Whole network fails                        | QR hand-in.                                                                                                                          |

### 6.10 Security

The threat is a bored student on the school Wi-Fi, not a government.

- The QR code pins Director's identity, so nobody can pretend to be Director to a device that scanned it.
  A typed address is weaker: that first page is plain HTTP, so Scorer and Director both show a
  six-digit code to compare. Each side commits to its key before seeing the other's, so an attacker cannot
  search for a key that gives the same code.
- All traffic is encrypted. V1 sends results in plain text.
- A device can write only its own logs and read only its own room.
- Connection attempts are rate-limited, and rejected before memory is spent on them.
- Director can remove a device. Its earlier results remain.
- Packet text is never sent over QBLink.

### 6.11 The optional mailbox

A small Cloudflare service that stores encrypted entries it cannot read. Director's QR code holds the key.
It has two jobs: pass entries when devices cannot see each other, and introduce the two sides so that a
direct connection can form through a firewall. Its database is never the truth, and only a real `ack` from
Director counts. If it needs accounts, tournament logic or more than about 500 lines, we stop.

## 7. The app

Three places. V1 has twelve.

### 7.1 Setup

1. **Paste your teams.** One per line, or drop in a YellowFruit, SQBS, QBJ or CSV file. "Greenwood A" and
   "Greenwood B" become one school automatically. No dialogs.
2. **How many rounds and rooms?** Two numbers, already filled in with a sensible guess.
3. **Pick a plan** (section 5.2).
4. **Print** the schedule and the room cards.

Rosters, packets, staff and times can be added now, later or never. Nothing is red because it is empty.

### 7.2 Run

One screen for the day: rounds across the top including lunch, every room in the middle, the next round at
the bottom.

- Each room shows its teams, live score, question number and one state: Not started, Playing, Final,
  Needs you, No contact.
- **"Needs you" is the only red**, and each one has its answer on the same row.
- A round still being played is normal and looks normal.
- **Start Round 6** is one button. If Round 5 still has games, it says which rooms and what that affects.
- "No contact" is grey, with the time last heard. The room is probably fine.
- Typing a score by hand is always available on the row.

### 7.3 Standings

Teams, players and brackets; tie explanations in words ("Greenwood is ahead of Riverton on head to
head"); reports, exports and QBSheet Live.

### 7.4 Checks before calling a screen done

Usable at 1366×768. Works by keyboard. Readable from a metre away. No state shown by colour alone. A
person who has run a tournament but never seen Director finishes setup without help.

## 8. Moving from V1

| V1                                                      | V2                                                                  |
| ------------------------------------------------------- | ------------------------------------------------------------------- |
| `packages/tournament-formats` (YFT, SQBS, QBJ, reports) | Kept. Called from the UI at first, ported only if needed            |
| `packages/ui`                                           | Kept                                                                |
| QBSheet Live                                            | Kept. Gets a new adapter from hub views                             |
| `src/director`, `apps/director`                         | Frozen now except for lost-data bugs. Deleted at the end of phase 4 |
| `crates/qbtcp-server`                                   | Deleted with V1                                                     |
| `crates/tournament-store`                               | Not reused; only its own tests use it                               |
| Scorer's scoring code                                   | Unchanged                                                           |
| Scorer's `useConnectedRuntime`, `ResultDelivery`        | Replaced by `link-client`; the old path stays for the current Director  |
| V1 tournament files                                     | Opened once by an importer. The original is never modified          |

## 9. Build order

Each phase ends with something a person can use.

| Phase                        | Delivers                                                              | Done when                                                                                                            |
| ---------------------------- | --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| **0. Protect today's users** | Fix the V1 Scorer bugs that can strand a final                        | A final survives a closed tab and a rejected credential                                                              |
| **1. One thin slice**        | Hub, QBLink, link client and a plain Run screen for one round robin   | Two real iPads, a Chromebook, a phone and a Windows Director finish a ten-team day with the Wi-Fi switched off twice |
| **2. The normal Saturday**   | Setup, Run, Standings, printing, QR hand-in, wave 1 formats           | An outside director sets up ten teams in two minutes and runs a mock day                                             |
| **3. Real brackets**         | Wave 2 formats, manual repair, V1 import, reports                     | Every wave 1–2 golden tournament matches exactly                                                                     |
| **4. Replace V1**            | Signed installers for Mac and Windows, QBSheet Live, a full rehearsal | It runs a real tournament with V1 beside it. Then V1 is deleted                                                      |
| **5. Everything else**       | Waves 3 and 4, the mailbox                                            | Per format                                                                                                           |

Phase 1 comes before the rich engine because the connection is the largest unknown. Its test list
includes the things a lab cannot fake: Windows Firewall, real school Wi-Fi, iPad sleep, Firefox, and a
managed Chromebook.

## 10. Testing

- **Engine:** golden tournaments, random tournaments, log replay.
- **Link:** a simulated network that drops, repeats, delays and reorders messages, with both sides killed
  at random. Afterwards every scored event must be on Director exactly once.
- **Whole days:** `apps/director-v2/e2e/day.mjs` plays a ten-team tournament through the real programs, and
  `trouble.mjs` breaks a room mid-game: a dead device, two tabs, a removed device, a moved game.
  `changes.mjs` changes the rules, rooms, format and computer while rooms are scoring.
- **Real browsers:** Chrome, WebKit and Firefox on every pull request; real devices before each release.
- **Load:** 60 rooms for eight hours with the window minimised.
- **Installed app:** tests run against the packaged program, not only a dev server. V1's allow list is
  missing 16 of its 47 native commands, and its browser-only tests could not notice.

## 11. Still open

1. Does route 1 work on a real iPad, in Firefox, and through Windows Firewall? Phase 1 answers this first.
   If WebRTC fails on real iPads, WebTransport becomes the main route there.
2. When does the current Director retire? Scorer's QBTCP client goes with it.
3. Should a second laptop be able to follow along as a live spare? Left out for now; backups cover it.
