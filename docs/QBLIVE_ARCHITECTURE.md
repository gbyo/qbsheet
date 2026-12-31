# QBSheet Live — architecture

Where QBSheet Live's parts are and how they fit together.

> **QBSheet Director runs the tournament. QBSheet Live publishes the tournament.**

---

## 1. The whole system

```
                    PRIVATE / AUTHORITATIVE
                    ───────────────────────

   Scorers  ──── QBLink ───▶  QBSheet Director  (crates/qb-hub)
   (browser)                  the tournament file, scheduling,
                              results, standings
                                              │
                               only the facts a public page may use
                                              │
                               a publishing thread of its own
                                              │
                    ═══════════════════════════╪═══════════════════════
                     PUBLIC / OPTIONAL         ▼

                        The tournament's own QBLive backend
                        ── in the director's Cloudflare account ──
                        Worker + SQLite Durable Object + WebSocket
                                   │
                    ┌──────────────┼───────────────┐
                    ▼              ▼               ▼
              Live Web        Live iOS        App Clip
              (apps/live-web) (ios/)          (ios/)
                                   │
                                   │ optional
                                   ▼
                        push.qbsheet.com  (apps/qblive-push)
                                   │
                                  APNs
```

**No tournament byte passes through QBSheet infrastructure.** `live.qbsheet.com` is an assets-only
Cloudflare Worker: Workers Static Assets serves the Vite build, and its SPA fallback maps `/t/*` to
`index.html` while preserving the bootstrap URL. It has no request handler and only tells a client
where the tournament's backend is before getting out of the way. `push.qbsheet.com` is the separate
dynamic APNs Worker and exists only because an APNs provider key cannot be distributed.

---

## 2. What Director publishes

[`crates/qb-hub/src/live.rs`](../crates/qb-hub/src/live.rs) builds the snapshot from a copy of the
tournament made of named parts, so something added to a tournament later stays private until someone
decides otherwise. It holds the teams, rooms, started rounds, final scores and standings. It holds no
player names and no individual statistics.

Publishing never holds up the tournament. Newer facts replace older ones while the page is slow or
unreachable, and Director retries until the newest arrive.

---

## 3. Components

| Component          | Path                             | Notes                                                              |
| ------------------ | -------------------------------- | ------------------------------------------------------------------ |
| Publisher          | `crates/qb-hub/src/live.rs`      | Claims a backend, publishes snapshots, takes old pages down        |
| QBLive protocol    | `packages/qblive-protocol`       | Types, bounded validators, bootstrap URL, client, schema, fixtures |
| Public projection  | `packages/qblive-projection`     | Builds the shared fixtures, plus section diffing                   |
| Activity shards    | `packages/qblive-activity`       | The compact broadcast encoding and its size measurements           |
| Conformance suite  | `packages/qblive-conformance`    | Hosting-neutral contract; full, local and basic profiles           |
| Cloudflare backend | `apps/qblive-backend-cloudflare` | Worker + SQLite Durable Object, "Deploy to Cloudflare" ready       |
| Push gateway       | `apps/qblive-push`               | The APNs boundary and nothing else                                 |
| APNs prototype     | `apps/qblive-push-prototype`     | The transport probe; results in `QBLIVE_PUSH_PROTOTYPE.md`         |
| Live Web           | `apps/live-web`                  | The spectator page                                                 |
| iOS app + App Clip | `ios/`                           | SwiftUI, one shared dependency-free package                        |

---

## 4. Documents

|                                                                                              |                                                                                                              |
| -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| [`QBLIVE.md`](QBLIVE.md)                                                                     | The normative QBLive v1 specification                                                                        |
| [`QBLIVE_SERVER_CONTRACT.md`](QBLIVE_SERVER_CONTRACT.md)                                     | The hosting-neutral server contract: Cloudflare and a static host are implementations, not separate products |
| [`QBLIVE_IOS.md`](QBLIVE_IOS.md)                                                             | iOS targets, AASA, App Store Connect checklist                                                               |
| [`QBLIVE_ACTIVITY.md`](QBLIVE_ACTIVITY.md)                                                   | Sharding, measured payload sizes, cadence                                                                    |
| [`QBLIVE_PUSH_PROTOTYPE.md`](QBLIVE_PUSH_PROTOTYPE.md)                                       | The APNs transport measurement and its verdict                                                               |
| [`QBLIVE_LOAD.md`](QBLIVE_LOAD.md)                                                           | Load results, the measurement artifact, channel modelling                                                    |
| [`../apps/qblive-backend-cloudflare/README.md`](../apps/qblive-backend-cloudflare/README.md) | Deploying a tournament backend                                                                               |
| [`../apps/qblive-push/README.md`](../apps/qblive-push/README.md)                             | The push gateway                                                                                             |
