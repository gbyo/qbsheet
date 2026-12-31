# Run QBSheet Live on a server

This is the copy of the QBSheet Live service that everyone uses unless they set up their own. It holds public pages
only. Scoring never depends on it. The plan is in [HOSTED_LIVE.md](../../docs/director-v2/HOSTED_LIVE.md).

Two containers run: `live`, and `tunnel`, which connects it to Cloudflare. No port is opened on the server. `live` can
reach neither the internet nor the server's other containers.

Live comes before everything else on the server. 1 GB of memory is kept for it, and it can use up to 4 GB when many
people are watching (`LIVE_MEMORY_MAX` in `.env`). It can use any processor time that is free, and gets ten times the
usual share when the server is busy. If the server runs out of memory, Linux stops other programs first.

## Install

You need Docker with Compose on a 64-bit Intel or AMD Linux server, and the Cloudflare account that has `qbsheet.com`.

1. Publish an image: push a tag such as `live-v2`. GitHub builds it as `ghcr.io/gbyo/qbsheet-live:2`. The first time,
   make the package public under **Packages** on GitHub.
2. In Cloudflare, open **Zero Trust → Networks → Tunnels** and create a tunnel. Copy its token.
3. Give the tunnel a public hostname: `live-api.qbsheet.com`, with the service `http://live:8787`.
4. Copy this folder to the server. In it, copy `.env.example` to `.env`, run `chmod 600 .env`, and fill it in.
5. Give Live its priority. Without this it still runs, but no memory is kept for it and it shares the processor equally.

   ```bash
   sudo cp qbsheet.slice /etc/systemd/system/ && sudo systemctl daemon-reload
   ```

6. Start it:

   ```bash
   docker compose up -d
   ```

7. Check it. The answer has `"service":"qblive"`.

   ```bash
   curl https://live-api.qbsheet.com/health
   ```

8. On GitHub, set the repository variable `LIVE_HEALTH_URL` to that address. GitHub then asks every 15 minutes or so and
   sends an email when there is no answer.
9. Add the nightly backup to `crontab -e`:

   ```
   15 4 * * * /path/to/deploy/live/backup.sh /path/to/backups
   ```

## Update

Not on a tournament day. Change `LIVE_VERSION` in `.env`, then:

```bash
docker compose pull live && docker compose up -d live
```

Phones reconnect by themselves. To go back, put the old number back and run it again.

The engine's storage on a local disk is marked experimental, so a new version of it could stop reading old data. Its
version is fixed in `Dockerfile`. After changing it, let the **Live container** check pass, make a backup, then update.
If the data is lost anyway, Director puts back the page of every tournament that is still open in it.

When the service changes in a way that directors' own copies should have too, raise `RELEASE` in
`apps/qblive-backend-cloudflare/src/release.ts` and in `crates/qb-hub/src/live.rs`.

## Take a page down

```bash
./page.sh remove "https://live.qbsheet.com/t/…"
```

What was on it is deleted, and its director cannot put it back until you run `./page.sh restore` with the same link.
`./page.sh list` shows the newest 500 pages.

## Put a backup back

```bash
./restore.sh /path/to/backups/live-….tar.gz
```

## Move it to Cloudflare

If the server is gone for good, delete the tunnel's hostname, then in `apps/qblive-backend-cloudflare`:

```bash
npx wrangler secret put OWNER_TOKEN --config wrangler.hosted.jsonc
npx wrangler deploy --config wrangler.hosted.jsonc
```

Links that people already have keep working, because the address is the same and Director starts its pages again.

## Test a change

`./test.sh` builds the container and tries all of the above except Cloudflare. It needs Docker on Linux. Never run it
on the server, because it uses the same names.
