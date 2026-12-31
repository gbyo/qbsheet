# QBSheet internet mailbox

A Cloudflare Worker and Durable Object that carries sealed messages between Director and its rooms until
they can reach each other directly. It holds no accounts, cannot read what it carries, and
knows nothing about tournaments. The design is in section 6.11 of
[the Director V2 spec](../../docs/director-v2/SPEC.md).

Director and Scorer use `wss://mailbox.qbsheet.com` unless they are told otherwise.

## Work on it

```bash
npm ci
npm test
npm run dev
```

To see a whole tournament go through it, run `apps/director-v2/e2e/internet.mjs`, with `typed.mjs`
beside it for typed codes and `staff.mjs` for the staff code.

## Your own copy

Nobody needs one. QBSheet runs one for everyone. If you want your own as well:

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/gbyo/qbsheet/tree/main/apps/mailbox)

In Director, open **Setup → Rooms → Internet connection → Change → Use my own**. It gives you the
`SETUP_SECRET` to paste into Cloudflare, and asks for the address Cloudflare gives you. Without the secret,
nobody can use your copy. Rooms try yours first, and QBSheet's stays ready as a spare.

It works on Cloudflare's free plan. Rooms use it until they can reach Director directly. An idle room
then sends one small message a minute, and scoring sends one for each change.

## The hosted copy

```bash
npm run deploy:hosted
```

This uses `wrangler.hosted.jsonc`: `mailbox.qbsheet.com`, open to every Director, with limits on how fast
one address can start mailboxes and try typed codes. It also keeps which mailbox each typed code belongs to,
which only `qbsheet.com/join` asks (section 6.12 of the spec). `GET /v1/near` answers with the staff codes of
Directors connected from the asker's own network, for somebody who has no code (section 6.14). Every tournament without its own copy shares it, and Cloudflare's free
allowance is for the whole account, so run it on Workers Paid.

## Build with another one

Start Director with `--mailbox wss://your.address`, or `--mailbox none` for no mailbox at all. Build
Scorer with `VITE_MAILBOX_URL` set to the same address, and start Director with `--scorer-url` pointing
at that copy.
