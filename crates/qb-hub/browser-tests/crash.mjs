/**
 * Many rooms score at once in a real browser while the hub is killed without warning. Afterwards every
 * action must be in the tournament file exactly once and in order, and every final counted.
 *
 * Set BROWSER_PATH to use a browser other than the one Playwright expects.
 *
 *   cargo build -p qb-hub && node crates/qb-hub/browser-tests/crash.mjs [rooms] [actions] [chromium|webkit]
 */
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readdirSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, webkit } from 'playwright-core';
import { build } from 'vite';

const [rooms = 40, actions = 60, browserName = 'chromium'] = process.argv.slice(2);
const ROOMS = Number(rooms);
const ACTIONS = Number(actions);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const dir = mkdtempSync(path.join(tmpdir(), 'qbs-crash-'));
const TOKEN = 'test';
const PORT = Number(process.env.PORT ?? 47900);
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));

const bundle = await build({
  configFile: false,
  logLevel: 'error',
  build: {
    write: false,
    lib: { entry: path.join(root, 'packages/link-client/src/index.ts'), formats: ['iife'], name: 'QBLink' },
  },
});
const page = `<!doctype html><title>room</title><script>${bundle[0].output[0].code}</script>`;
const site = http.createServer((_, res) => res.writeHead(200, { 'content-type': 'text/html' }).end(page));
await new Promise((ok) => site.listen(0, ok));

let hub;
const startHub = (file) =>
  new Promise((ok, no) => {
    const args = [
      '--dir',
      dir,
      '--mailbox',
      'none',
      '--token',
      TOKEN,
      '--port',
      String(PORT),
      '--link-port',
      String(PORT + 100),
    ];
    if (file) args.push('--file', file);
    hub = spawn(path.join(root, 'crates/target/debug/qbsheet-hub'), args, {
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    hub.stdout.once('data', ok);
    hub.once('exit', (code) => no(new Error(`the hub stopped: ${code}`)));
  });
const api = async (route, body) => {
  const r = await fetch(`http://127.0.0.1:${PORT}/api${route}`, {
    method: body ? 'POST' : 'GET',
    headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
    body: body && JSON.stringify(body),
  });
  const answer = await r.json();
  if (!r.ok) throw new Error(answer.message);
  return answer;
};
let made = 0;
const go = (command) => api('/commands', { id: `c${made++}`, command });
const view = (screen) =>
  new Promise((ok, no) => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/api/watch?token=${TOKEN}`);
    ws.onopen = () => ws.send(JSON.stringify({ screen, round: null }));
    ws.onerror = no;
    ws.onmessage = (e) => (ok(JSON.parse(e.data).view), ws.close());
  });

let failed = false;
let browser;
try {
  await startHub();
  await api('/create', { name: 'Crash' });
  await go({
    do: 'add-teams',
    text: Array.from({ length: ROOMS * 2 }, (_, i) => `Team ${i + 1}`).join('\n'),
  });
  await go({ do: 'set-room-count', count: ROOMS });
  await go({ do: 'set-rounds', count: 5 });
  await go({ do: 'choose-plan', shape: { kind: 'some-rounds', rounds: 5 } });
  await go({ do: 'start-round', round: 1 });
  const cards = (await view('rooms')).rooms.map((r) => r.link.split('#j=')[1]);

  browser = await (browserName === 'webkit'
    ? webkit.launch({ executablePath: process.env.BROWSER_PATH })
    : chromium.launch({
        executablePath: process.env.BROWSER_PATH,
        args: ['--disable-features=LocalNetworkAccessChecks'],
      }));
  // Each room gets its own storage, as it would on its own device.
  const pages = await Promise.all(
    cards.map(async (card) => {
      const p = await (await browser.newContext()).newPage();
      await p.goto(`http://localhost:${site.address().port}/`);
      return [p, card];
    }),
  );
  const t0 = Date.now();
  const scoring = pages.map(([p, card], i) =>
    p.evaluate(
      async ({ card, i, ACTIONS }) => {
        const link = await window.QBLink.RoomLink.start();
        window.link = link;
        await link.join(window.QBLink.readCard(card));
        const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));
        while (!link.getState().room) await pause(20);
        const game = link.getState().room.games[0].id;
        for (let n = 1; n < ACTIONS; n++) {
          await link.record(game, [{ op: 'summary', points: [n, i], question: n }]);
          await pause(60 + Math.random() * 120);
        }
        const qbj = { packets: 'x'.repeat(30_000) };
        await link.record(game, [{ op: 'final', points: [1000 + i, i], tossups: 20, protest: false, qbj }]);
        for (let t = 0; t < 1200 && link.getState().unsent; t++) await pause(50);
        return { ...link.getState(), route: link.route };
      },
      { card, i, ACTIONS },
    ),
  );
  for (let k = 0; k < 2; k++) {
    await wait(2200);
    hub.removeAllListeners('exit');
    hub.kill('SIGKILL');
    await wait(900);
    await startHub('Crash');
    console.log(`killed and restarted the hub at ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  }
  const ends = await Promise.all(scoring);
  console.log(`all rooms finished after ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  const run = await view('run');
  const wrong = run.round.games.filter((g) => g.state !== 'final' || g.points[0] !== 1000 + g.points[1]);
  const unsent = ends.filter((e) => e.unsent || e.status !== 'connected');
  const routes = Object.entries(Object.groupBy(ends, (e) => e.route)).map(([r, l]) => `${l.length} by ${r}`);
  hub.removeAllListeners('exit');
  await api('/quit', {});
  await new Promise((ok) => (hub.exitCode === null ? hub.once('exit', ok) : ok()));

  const left = readdirSync(dir).join(', ');
  const file = path.join(dir, 'Crash.qbst');
  const sql = (q) => execFileSync('sqlite3', [file, q], { encoding: 'utf8' }).trim();
  const logs = sql(
    'SELECT count(*), min(n), max(n), min(top) FROM (SELECT count(*) n, max(seq) top FROM entries GROUP BY log)',
  );
  const finals = sql("SELECT count(*) FROM events WHERE actor = 'room'");
  console.log({
    rooms: ROOMS,
    wrong: wrong.length,
    unsent: unsent.length,
    logs,
    finals,
    routes: routes.join(', '),
  });
  console.log('files:', left, '| check:', sql('PRAGMA integrity_check'));
  failed =
    wrong.length > 0 ||
    unsent.length > 0 ||
    Number(finals) !== ROOMS ||
    logs !== `${ROOMS}|${ACTIONS}|${ACTIONS}|${ACTIONS}`;
} catch (e) {
  console.error(e);
  failed = true;
} finally {
  await browser?.close();
  hub?.removeAllListeners('exit');
  if (hub?.exitCode === null) hub.kill('SIGKILL');
  site.close();
}
console.log(failed ? 'FAILED' : 'passed');
process.exit(failed ? 1 : 0);
