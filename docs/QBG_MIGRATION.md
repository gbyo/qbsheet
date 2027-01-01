# Migration: `.qbg` → QBJ

QBSheet still reads `.qbg` game files. It writes only QBJ.

## Part 1 — the `.qbg` game package

### What `.qbg` was

`IGamePackage`, with `format: "quizbowl-game"` and `version: 1`, carried the tournament identity and
name, the scheduled match identity, the round, the round revision, the room, both rosters, the
scorekeeper format, the room procedure, and a handoff instruction.

The format is retired for one reason. QBJ already represents almost all of that content. `Tournament`,
`Round`, `Team`, `Player`, and `ScoringRules` have had standard representations throughout. A second
schema for them meant a second parser, a second set of defects, and a second opportunity for the
network path and the file path to disagree.

### Field-by-field disposition

| `.qbg` field | Becomes |
| --- | --- |
| `tournament.key` | `Tournament.id` |
| `tournament.name` | `Tournament.name` |
| `scheduledMatchId` | `Match.id` |
| `round.number`, `round.name` | `Round`, with a `Phase` |
| `round.packetName` | The packet identity on the round |
| `round.revision` | `_qbtcp.round_revision` — no QBJ equivalent |
| `room.name` | `Match.location` |
| `room.id` | `_qbtcp.room_id` — a stable identifier, where it differs in kind from `location` |
| `left`, `right` rosters | `Registration`, `Team`, and `Player` objects |
| `left.startingLineup` | The standard QBJ lineup representation on the `Match` |
| `scorekeeperFormat` | `ScoringRules`, except `timed`, which becomes `_qbtcp.scorekeeper.timed` |
| `procedure` | `_qbtcp.procedure` — operations rather than scoring; no QBJ equivalent |
| `handoffInstruction` | `_qbtcp.handoff_instruction` — no QBJ equivalent |

Five fields survive as extension data. QBJ already expressed everything else.

### Support timeline

| Capability | QBSheet | Tournament control |
| --- | --- | --- |
| **Read** official serialized `.qbj` | Yes | Yes |
| **Read** Match-only `.qbj`, in the MODAQ style | Yes | Yes |
| **Read** legacy `.qbg` | Yes — retained | Not applicable |
| **Write** `.qbj` | Yes — the only output | Yes — assignments |
| **Write** `.qbg` | No | No — stops on this change |

Tournament control writes QBJ assignments and no longer generates `.qbg`. QBSheet retains
`.qbg` import, so that a director who holds a folder of them loses no access.

When a scorekeeper opens a `.qbg` file, QBSheet shows a small note that does not block:

> **Legacy QBSheet game file**
> This file is supported, but new assignments use QBJ.

The note is not a dialog, and it does not interrupt scoring. Internally QBSheet converts the file to
`GameDefinition` through the same validation rules as every other input.

### `GameDefinition` is internal

`IGamePackage` was a public file specification. `GameDefinition` is not, and that difference is the
substantive change rather than the new name.

QBSheet never writes `GameDefinition` to disk and never sends it over the network, and it carries no
public version contract. It exists so that one parser serves every input, and
so that the scorer builds against exactly one thing.

## Part 2 — what a director sees

Before:

```
Tournament Scoring/
  Room 204/
    TO SCORE/
      Round 4 — Ninety Six vs Greenwood.qbg
```

After:

```
Tournament Scoring/
  Room 204/
    TO SCORE/
      R04_Room-204_Ninety-Six_vs_Greenwood.assignment.qbj
```

The workflow does not change. Tournament control still writes one file per scheduled match, still writes only the
released round, still pre-generates no match that depends on a rebracket, and still groups by room.

Any QBJ tool can open the file.

## See also

- [`QBJ_ASSIGNMENT_PROFILE.md`](QBJ_ASSIGNMENT_PROFILE.md) — the QBJ profile and the `_qbtcp` extension
