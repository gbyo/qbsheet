/**
 * Joining by typing the code on a desk card, through the real mailbox service, hub and Scorer. The devices
 * have no local connection to Director at any point.
 *
 *   VITE_MAILBOX_URL=ws://localhost:48950 npx vite build --outDir dist-internet
 *   node apps/director-v2/e2e/typed.mjs [folder for screenshots]
 */
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { begin, end, finish, firstTossup, killHub, open, PORT, problems, wait } from './support.mjs';
import { roomBrowser, say, shot, startHub } from './support.mjs';
import { serveScorer, startWorker, stopWorker } from './workers.mjs';

const MAILBOX = 48950;
const SITE = 48951;
const hubAt = (link) => [
  ...['--mailbox', `ws://127.0.0.1:${MAILBOX}`, '--scorer-url', `http://localhost:${SITE}/`],
  ...['--link-port', link],
];
const button = (page, name) => page.getByRole('button', { name, exact: true });
const pages = {};
let director;
let site;

/** A device that can only use the internet, at qbsheet.com/join. */
async function device(name, size = { width: 820, height: 1000 }) {
  const page = (pages[name] = await open(name, size, roomBrowser));
  await page.addInitScript(() => {
    delete window.RTCPeerConnection;
    delete window.webkitRTCPeerConnection;
    delete window.WebTransport;
  });
  // As printed on the card, with no slash at the end.
  await page.goto(`http://localhost:${SITE}/join`);
  await page.getByLabel('Code on your desk card').waitFor();
  assert.equal(new URL(page.url()).pathname + new URL(page.url()).hash, '/');
  return page;
}
async function type(page, code) {
  await page.getByLabel('Code on your desk card').fill(code);
  await button(page, 'Join').click();
}
/** The number on a device, once Director shows the same one. */
async function compared(page) {
  const number = await page.locator('.join-number').innerText();
  assert.match(number, /^\d{3} \d{3}$/);
  await director.locator('.needs .join-number', { hasText: number }).waitFor();
  return director.locator('.needs li').filter({ hasText: number });
}
const connected = (page) => page.getByText('Connected', { exact: true }).waitFor({ timeout: 40_000 });
/** The codes shown for each room, in order. */
async function codes() {
  const all = [];
  for (const room of ['Room 1', 'Room 2']) {
    await director.locator('.rooms-list button').filter({ hasText: room }).click();
    all.push(await director.locator('.room-code p b').nth(1).innerText());
  }
  return all;
}

