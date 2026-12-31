# Hosted QBSheet Live: plan

Status, 2026-12-31: built, and nothing is deployed. [deploy/live](../../deploy/live/README.md) says how to install it.

## Who does what

| Part                                                 | Where it runs                         | What it does                                                       |
| ---------------------------------------------------- | ------------------------------------- | ------------------------------------------------------------------ |
| The page, `live.qbsheet.com`                         | Cloudflare, as now. Static files only | What people open. It holds no tournament data                      |
| The Live service, `live-api.qbsheet.com` (suggested) | The owner's server                    | Takes updates from Director, stores them and sends them to viewers |
| The mailbox, `mailbox.qbsheet.com`                   | Cloudflare                            | Rooms' scores. Not part of this plan                               |

The page is not a relay. A phone loads it once, reads the service's address from the link, and connects straight to the
service. Keeping it separate means:

- The page still opens when the server is off. It can say so, and a phone that was there before sees its last copy.
- A fix to the page reaches everyone, including directors who run their own copy.
- The iPhone app's links stay on `live.qbsheet.com`.

A director can still use a copy in their own Cloudflare account, under Change. Live never affects a tournament: Director
sends to it from a separate thread and never waits for it.

## On the server

- **Same code.** `workerd`, the open-source engine behind Cloudflare Workers, comes as a Docker image, and its README
  lists Durable Objects with SQLite as supported. So `apps/qblive-backend-cloudflare` serves both. Its setting for
  storage on a local disk is marked experimental, so pin the version and test every upgrade with saved data.
- **One container**, not run as root, on its own Docker network. It comes before
  other apps: 1 GB of memory is kept for it, it can use up to 4 GB, and it gets processor time first.
  A busy tournament cannot slow down whatever else the server runs, and Live cannot reach it.
- **No open ports.** A Cloudflare Tunnel gives it HTTPS and hides the server's address. WebSockets must pass through it.
- **Data** is in one folder, backed up every night.
- **Updates.** GitHub builds the image when a release is made. The owner installs it with one command, not on a
  tournament day. Phones reconnect after the restart.
- **A check from outside** asks `/health` every few minutes and tells the owner when it stops answering.

Measured with this engine on a Mac, sending the whole page each time: 31 MB of memory idle, 76 MB with 300 viewers and
269 MB with 1,500. Every viewer got every update. The server has 16 GB and 1,000 Mbit/s each way.

## When the server is down

- Scoring carries on. The page stops updating, and Director sends the newest state when the server returns.
- **If its data is lost, Director puts the page back.** Today Director is told to set Live up again, and the shared link
  stops working. Instead, Director makes the page's key itself and keeps it in the tournament file, so it can start the
  same page again on an empty service.
- That also allows a move. If the server is gone for good, `live-api.qbsheet.com` can point to the same code on
  Cloudflare, and the links already shared keep working.

## Steps

1. **Send only what changed.** Director now replaces the whole 68 KB page for every score. The service already accepts
   single sections. Send the whole page only on starting or after a conflict.
2. **Let any Director start a page.** With `HOSTED` on, no setup secret is needed, and Director brings its own key.
3. **Limits:** new pages for each network address, the size of a page, how often it updates and how many can watch. The
   service counts these itself, because `workerd`'s own rate limits are experimental. A list of real pages is checked
   first, so guessing at addresses costs nothing and nobody is shut out for sharing a network with a guesser.
4. **Delete old pages** 90 days after the last update (suggested), or a year if its results are final. A director can delete one sooner.
5. **Take a page down.** A command for the owner, and a way to report a page.
6. **The container:** image, compose file, backup, and a page of instructions.
7. **Director:** Turn on is one button. Your own copy is under Change. The service reports its release, so Director can
   say when a director's own copy needs updating.
8. **Say so publicly.** The README, the privacy page, `docs/QBLIVE.md` and the service's README say or assume that
   QBSheet does not host this data. Keep no log of viewers' addresses.
9. **Fill in the page:** in-game scores, start times, date and place, lunch, and upcoming rounds if the director
   chooses. Player names and stats are off unless the director
   turns them on.

Steps 1 to 6 come before it goes online. The owner approves the tunnel address and the first start.

## Checks

- The QBLive conformance suite and `services.mjs` pass against the container, and against a copy on Cloudflare.
- Two tournaments cannot see or change each other.
- 300 viewers through the tunnel, on the real server, with the memory limit on.
- Stop the server in the middle of a round, and separately delete its data. The page comes back at the same link.
- Restore a backup.
