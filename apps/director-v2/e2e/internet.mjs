/**
 * Rooms that cannot reach Director on the local network, through the real mailbox service, the real hub
 * and the real Scorer. Every room's card has ports nothing listens on, which to a browser is the same as
 * Wi-Fi that keeps devices apart.
 *
 * Build Director and the hub as for day.mjs, run `npm ci` in apps/mailbox, then:
 *   VITE_MAILBOX_URL=ws://localhost:48950 npx vite build --outDir dist-internet
 *   node apps/director-v2/e2e/internet.mjs [folder for screenshots]
 */
import assert from 'node:assert/strict';
import { begin, end, finish, firstTossup, killHub, moveOn, open, PORT, problems, wait } from './support.mjs';
import { roomBrowser, roomLinks, say, shot, startHub } from './support.mjs';
import { cutOff, serveScorer, startWorker, stopWorker } from './workers.mjs';

const MAILBOX = 48950;
const SITE = 48951;
const HUB = ['--mailbox', `ws://127.0.0.1:${MAILBOX}`, '--scorer-url', `http://localhost:${SITE}/`];
const SIZE = { width: 1080, height: 810 };
const button = (page, name) => page.getByRole('button', { name });
const pages = {};
let director;
let site;

const finals = (n) =>
  director.waitForFunction((k) => document.querySelectorAll('.game.final').length === k, n, {
    timeout: 30_000,
  });
const connected = (page) => page.getByText('Connected', { exact: true }).waitFor({ timeout: 40_000 });
async function join(name, link) {
  const page = (pages[name] = await open(name, SIZE, roomBrowser));
  await page.goto(link);
  return page;
}

let failed = false;
try {
  [site] = await Promise.all([
    serveScorer(SITE),
    startWorker('mailbox', MAILBOX, { config: 'wrangler.hosted.jsonc' }),
  ]);
  await startHub(undefined, HUB);
  director = pages.director = await open('Director', { width: 1366, height: 768 });
  await director.goto(`http://127.0.0.1:${PORT}/#token=test`);
  await director.getByLabel('Tournament name').fill('Hotel Classic');
  await button(director, 'Create').click();
  await director.getByLabel('Teams, one per line').fill('Greenwood A\nRiverton\nLakeside B\nDixie');
  await button(director, 'Add 4 teams').click();
  await button(director, 'Next: Format').click();
  await button(director, 'Change scoring').click();
  await director.getByLabel('Tossups', { exact: true }).fill('2');
  await director.getByRole('button', { name: 'Save', exact: true }).click();
  await button(director, 'Use the suggested format').click();
  await button(director, 'Next: Rooms').click();
  await director.locator('[data-service=internet][data-status=on]').waitFor();
  await shot(director, 'internet-on');
  const real = await roomLinks();
  const links = real.map(cutOff);

  let t = Date.now();
  const [one, two] = [await join('one', links[0]), await join('two', links[1])];
  await Promise.all([one, two].map(connected));
  say(`two rooms joined over the internet, ${((Date.now() - t) / 1000).toFixed(1)} s after the first scan`);

  await button(director, 'Next: Run the day').click();
  await button(director, 'Start round 1').click();
  const games = await Promise.all([begin(one), begin(two)]);
  await firstTossup(one, games[0].teams[0], 20);
  await director.locator('.side b', { hasText: '35' }).waitFor();
  await firstTossup(two, games[1].teams[0], 0);
  await Promise.all([finish(one), finish(two)]);
  await finals(2);
  say('assignments went out, live scores and results came back');

  await button(director, 'Start round 2').click();
  const second = await Promise.all([begin(one), begin(two)]);
  killHub();
  await firstTossup(one, second[0].teams[0], 10);
  await firstTossup(two, second[1].teams[1], 30);
  await Promise.all([finish(one), finish(two)]);
  await two.getByText('Saved on this device. Sends').first().waitFor();
  // A scorekeeper who finishes and closes the iPad straight away.
  await wait(1000);
  await two.context().close();
  const spare = await join('spare', links[1]);
  await spare.getByRole('heading', { name: 'Room 2' }).waitFor({ timeout: 20_000 });
  await spare.getByText('Hotel Classic').waitFor();
  await shot(spare, 'internet-new-device-director-away');
  say('with Director away, a new device scanned a code and got its games');
  await spare.context().close();

  await startHub('Hotel Classic', HUB);
  await finals(2);
  assert.match(await director.locator('.games').innerText(), /45/);
  say('Director came back and got both results, one from a device that is switched off');
  await connected(one);

  await button(director, 'Start round 3').click();
  await moveOn(one);
  await button(one, 'Start round 3').waitFor();
  await button(director, 'Setup')
    .or(director.getByRole('link', { name: 'Setup' }))
    .first()
    .click();
  await button(director, /Rooms/).first().click();
  await director.getByText('This Wi-Fi only', { exact: true }).click();
  await one.getByText('Not connected').waitFor({ timeout: 30_000 });
  await shot(director, 'internet-off');
  await director.getByText(/^Automatic ?Recommended/).click();
  t = Date.now();
  await connected(one);
  say(`turned off, then on again: the room was back in ${((Date.now() - t) / 1000).toFixed(1)} s, same card`);

  // A room that starts on the internet, on Wi-Fi that then lets it reach Director directly.
  const near = (pages.near = await open('near', SIZE, roomBrowser));
  await near.addInitScript(() => {
    const Real = window.RTCPeerConnection;
    window.RTCPeerConnection = function (...given) {
      if (!window.sameWifi) throw new Error('Kept apart.');
      window.wentDirect = true;
      return new Real(...given);
    };
  });
  await one.context().close();
  await near.goto(real[0]);
  const letIn = director.getByRole('button', { name: 'Allow' });
  await near
    .getByText(/^Connected$|Ask the director/)
    .first()
    .waitFor({ timeout: 40_000 });
  if (await letIn.count()) await letIn.first().click();
  await connected(near);
  await near.evaluate(() => {
    window.sameWifi = true;
    window.dispatchEvent(new Event('online'));
  });
  await near.waitForFunction(() => window.wentDirect);
  await wait(2500);

  stopWorker(MAILBOX);
  await director.locator('[data-service=internet][data-status=unreachable]').waitFor({ timeout: 40_000 });
  await shot(director, 'internet-unreachable');
  await connected(near);
  await near.getByText('Not connected').waitFor({ state: 'detached' });
  say('a room moved from the internet to a direct connection, and stayed when the internet went');
  t = Date.now();
  const local = await join('local', real[1]);
  await local
    .getByText(/^Connected$|Ask the director/)
    .first()
    .waitFor();
  say(`with no internet, a room on the same Wi-Fi joined in ${((Date.now() - t) / 1000).toFixed(1)} s`);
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