let failed = false;
try {
  [site] = await Promise.all([
    serveScorer(SITE),
    startWorker('mailbox', MAILBOX, { config: 'wrangler.hosted.jsonc' }),
  ]);
  await startHub(undefined, hubAt(PORT + 1));
  director = pages.director = await open('Director', { width: 1366, height: 900 });
  await director.goto(`http://127.0.0.1:${PORT}/#token=test`);
  await director.getByLabel('Tournament name').fill('Typed Classic');
  await button(director, 'Create').click();
  await director.getByLabel('Teams, one per line').fill('Greenwood A\nRiverton\nLakeside B\nDixie');
  await button(director, 'Add 4 teams').click();
  await button(director, 'Next: Format').click();
  await button(director, 'Change scoring').click();
  await director.getByLabel('Tossups', { exact: true }).fill('2');
  await button(director, 'Save').click();
  await button(director, 'Use the suggested format').click();
  await button(director, 'Next: Rooms').click();
  await director.locator('.room-code').getByText('No camera?').waitFor();
  const [one, two] = await codes();
  assert.match(one, /^[2-9B-Y]{6}$/);
  assert.notEqual(one, two);
  await shot(director, 'typed-rooms');

  const pdf = await director.pdf({ format: 'Letter', preferCSSPageSize: false });
  if (process.argv[2]) writeFileSync(path.join(process.argv[2], 'typed-desk-cards.pdf'), pdf);
  const printed = await director.locator('.desk-card').allTextContents();
  assert.deepEqual(
    printed.map((t, i) => t.includes([one, two][i]) && t.includes(`localhost:${SITE}/join`)),
    [true, true],
  );
  assert.ok(!printed.some((t) => /\d+\.\d+\.\d+\.\d+/.test(t)), 'no address on a printed card');
  say(`desk cards say to type ${one} and ${two}, and hold no address`);

  const first = await device('first');
  await shot(first, 'typed-empty');
  const wrong = one === 'TTTTTT' ? 'VVVVVV' : 'TTTTTT';
  await type(first, wrong);
  await first.getByText('No room has that code').waitFor();
  await shot(first, 'typed-wrong');
  await type(first, `${one.slice(0, 3)} ${one.slice(3)}`.toLowerCase());
  let ask = await compared(first);
  await shot(first, 'typed-number');
  await shot(director, 'typed-asking');
  await button(ask, 'Don’t allow').click();
  await first.getByText('did not let this device in').waitFor();
  await shot(first, 'typed-declined');
  say('a wrong code and a device the director turns away both stay out');

  await button(first, 'Join').click();
  await button(await compared(first), 'Allow').click();
  await first.getByRole('heading', { name: 'Room 1' }).waitFor();
  await connected(first);
  assert.equal(await director.locator('.needs .join-number').count(), 0);
  await shot(first, 'typed-in');
  await first.emulateMedia({ colorScheme: 'dark' });
  await first.reload();
  await connected(first);
  say('the numbers matched, Allow opened the room, and it is still open after a reload');

  const second = await device('second', { width: 390, height: 780 });
  await type(second, two);
  await button(director, 'Next: Run the day').click();
  ask = await compared(second);
  await shot(second, 'typed-number-phone');
  await shot(director, 'typed-asking-run');
  await button(ask, 'Allow').click();
  await connected(second);
  await button(director, 'Start round 1').click();
  const games = await Promise.all([begin(first), begin(second)]);
  await firstTossup(first, games[0].teams[0], 20);
  await firstTossup(second, games[1].teams[0], 0);
  await Promise.all([finish(first), finish(second)]);
  await director.waitForFunction(() => document.querySelectorAll('.game.final').length === 2);
  say('both rooms played round 1 over the internet');

  // A second device for the same room is not asked about twice.
  const spare = await device('spare');
  await type(spare, one);
  await button(await compared(spare), 'Allow').click();
  await connected(spare);
  await wait(500);
  assert.equal(await director.locator('.needs .join-number').count(), 0);
  say('a spare device joined a room that already had one, and the director was asked once');

  const waiting = await device('waiting');
  await type(waiting, two);
  await compared(waiting);
  await killHub();
  await waiting.getByText('not connected to the internet right now').waitFor();
  await type(waiting, two);
  await waiting.getByText('not connected to the internet right now').waitFor();
  await shot(waiting, 'typed-away');
  // Director comes back somewhere else.
  await startHub('Typed Classic', hubAt(PORT + 21));
  await director.reload();
  await director.getByText('Typed Classic').first().waitFor();
  await connected(first);
  await type(waiting, two);
  await button(await compared(waiting), 'Allow').click();
  await connected(waiting);
  say('Director moved to another address: the same code worked, and the rooms came back');

  await button(director, 'Setup').click();
  await button(director, /Rooms/)
    .or(director.getByRole('button', { name: /Rooms/ }))
    .first()
    .click();
  assert.deepEqual(await codes(), [one, two]);
  await director.locator('[data-service=backup]').getByRole('button').click();
  await button(director, 'Turn off').click();
  await director.locator('.room-code').getByText('No camera?').waitFor({ state: 'detached' });
  const off = await device('off');
  await type(off, one);
  await off.getByText('No room has that code').waitFor();
  say('with the backup connection off, codes are hidden and do nothing');
  assert.deepEqual(problems, []);
} catch (error) {
  failed = true;
  console.error(error);
  for (const [name, page] of Object.entries(pages))
    if (!page.isClosed()) await shot(page, `failed-${name}`).catch(() => {});
  console.error(problems);
}
site?.close();
stopWorker(MAILBOX);
await end(failed);
