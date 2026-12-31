/**
 * The staff code, through the real mailbox service, hub and Scorer: students check teams in on phones, a helper
 * answers a room, somebody with no code joins by name, and the director's own phone lets people in.
 *
 *   VITE_MAILBOX_URL=ws://localhost:48950 npx vite build --outDir dist-internet
 *   node apps/director-v2/e2e/staff.mjs [folder for screenshots]
 */
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { begin, end, finish, firstTossup, killHub, open, PORT, problems, wait } from './support.mjs';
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

/** A phone that opens a link, or qbsheet.com/join. It only has the internet, so all of this goes the long way. */
async function phone(name, link = `http://localhost:${SITE}/join`) {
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
const job = async (page, name) => {
  const all = button(page, 'All jobs');
  if (await all.isVisible()) await all.click();
  await page.locator('.staff-jobs button').filter({ hasText: name }).click();
};
const staffLink = async () => {
  const watch = new WebSocket(`ws://127.0.0.1:${PORT}/api/watch?token=test`);
  const link = await new Promise((ok) => {
    watch.onopen = () => watch.send(JSON.stringify({ screen: 'desk', round: null }));
    watch.onmessage = (e) => ok(JSON.parse(e.data).view.sign_in.link);
  });
  watch.close();
  return link;
};
const goTo = (label) => director.locator('.steps button').filter({ hasText: label }).click();
const checkedIn = (n) => director.locator('.steps button', { hasText: `${n} of 4 teams here` }).waitFor();

let failed = false;
try {
  [site] = await Promise.all([
    serveScorer(SITE),
    startWorker('mailbox', MAILBOX, { config: 'wrangler.hosted.jsonc' }),
  ]);
  await startHub(undefined, hubArgs);
  director = pages.director = await open('Director', { width: 1366, height: 900 });
  await director.goto(`http://127.0.0.1:${PORT}/#token=test`);
  await director.getByLabel('Tournament name').fill('Staff Classic');
  await button(director, 'Create').click();
  await director.getByLabel('Teams, one per line').fill('Greenwood A\nGreenwood B\nRiverton\nDixie');
  await button(director, 'Add 4 teams').click();
  await button(director, 'Next: Format').click();
  await button(director, 'Change scoring').click();
  await director.getByLabel('Tossups', { exact: true }).fill('2');
  await button(director, 'Save').click();
  await button(director, 'Use the suggested format').click();
  await goTo('Staff');
  await director
    .getByLabel('Staff, one per line')
    .fill('Jordan Hill, 555-0101, moderator\nSam Ortiz, scorekeeper\nPat Lee\nDana Cruz');
  await button(director, 'Add 4 people').click();
  await button(director, 'Fill empty rooms').click();
  await button(director, 'Staff code').click();
  const code = await director.locator('.staff-code .typed-code').innerText();
  assert.match(code, /^[2-9B-Y]{6}$/);
  await shot(director, 'staff-code');
  const pdf = await director.pdf({ format: 'Letter', preferCSSPageSize: false });
  if (process.argv[2]) writeFileSync(path.join(process.argv[2], 'staff-card.pdf'), pdf);
  await director.emulateMedia({ media: 'print' });
  assert.deepEqual(await director.locator('.paper:visible').count(), 1, 'only the staff card is printed');
  await director.emulateMedia({ media: 'screen' });
  await director.getByLabel('Close').click();
  say('the director has a staff list and one staff code');

  // Two students scan it and pick their names.
  const link = await staffLink();
  const [pat, sam] = await Promise.all([phone('pat', link), phone('sam', link)]);
  await pat.getByRole('heading', { name: 'Who are you?' }).waitFor();
  await shot(pat, 'staff-who');
  assert.equal(await pat.getByText('555').count(), 0);
  await pat.getByLabel('Your name').fill('pat');
  await button(pat, 'Pat Lee').click();
  await button(sam, 'Sam Ortiz').click();
  await Promise.all([connected(pat), connected(sam)]);
  await pat.locator('.staff-jobs').waitFor();
  await shot(pat, 'staff-home');
  await shot(sam, 'staff-duty');

  await goTo('Check-in');
  await Promise.all([job(pat, 'Check in'), job(sam, 'Check in')]);
  await button(pat, 'All 2 are here').click();
  await sam.getByLabel('Riverton', { exact: true }).check();
  await checkedIn(3);
  await sam.getByLabel('Greenwood A').and(sam.locator(':checked')).waitFor();
  await shot(pat, 'staff-check-in');
  await shot(director, 'staff-director-check-in');
  say('two phones checked in three teams, and each saw what the other did');

  // The director's undo is about the director's own change.
  await director.getByLabel('Dixie', { exact: true }).click();
  await checkedIn(4);
  await pat.getByRole('group', { name: 'List' }).getByRole('button').nth(1).click();
  await pat.getByLabel('Dana Cruz').check();
  await director.keyboard.press('Escape');
  await director.getByRole('button', { name: /^Undo/ }).click();
  await checkedIn(3);
  await pat.getByLabel('Dana Cruz').and(pat.locator(':checked')).waitFor();
  say('undo took back the director’s tick and no one else’s');

  // Ticks wait on the phone while Director is away, and through a reload.
  await killHub();
  await sam.getByText('Not connected').waitFor({ timeout: 40_000 });
  await sam.getByLabel('Dixie', { exact: true }).check();
  // Nobody reloads within a few milliseconds of a tick, which is how long saving it takes.
  await wait(100);
  await sam.reload();
  await job(sam, 'Check in');
  assert.ok(await sam.getByLabel('Dixie', { exact: true }).isChecked());
  await shot(sam, 'staff-away');
  await startHub('Staff Classic', hubArgs);
  await director.reload();
  await checkedIn(4);
  await Promise.all([connected(pat), connected(sam)]);
  say('a tick made while Director was closed arrived when it came back');

  // The director's own phone. It may let others in.
  const boss = await phone('boss', link);
  await button(boss, 'Dana Cruz').click();
  await connected(boss);
  await goTo('Staff');
  await button(director, 'Staff code').click();
  await director.getByLabel('Dana Cruz can let others in').click();
  await shot(director, 'staff-devices');
  await director.getByLabel('Close').click();

  // Somebody without a code, on the same network.
  const late = await phone('late');
  await late.getByLabel('Your name').fill('jordan hill');
  await shot(late, 'staff-join');
  await button(late, 'Join').click();
  const number = await late.locator('.join-number').innerText();
  assert.match(number, /^\d{3} \d{3}$/);
  await shot(late, 'staff-join-number');
  const ask = boss.locator('.staff-list li').filter({ hasText: number });
  await ask.waitFor();
  assert.match(await ask.innerText(), /jordan hill/);
  await shot(boss, 'staff-boss');
  await goTo('Rooms');
  await director
    .locator('.needs li')
    .filter({ hasText: number })
    .getByText('On your staff list as Moderator, Room')
    .waitFor();
  await shot(director, 'staff-asking');
  await button(ask, 'Allow').click();
  await connected(late);
  await late.getByText('You are the moderator', { exact: false }).waitFor();
  assert.equal(await director.locator('.needs .join-number').count(), 0);
  say('someone with only a name was let in from the director’s phone, and saw which room is theirs');

  // From the staff page into a room, and back.
  await button(director, 'Next: Run the day').click();
  await button(director, 'Start round 1').click();
  const enter = late.getByRole('button', { name: /^Score in Room/ });
  const room = (await enter.innerText()).replace('Score in', '').trim();
  await enter.click();
  await late.getByRole('heading', { name: room, exact: true }).waitFor();
  assert.match(room, /^Room \d$/);
  await connected(late);
  const { teams } = await begin(late);
  await firstTossup(late, teams[0], 20);
  await finish(late);
  await director.waitForFunction(() => document.querySelectorAll('.game.final').length === 1);
  const next = late.getByRole('button', { name: /^Go to round/ });
  if (await next.isVisible()) await next.click();
  await shot(late, 'staff-in-room');
  await button(late, 'Back to the staff page').click();
  await late.locator('.staff-jobs').waitFor();
  say(`they scored a game in ${room} and went back to the staff page`);

  // The other room asks for help, and a student goes.
  const links = await roomLinks();
  const other = await phone('other', links[room === 'Room 1' ? 1 : 0]);
  await connected(other);
  await button(other, 'Get the director').click();
  await other.getByText('Buzzers or device not working').click();
  await other
    .getByRole('dialog')
    .getByRole('button', { name: /director/i })
    .last()
    .click();
  await job(sam, 'Help rooms');
  await button(sam, 'I’m going').waitFor();
  await shot(sam, 'staff-help');
  await button(sam, 'I’m going').click();
  await other.getByText('Sam Ortiz is on the way.').first().waitFor();
  await director.getByText('Sam Ortiz is on the way.', { exact: false }).waitFor();
  await shot(other, 'staff-help-room');
  await shot(director, 'staff-help-director');
  await button(sam, 'Done').click();
  await director.getByText('Sam Ortiz is on the way.', { exact: false }).waitFor({ state: 'detached' });
  await other.getByRole('dialog').waitFor({ state: 'detached' });
  say('a room asked for help and saw that Sam was on the way');

  // A protest needs a ruling, so a student can go but not say that it is done with.
  await button(other, 'Get the director').click();
  await other.getByText('Protest or rules question').click();
  await other
    .getByRole('dialog')
    .getByRole('button', { name: /director/i })
    .last()
    .click();
  await sam.getByText('The director settles this one.').waitFor();
  assert.equal(await button(sam, 'Done').count(), 0);
  await director.locator('.needs').getByRole('button', { name: 'Done' }).click();
  await sam.getByText('The director settles this one.').waitFor({ state: 'detached' });
  say('a protest stayed open until the director ended it');

  // Going to a room that has a device asks, and a no leads back.
  await job(pat, 'Score a room');
  await pat.locator('.room-ways button').filter({ hasText: 'Has a device' }).first().click();
  await pat.getByText('Ask the director to let this one in').waitFor();
  await shot(pat, 'staff-taken');
  await director.locator('.needs li').filter({ hasText: 'Pat Lee' }).getByText('Don’t allow').click();
  await pat.getByText('did not let this device score').waitFor();
  await pat.locator('.staff-jobs, .staff-job-head').first().waitFor();
  say('a room that was taken asked the director first');

  // Scores from paper, once the director allows it.
  await button(director, 'Setup').click();
  await goTo('Rooms');
  await director
    .locator('.rooms-list button')
    .filter({ hasText: room === 'Room 1' ? 'Room 2' : 'Room 1' })
    .click();
  await director.getByLabel('Keeps score with').selectOption('paper');
  await goTo('Staff');
  await button(director, 'Staff code').click();
  await director.getByLabel('Type scores from paper').click();
  await job(sam, 'Type paper scores');
  const form = sam.locator('.staff-paper').first();
  await form.locator('input').nth(0).fill('250');
  await form.locator('input').nth(1).fill('105');
  await shot(sam, 'staff-paper');
  await button(form, 'Save score').click();
  await sam.getByText('No scores to type').waitFor();
  say('a score from paper was typed on a phone');

  await director.locator('.staff-code').getByRole('button', { name: 'New code' }).click();
  await director.getByRole('button', { name: 'Make a new code' }).click();
  await sam.getByText('This device is signed out').waitFor({ timeout: 40_000 });
  await shot(sam, 'staff-out');
  await wait(300);
  assert.notEqual(
    await director
      .locator('.staff-code .typed-code')
      .innerText()
      .catch(() => ''),
    code,
  );
  await director.getByLabel('Close').click();
  // With something that needs the director, the button's name says how many.
  await button(director, /^Run/).click();
  await director.waitForFunction(() => document.querySelectorAll('.game.final').length === 2);
  console.log(await director.locator('.needs').allInnerTexts());
  say('a new staff code signed everyone out, and both scores stayed');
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
