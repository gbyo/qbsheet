/**
 * Choosing how rooms keep score: for every room, for one room, and in the middle of a round.
 *
 *   node apps/director-v2/e2e/rooms.mjs [folder for screenshots]
 */
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { end, open, PORT, problems, say, shot, startHub } from './support.mjs';
import { startWorker, stopWorker } from './workers.mjs';

const MAILBOX = 48957;
const folder = process.argv[2];
let failed = false;
let director;
const button = (name) => director.getByRole('button', { name });
const way = (name) => director.locator('.way').filter({ hasText: name });
const inRoom = (name) => director.locator('.rooms-list button').filter({ hasText: name });
const chosen = async (name) =>
  director.locator('.way[data-selected]').filter({ hasText: name }).waitFor({ timeout: 5000 });
/** What the printer would get, and how many pages it takes. */
async function printed(name) {
  const pdf = await director.pdf({ format: 'Letter', preferCSSPageSize: false });
  if (folder) {
    mkdirSync(folder, { recursive: true });
    writeFileSync(path.join(folder, `${name}.pdf`), pdf);
  }
  return pdf.toString('latin1').match(/\/Type\s*\/Page\b(?!s)/g).length;
}

try {
  await startWorker('mailbox', MAILBOX, { config: 'wrangler.hosted.jsonc' });
  await startHub(undefined, ['--mailbox', `ws://127.0.0.1:${MAILBOX}`]);
  director = await open('Director', { width: 1366, height: 900 });
  await director.goto(`http://127.0.0.1:${PORT}/#token=test`);
  await director.getByLabel('Tournament name').fill('Four Rooms');
  await button('Create').click();
  await director
    .getByLabel('Teams, one per line')
    .fill(
      'Greenwood A, Bartholomew Featherstonehaugh, Amy Li, João da Silva, Priya N.\nGreenwood B\nRiverton\nLakeside\nDixie\nEaston\nWesley\nBartholomew Consolidated',
    );
  await button('Add 8 teams').click();
  await button('Next: Format').click();
  await button('Use the suggested format').click();
  await button('Next: Rooms').click();

  await chosen('QBSheet');
  await director.locator('[data-service=internet][data-status=on]').waitFor();
  await director.locator('.room-code svg').waitFor();
  await shot(director, 'rooms-qbsheet');
  await director.getByText('If a room can’t connect', { exact: true }).click();
  await shot(director, 'rooms-cannot-connect');

  // Room links: each room's link takes the place of its code, and there are no desk cards to print.
  await director.getByText('Room links', { exact: true }).click();
  await button('Copy every room’s link').waitFor();
  await director.locator('.room-code svg').waitFor({ state: 'hidden' });
  assert.equal(await button('Desk cards').count(), 0);
  await director.getByText('No Google Form yet.').waitFor();
  await shot(director, 'rooms-links');
  await director.setViewportSize({ width: 560, height: 900 });
  await shot(director, 'rooms-guide-narrow');
  await director.setViewportSize({ width: 1366, height: 900 });
  await director.getByText('This Wi-Fi only', { exact: true }).click();
  await director.getByText('Put the device on the same Wi-Fi').waitFor();
  await director.locator('[data-service=internet]').waitFor({ state: 'detached' });
  await director.getByText(/^Automatic ?Recommended/).click();
  await director.locator('[data-service=internet][data-status=on]').waitFor();
  // The recommended way is already chosen. Pressing it asks for the form, and without one there is a warning.
  assert.ok(await director.getByRole('radio', { name: /^Automatically and by Google Form/ }).isChecked());
  await director.getByText('Automatically and by Google Form').click();
  assert.ok(await director.getByRole('checkbox', { name: /^Google Form/ }).isChecked());
  await shot(director, 'rooms-form');
  await director.getByRole('button', { name: 'Close', exact: true }).click();
  await director.getByText('No Google Form yet.').waitFor();
  await button('Done choosing').click();
  await director.getByText('Rooms use QBSheet.').waitFor();
  assert.equal(await director.getByRole('radio').count(), 0);
  await shot(director, 'rooms-settled');
  await director.locator('[data-service=ways]').getByRole('button').click();
  say('each way to connect was tried, and the choices fold away when they are done');
  const cards = await printed('desk-cards');
  assert.equal(cards, 4);
  // A saved PDF takes the page's name.
  assert.equal(await director.title(), 'Four Rooms - Desk cards');
  say('QBSheet is already chosen, and each room prints one desk card');

  await director.getByLabel('Keeps score with').selectOption('paper');
  await inRoom('Room 1').getByText('Paper').waitFor();
  await inRoom('Room 2').getByText('No device yet').waitFor();
  await chosen('QBSheet');
  await shot(director, 'rooms-one-on-paper');
  await button('Desk cards').click();
  assert.equal(await printed('desk-cards-three'), 3, 'a room on paper has no desk card');
  await button('Scoresheets').click();
  assert.equal(await director.title(), 'Four Rooms - Scoresheets');
  assert.equal(await printed('scoresheets'), 8, 'seven rounds and a blank one');
  // The longest rules there are, with parts and breaks, still fit on one page for each game.
  for (const rules of ['Virginia (VHSL)', 'Masonic Bowl']) {
    const setup = director.locator('nav, aside').getByRole('button', { name: /Format/ });
    await setup.first().click();
    await director.getByRole('button', { name: 'Change scoring', exact: true }).click();
    await director
      .getByRole('dialog')
      .getByRole('combobox', { name: /^Rules/ })
      .selectOption(rules);
    await director.getByRole('dialog').getByRole('button', { name: 'Save', exact: true }).click();
    await director.getByText(rules).first().waitFor();
    await director
      .locator('nav, aside')
      .getByRole('button', { name: /^4?\s*Rooms/ })
      .first()
      .click();
    await button('Scoresheets').click();
    assert.equal(await printed(`scoresheets-${rules.slice(0, 7)}`), 8, `${rules}: each game on one page`);
  }
  say('one room is on paper: it prints a sheet for every game, each on one page');

  await way('Another app').click();
  await chosen('Another app');
  await inRoom('Room 1').getByText('Another app').waitFor();
  assert.equal(await button('Desk cards').count(), 0);
  await shot(director, 'rooms-another-app');
  await way('Paper').click();
  await chosen('Paper');
  await shot(director, 'rooms-paper');

  await button('Next: Run the day').click();
  await button('Start round 1').click();
  await director.locator('.game').first().getByText('On paper').waitFor();
  await shot(director, 'rooms-run-on-paper');
  await director.getByRole('button', { name: 'Setup', exact: true }).click();
  await button(/^4?\s*Rooms/)
    .first()
    .click();
  await inRoom('Room 3').click();
  await director.getByLabel('Keeps score with').selectOption('qbsheet');
  await inRoom('Room 3').getByText('No device yet').waitFor();
  await director.locator('.room-code svg').waitFor();
  say('a room changed from paper to QBSheet in the middle of round 1');

  await director.emulateMedia({ colorScheme: 'dark' });
  await shot(director, 'rooms-dark');
  await director.emulateMedia({ colorScheme: 'light' });
  await director.setViewportSize({ width: 390, height: 844 });
  await shot(director, 'rooms-phone');
  assert.ok(
    await director.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    'nothing is cut off on a phone',
  );
  assert.deepEqual(problems, []);
} catch (error) {
  failed = true;
  console.error(error, problems);
  if (director) await shot(director, 'failed').catch(() => {});
}
stopWorker(MAILBOX);
await end(failed);
