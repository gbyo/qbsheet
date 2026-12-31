/** What the end-to-end tests share: starting the hub, opening browsers, and playing a game in Scorer. */
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, webkit } from 'playwright-core';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
export const shots = process.argv[2];
if (shots) mkdirSync(shots, { recursive: true });
const dir = mkdtempSync(path.join(tmpdir(), 'qbs-e2e-'));
export const PORT = Number(process.env.PORT ?? 48900);
const t0 = Date.now();
export const say = (text) => console.log(`${((Date.now() - t0) / 1000).toFixed(1).padStart(5)} s  ${text}`);
export const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));

let hub;
/**
 * `extra` comes last, so it can replace any of these. Tests stay off the internet unless they say so.
 * `at` stands in for another computer: a folder with none of this one's tournaments.
 */
export const startHub = (file, extra = [], at = dir) =>
  new Promise((ok, no) => {
    const args = ['--dir', at, '--token', 'test', '--port', PORT, '--link-port', PORT + 1];
    args.push('--ui', path.join(root, 'apps/director-v2/dist'), '--scorer', path.join(root, 'dist'));
    args.push('--scorer-url', `http://localhost:${PORT + 1}/scorer/`, ...(file ? ['--file', file] : []));
    args.push('--mailbox', 'none', ...extra);
    hub = spawn(path.join(root, 'crates/target/debug/qbsheet-hub'), args, {
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    hub.stdout.once('data', ok);
    hub.once('exit', (code) => no(new Error(`the hub stopped: ${code}`)));
  });
/** Resolves once it is gone, and its ports are free. */
export const killHub = () => {
  hub.removeAllListeners('exit');
  const gone = new Promise((ok) => hub.once('exit', ok));
  hub.kill('SIGKILL');
  return gone.then(portIsFree);
};
/** A Mac can take a moment to give a dead program's port back. */
async function portIsFree() {
  for (let i = 0; i < 100; i++) {
    const free = await new Promise((ok) => {
      const probe = createServer().once('error', () => ok(false));
      probe.listen(PORT, '127.0.0.1', () => probe.close(() => ok(true)));
    });
    if (free) return;
    await wait(50);
  }
}
process.on('exit', () => hub?.kill('SIGKILL'));

const headers = { authorization: 'Bearer test', 'content-type': 'application/json' };
let sent = 0;
/** What a screen would do, without the clicks, for the parts of a day that are the same as any other. */
export async function send(command) {
  const body = JSON.stringify({ id: `${++sent}`.padStart(32, '0'), command, seen: null });
  const answer = await fetch(`http://127.0.0.1:${PORT}/api/commands`, { method: 'POST', headers, body });
  if (!answer.ok) throw new Error(`${command.do}: ${await answer.text()}`);
}
/** What a screen is given. */
export async function look(screen, round = null) {
  const watch = new WebSocket(`ws://127.0.0.1:${PORT}/api/watch?token=test`);
  const view = await new Promise((ok) => {
    watch.onopen = () => watch.send(JSON.stringify({ screen, round }));
    watch.onmessage = (e) => ok(JSON.parse(e.data).view);
  });
  watch.close();
  return view;
}

export const player = (team, n) => `${team.replace(/[^\w]/g, '')} ${n}`;

export const browser = await chromium.launch({
  executablePath: process.env.BROWSER_PATH,
  args: ['--disable-features=LocalNetworkAccessChecks'],
});
export const roomBrowser = process.env.WEBKIT_PATH
  ? await webkit.launch({ executablePath: process.env.WEBKIT_PATH })
  : browser;
export const problems = [];
export async function open(name, size, using = browser) {
  const context = await using.newContext({ viewport: size, serviceWorkers: 'block' });
  const page = await context.newPage();
  page.setDefaultTimeout(12_000);
  page.on('pageerror', (e) => problems.push(`${name}: ${e.message}`));
  return page;
}
export const shot = async (page, name) => {
  if (!shots) return;
  await wait(300); // Scorer's screens fade in.
  await page.screenshot({ path: path.join(shots, `${name}.png`) });
};

/** Past the screen after a game, when there is one. */
export async function moveOn(page) {
  const go = page.getByRole('button', { name: /^Start (round|anyway)/ });
  const next = page.getByRole('button', { name: /^Go to round/ });
  await go.or(next).first().waitFor();
  if (await next.isVisible()) await next.click();
}
/** Start whatever game this room offers, typing players only where Director has none. */
export async function begin(page) {
  const go = page.getByRole('button', { name: /^Start (round|anyway)/ });
  await moveOn(page);
  await go.waitFor();
  const teams = await page.locator('.director-room-teams h3').allTextContents();
  let typed = 0;
  for (const i of [0, 1]) {
    const box = page.locator('.director-room-teams > div').nth(i).locator('textarea');
    if (await box.count()) {
      typed += 1;
      await box.fill([1, 2].map((n) => player(teams[i], n)).join('\n'));
    }
  }
  await go.click();
  const chooser = page.getByRole('dialog', { name: 'Choose a scoring layout' });
  const lineup = page.getByRole('heading', { name: 'Starting lineup', exact: true });
  const playing = page.getByRole('button', { name: 'No buzz' });
  await chooser.or(lineup).or(playing).first().waitFor();
  if (await chooser.isVisible())
    await chooser.getByRole('radio', { name: 'Scoresheet', exact: true }).click();
  await lineup.or(playing).first().waitFor();
  if (await lineup.isVisible()) {
    const prompt = page.getByLabel('Starting lineups');
    for (const box of await prompt.getByRole('checkbox').all())
      if (!(await box.isChecked())) await box.check();
    await prompt.getByRole('button').last().click();
  }
  await playing.waitFor();
  return { teams, typed };
}
export async function firstTossup(page, team, bonus) {
  await page.getByRole('button', { name: `${player(team, 1)} Power`, exact: true }).click();
  await page
    .getByLabel('Bonus')
    .getByRole('button', { name: String(bonus), exact: true })
    .click();
}
export async function finish(page) {
  await page.getByRole('button', { name: 'No buzz' }).click();
  await page.getByLabel('Final score confirmed with both teams').check();
  await page.getByRole('button', { name: 'Submit result' }).click();
  await page.locator('.director-room').waitFor();
}

/** The link on each room's code, which is what a scorekeeper's camera opens. */
export async function roomLinks() {
  const watch = new WebSocket(`ws://127.0.0.1:${PORT}/api/watch?token=test`);
  const links = await new Promise((ok) => {
    watch.onopen = () => watch.send(JSON.stringify({ screen: 'rooms', round: null }));
    watch.onmessage = (e) => ok(JSON.parse(e.data).view.rooms.map((r) => r.link));
  });
  watch.close();
  return links;
}

/** Close everything and report. */
export async function end(failed) {
  await roomBrowser.close();
  await browser.close();
  killHub();
  console.log(failed ? 'FAILED' : 'passed');
  process.exit(failed ? 1 : 0);
}
