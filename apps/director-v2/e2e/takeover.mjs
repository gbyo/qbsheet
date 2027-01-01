/**
 * A copy of the tournament on a second computer. It takes nothing over by being opened, asks the computer
 * that is running it, and the room follows. Everything is real; the two computers are two hubs here.
 *
 * Build as for internet.mjs, then:
 *   node apps/director-v2/e2e/takeover.mjs [folder for screenshots]
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cpSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { begin, end, finish, firstTossup, killHub, open, PORT, problems, wait } from './support.mjs';
import { roomLinks, say, shot, startHub } from './support.mjs';
import { serveScorer, startWorker, stopWorker } from './workers.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const [MAILBOX, SITE, SPARE] = [48950, 48951, 48910];
const HUB = ['--mailbox', `ws://127.0.0.1:${MAILBOX}`, '--scorer-url', `http://localhost:${SITE}/`];
const folder = () => mkdtempSync(path.join(tmpdir(), 'qbs-takeover-'));
const [first, second] = [folder(), folder()];
const computer = (at) => ['--computer', path.join(at, 'computer.json')];
const button = (page, name) => page.getByRole('button', { name, exact: true });
const notHere = (page) => page.getByText('This computer is not running the tournament.');
const pages = {};
let site;
let spare;

/** The second computer's hub, beside the first. */
const startSpare = () =>
  new Promise((ok, no) => {
    const args = ['--dir', second, '--file', 'Spare', '--token', 'test', '--port', SPARE];
    args.push('--link-port', SPARE + 1, '--ui', path.join(root, 'apps/director-v2/dist'));
    args.push('--scorer', path.join(root, 'dist'), ...HUB, ...computer(second));
    spare = spawn(path.join(root, 'crates/target/debug/qbsheet-hub'), args.map(String), {
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    spare.stdout.once('data', ok);
    spare.once('exit', (code) => no(new Error(`the second hub stopped: ${code}`)));
  });
process.on('exit', () => spare?.kill('SIGKILL'));

let failed = false;
try {
  [site] = await Promise.all([
    serveScorer(SITE),
    startWorker('mailbox', MAILBOX, { config: 'wrangler.hosted.jsonc' }),
  ]);
  const mine = [...HUB, ...computer(first)];
  await startHub(undefined, mine, first);
  const one = (pages.first = await open('First', { width: 1366, height: 768 }));
  await one.goto(`http://127.0.0.1:${PORT}/#token=test`);
  await one.getByLabel('Tournament name').fill('Spare');
  await button(one, 'Create').click();
  await one.getByLabel('Teams, one per line').fill('Greenwood\nRiverton\nLakeside\nDixie');
  await button(one, 'Add 4 teams').click();
  await button(one, 'Next: Format').click();
  await button(one, 'Change scoring').click();
  await one.getByLabel('Tossups', { exact: true }).fill('2');
  await button(one, 'Save').click();
  await button(one, 'Use the suggested format').click();
  await button(one, 'Next: Rooms').click();
  await one.locator('[data-service=internet][data-status=on]').waitFor();
  const links = await roomLinks();

  // The file goes to the other computer while neither has it open.
  await killHub();
  cpSync(first, second, { recursive: true, filter: (from) => !from.endsWith('computer.json') });
  await startHub('Spare', mine, first);
  await one.reload();

  await startSpare();
  const two = (pages.second = await open('Second', { width: 1366, height: 768 }));
  await two.goto(`http://127.0.0.1:${SPARE}/#token=test`);
  await notHere(two).waitFor();
  assert.equal(await notHere(one).count(), 0, 'opening a copy takes nothing over');
  await shot(two, 'takeover-standby');
  say('the copy opened without taking over');

  const room = (pages.room = await open('Room', { width: 1080, height: 810 }));
  await room.goto(links[0]);
  await one
    .getByRole('button', { name: /^Run/ })
    .or(one.getByRole('link', { name: /^Run/ }))
    .first()
    .click();
  await button(one, 'Start round 1').click();
  const { teams } = await begin(room);
  await firstTossup(room, teams[0], 10);

  await button(two, 'Ask that computer').click();
  await one.getByText(/wants to run this tournament\./).waitFor();
  await shot(one, 'takeover-asked');
  await button(one, 'Hand over').click();
  await notHere(one).waitFor();
  await notHere(two).waitFor({ state: 'detached' });
  await shot(one, 'takeover-handed');
  say('the first computer handed over');

  // The second computer's copy is from before the round started, so the game reaches it as one to decide on.
  await finish(room);
  await two
    .getByRole('button', { name: /^Run/ })
    .or(two.getByRole('link', { name: /^Run/ }))
    .first()
    .click();
  await two.getByText(teams[0], { exact: false }).first().waitFor({ timeout: 40_000 });
  await room.getByText('Connected', { exact: true }).waitFor({ timeout: 40_000 });
  await wait(1000);
  await shot(two, 'takeover-result');
  say('the room followed, and its game reached the second computer');

  await button(one, 'Run it here').click();
  await notHere(two).waitFor({ timeout: 30_000 });
  await notHere(one).waitFor({ state: 'detached' });
  say('the first computer took it back without asking');
  assert.deepEqual(problems, []);
} catch (error) {
  failed = true;
  console.error(error);
  for (const [name, page] of Object.entries(pages))
    if (!page.isClosed()) await shot(page, `failed-${name}`).catch(() => {});
  console.error(problems);
}
site?.close();
spare?.kill('SIGKILL');
stopWorker(MAILBOX);
await end(failed);
