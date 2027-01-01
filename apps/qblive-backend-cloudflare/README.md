# QBLive backend — Cloudflare reference implementation

A Cloudflare Worker and SQLite Durable Object that serves [QBLive v1](../../docs/QBLIVE.md) for one
tournament.

Nobody has to deploy this. QBSheet runs a copy for everyone, from the same code: see
[`deploy/live`](../../deploy/live/README.md). This page is for a director who wants one in their own Cloudflare
account. QBSheet has no access to that copy and does not pay for it, and it does not get updates by itself.
Director says when it is out of date.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/gbyo/qbsheet/tree/main/apps/qblive-backend-cloudflare)

---

## What it costs

Nothing for most tournaments: it runs on Cloudflare's free plan. One tournament is one SQLite Durable Object,
which the free plan includes, and the WebSockets hibernate between updates, so idle phones cost nothing.

The free plan allows 100,000 requests a day for the **whole account**. A page with thousands of visitors can
use that up, and then it stops until midnight UTC. Your tournament is not affected: Director never waits for
this page, and rooms do not use it. For a very large audience, use Workers Paid. A director who does not
want a Cloudflare account can use Director's [local-only mode](../../docs/QBLIVE.md#14-local-only-mode) or
any other QBLive-compatible host.

## Deploying

1. Click **Deploy to Cloudflare** above. Cloudflare clones the repository, reads `wrangler.jsonc`,
   provisions the Durable Object, and deploys.
2. Cloudflare asks for `QBLIVE_SETUP_TOKEN`. Director V2 makes one for you under **Setup → Rooms → QBSheet
   Live → Change → Use my own**. Otherwise paste any long random string, and keep it.
3. Copy the deployed Worker URL (`https://qblive-backend.<subdomain>.workers.dev`).
4. Paste the URL and the setup token into Director.

Director exchanges the setup token for a credential for that one tournament. The exchange cannot be repeated
for the same tournament. The same copy and token also work for your next one.

## Deploying by hand

```bash
npm install
npx wrangler secret put QBLIVE_SETUP_TOKEN
npx wrangler deploy
```

## Endpoints

Public, unauthenticated, CORS `*`:

```
GET /qblive/v1/tournaments/{publicationId}/manifest
GET /qblive/v1/tournaments/{publicationId}/snapshot
GET /qblive/v1/tournaments/{publicationId}/events?after={revision}&limit={n}
GET /qblive/v1/tournaments/{publicationId}/stream        WebSocket
```

Authenticated with the management credential:

```
POST   /qblive/v1/manage/claim
PUT    /qblive/v1/manage/tournaments/{id}/snapshot
POST   /qblive/v1/manage/tournaments/{id}/sections
POST   /qblive/v1/manage/tournaments/{id}/announcements
POST   /qblive/v1/manage/tournaments/{id}/finalize
POST   /qblive/v1/manage/tournaments/{id}/unpublish
DELETE /qblive/v1/manage/tournaments/{id}
```

The public routes are read-only: a `PUT` to one is answered `405`, credential or not.

## What it stores

Only the sanitized public projection Director sends it — the same JSON any spectator can fetch —
plus a replay window of the last 256 revisions and a SHA-256 hash of the management credential.
It never sees the tournament's private state; see
[the projection boundary](../../docs/QBLIVE.md#9-the-public-projection-is-a-boundary).

## Development

```bash
npm install
npm test          # runs inside real workerd against the real wrangler.jsonc
npm run dev
```

`src/protocol/` is generated from `packages/qblive-protocol` so this directory is self-contained and
deployable straight from the repository — "Deploy to Cloudflare" cannot resolve monorepo workspace
packages. `npm run check-protocol` fails when the copy has drifted, and CI runs it.
