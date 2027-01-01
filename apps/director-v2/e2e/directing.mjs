/**
 * A round run from a phone, through the real mailbox service, hub and Scorer. The laptop goes away and comes back in
 * the middle of it.
 *
 *   VITE_MAILBOX_URL=ws://localhost:48950 npx vite build --outDir dist-internet
 *   npm run build --workspace=@qbsheet/director-v2
 *   node apps/director-v2/e2e/directing.mjs [folder for screenshots]
 */
import assert from 'node:assert/strict';
import { begin, end, finish, firstTossup, killHub, open, PORT, problems } from './support.mjs';
import { roomBrowser, roomLinks, say, shot, startHub } from './support.mjs';
import { serveScorer, startWorker, stopWorker } from './workers.mjs';

const MAILBOX = 48950;
const SITE = 48951;
const hubArgs = [
  ...['--mailbox', `ws://127.0.0.1:${MAILBOX}`, '--scorer-url', `http://localhost:${SITE}/`],
  ...['--link-port', PORT + 1],
];
const PHONE = { width: 390, height: 780 };
const button = (page, name) => page.getByRole('button', { name, exact: true });
const pages = {};
let director;
let site;

/** A phone that only has the internet, so everything goes the long way. */
async function phone(name, link) {
  const page = (pages[name] = await open(name, PHONE, roomBrowser));
  await page.addInitScript(() => {
    delete window.RTCPeerConnection;
    delete window.webkitRTCPeerConnection;
    delete window.WebTransport;
  });
  await page.goto(link);
  return page;
}
const connected = (page) => page.getByText('Connected', { exact: true }).waitFor({ timeout: 40_000 });
const finals = (n) =>
  director.waitForFunction((k) => document.querySelectorAll('.game.final').length === k, n, {
    timeout: 30_000,
  });
const goTo = (label) => director.locator('.steps button').filter({ hasText: label }).click();
const code = async () => {
  const watch = new WebSocket(`ws://127.0.0.1:${PORT}/api/watch?token=test`);
  const all = await new Promise((ok) => {
    watch.onopen = () => watch.send(JSON.stringify({ screen: 'desk', round: null }));
    watch.onmessage = (e) => ok(JSON.parse(e.data).view.sign_in.directors);
  });
  watch.close();
  return all.find((d) => d.link).link;
};
const tooWide = [];
/** Nothing on a phone may be wider than the phone. Every screen is looked at before this fails. */
const fits = async (frame, what) => {
  const [wide, page] = await frame.locator('html').evaluate((e) => [e.scrollWidth, e.clientWidth]);
  if (wide > page) tooWide.push(`${what} is ${wide} wide on a page of ${page}`);
};

let failed = false;
try {
  [site] = await Promise.all([
    serveScorer(SITE),
    startWorker('mailbox', MAILBOX, { config: 'wrangler.hosted.jsonc' }),
  ]);
  await startHub(undefined, hubArgs);
  director = pages.director = await open('Director', { width: 1366, height: 900 });
  await director.goto(`http://127.0.0.1:${PORT}/#token=test`);
  await director.getByLabel('Tournament name').fill('Phone Classic');
  await button(director, 'Create').click();
  await director.getByLabel('Teams, one per line').fill('Greenwood A\nGreenwood B\nRiverton\nDixie');
  await button(director, 'Add 4 teams').click();
  await button(director, 'Next: Format').click();
  await button(director, 'Change scoring').click();
  await director.getByLabel('Tossups', { exact: true }).fill('2');
  await button(director, 'Save').click();
  await button(director, 'Use the suggested format').click();
  await goTo('Staff');
  await director.getByLabel('Staff, one per line').fill('Jordan Hill, moderator\nSam Ortiz');
  await button(director, 'Add 2 people').click();
  await button(director, 'Let someone direct').click();
  await director.getByLabel('Who', { exact: true }).fill('Sam Ortiz');
  await button(director, 'Make a code').click();
  await director.locator('.direct-code .code svg').waitFor();
  await shot(director, 'directing-code');
  const link = await code();

  const [sam, ...rooms] = await Promise.all([
    phone('sam', link),
    ...(await roomLinks()).map((l, i) => phone(`room ${i + 1}`, l)),
  ]);
  const his = sam.frameLocator('iframe');
  // Before the first round it opens on Setup, as the laptop does.
  await his.locator('.bar nav button').filter({ hasText: /^Run/ }).click({ timeout: 40_000 });
  await button(his, 'Start round 1').waitFor();
  assert.equal(new URL(sam.url()).hash, '', 'the code left the address');
  await director.getByRole('heading', { name: 'Can direct' }).waitFor();
  await director.locator('.sheet').getByText('Sam Ortiz').waitFor();
  await shot(director, 'directing-list');
  await director.getByLabel('Close').click();
  say('a phone scanned the code and shows the tournament');

  const second = await phone('second', link);
  await second.getByRole('heading', { name: 'This device cannot direct' }).waitFor({ timeout: 40_000 });
  await shot(second, 'directing-refused');
  say('the same code does nothing on another phone');

  await Promise.all(rooms.map(connected));
  await fits(his, 'Run');
  await shot(sam, 'directing-before');
  await button(his, 'Start round 1').click();
  await director.locator('.bar nav button').filter({ hasText: /^Run/ }).click();
  await director.locator('.page-head h1', { hasText: 'Round 1' }).waitFor();
  await director.locator('.bar-undo', { hasText: 'Undo Sam Ortiz’s change: start round 1' }).waitFor();
  const games = await Promise.all(rooms.map(begin));
  await firstTossup(rooms[0], games[0].teams[0], 20);
  await his.locator('.side b', { hasText: '35' }).first().waitFor();
  await shot(sam, 'directing-playing');
  say('the phone started round 1 and sees live scores');

  await button(his, 'Send a message').click();
  await his.getByLabel('Message', { exact: true }).fill('Lunch is at 12:30.');
  await shot(sam, 'directing-message');
  await button(his, 'Send').click();
  await Promise.all(rooms.map((r) => r.getByText('Lunch is at 12:30.').first().waitFor()));
  say('every room has the message');

  // A second device wants to score a room, and the phone turns it away.
  const stray = await phone('stray', (await roomLinks())[0]);
  await button(his, 'Don’t allow').click({ timeout: 40_000 });
  await stray.getByText('This device can no longer use this room.', { exact: false }).waitFor();
  await stray.context().close();

  // The laptop goes away.
  await killHub();
  await his.getByText('Not connected to the laptop.', { exact: false }).waitFor({ timeout: 40_000 });
  assert.equal(await his.locator('.place[inert]').count(), 1);
  assert.ok(await his.locator('.bar-undo').isDisabled());
  await his.locator('.side b', { hasText: '35' }).first().waitFor();
  await sam.reload();
  await his.getByText('Not connected to the laptop.', { exact: false }).waitFor({ timeout: 40_000 });
  await his.locator('.side b', { hasText: '35' }).first().waitFor();
  await shot(sam, 'directing-away');
  await firstTossup(rooms[1], games[1].teams[0], 0);
  await Promise.all(rooms.map(finish));
  say('with the laptop gone, the phone shows the last scores and nothing on it works');

  await startHub('Phone Classic', hubArgs);
  await director.reload();
  await button(his, 'Start round 2').waitFor({ timeout: 40_000 });
  await finals(2);
  await his.locator('.place:not([inert])').waitFor();
  await button(his, 'Start round 2').click();
  await director.locator('.page-head h1', { hasText: 'Round 2' }).waitFor();
  say('the laptop came back, and the phone started round 2');

  await button(his, 'Stats').click();
  await his.getByRole('heading', { name: 'Standings' }).first().waitFor();
  await fits(his, 'Stats');
  assert.equal(await button(his, 'Export').count(), 0);
  await shot(sam, 'directing-stats');

  // Setup, one step at a time.
  await button(his, 'Setup').click();
  const step = async (label) => {
    // After its number, if it has one. "Teams" is also part of what Check-in says.
    const named = { hasText: new RegExp(`^\\d?${label}`) };
    await his.locator('.steps button').filter(named).click();
    await his.locator('.steps button[aria-current]').filter(named).waitFor();
    assert.equal(await his.getByRole('button', { name: /^(Print|Import|Desk cards|Door signs)/ }).count(), 0);
    await shot(sam, `directing-${label.toLowerCase()}`);
    await fits(his, label);
  };
  for (const label of ['Teams', 'Format', 'Schedule', 'Rooms', 'Equipment', 'Checklist']) await step(label);
  await step('Check-in');
  await his.getByLabel('Riverton', { exact: true }).click();
  await button(director, 'Setup').click();
  await goTo('Check-in');
  await director.getByLabel('Riverton', { exact: true }).and(director.locator(':checked')).waitFor();
  await step('Staff');
  assert.equal(await button(his, 'Let someone direct').count(), 0);
  await button(his, 'Add staff').click();
  await his.getByLabel('Staff, one per line').fill('Pat Lee');
  await button(his, 'Add 1 person').click();
  await goTo('Staff');
  await button(director, 'People').click();
  // The name is also in the rooms table, so find the person in the list.
  const pat = button(director, 'Edit Pat Lee');
  await pat.waitFor();
  await his.locator('.bar-undo').click();
  await his.getByRole('heading', { name: 'Undo your change?' }).waitFor();
  await button(his, 'Undo it').click();
  await pat.waitFor({ state: 'detached' });
  say('the phone checked a team in, added staff and undid it');

  await button(director, 'Let someone direct').click();
  await button(director, 'Remove Sam Ortiz').click();
  await sam.getByRole('heading', { name: 'This device cannot direct' }).waitFor();
  await button(sam, 'Go to the scoresheet').click();
  await sam.locator('.directing-say').waitFor({ state: 'detached' });
  assert.equal(await sam.locator('iframe').count(), 0);
  say('the laptop removed the phone');
  assert.deepEqual(tooWide, []);
  // Playwright turns service workers off in a way that fails in a sandboxed frame. The pages do not use them.
  assert.deepEqual(
    problems.filter((p) => !p.includes("'serviceWorker' property")),
    [],
  );
} catch (error) {
  failed = true;
  console.error(error);
  for (const [name, page] of Object.entries(pages))
    if (!page.isClosed()) await shot(page, `failed-${name.replace(' ', '-')}`).catch(() => {});
  console.error(problems);
}
site?.close();
stopWorker(MAILBOX);
await end(failed);
