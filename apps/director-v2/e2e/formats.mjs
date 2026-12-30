/**
 * Formats the director builds: pools with elimination playoffs and an advantaged final, one that cannot work,
 * and a bracket whose rounds fill in as results arrive.
 *
 * Build and run as for day.mjs.
 */
import assert from 'node:assert/strict';
import { end, open, PORT, problems, say, shot, startHub } from './support.mjs';

const pages = {};
let director;
const button = (name) => director.getByRole('button', { name });
const sheet = () => director.getByRole('dialog').last();

let failed = false;
try {
  await startHub();
  director = pages.director = await open('Director', { width: 1366, height: 900 });
  await director.goto(`http://127.0.0.1:${PORT}/#token=test`);
  await director.getByLabel('Tournament name').fill('Built By Hand');
  await button('Create').click();
  const names = Array.from({ length: 12 }, (_, i) => `Team ${String.fromCharCode(65 + i)}`);
  await director.getByLabel('Teams, one per line').fill(names.join('\n'));
  await button('Add 12 teams').click();
  await button('Next: Format').click();
  await shot(director, 'formats-list');
  await button('Build a format').click();
  await sheet()
    .getByText(/games each/)
    .waitFor();
  await shot(director, 'formats-start');

  await sheet().getByLabel('Teams playing for 1st place').fill('8');
  await sheet().getByText('The brackets hold 14 teams, and you have 12.').waitFor();
  assert.ok(await button('Use this format').isDisabled());
  await shot(director, 'formats-problem');
  await sheet().getByLabel('Teams playing for Places 9–14').fill('4');
  await sheet()
    .getByLabel('Games for 1st place', { exact: true })
    .selectOption({ label: 'Single elimination' });
  await sheet()
    .getByLabel('Games for Places 9–12', { exact: true })
    .selectOption({ label: 'Everyone plays twice' });
  await sheet()
    .getByText(/^11 rounds/)
    .waitFor();
  await shot(director, 'formats-built');
  await button('Use this format').click();
  await sheet().waitFor({ state: 'hidden' });
  await director.getByText('You built this format').waitFor();
  await shot(director, 'formats-chosen');
  await button('Next: Schedule').click();
  await director
    .getByText(/^Winner of/)
    .first()
    .waitFor();
  await shot(director, 'formats-schedule');
  say('a format was built, and a mistake in it explained');

  // On a phone, the same window.
  await director
    .locator('nav, aside')
    .getByRole('button', { name: /Format/ })
    .first()
    .click();
  await director.setViewportSize({ width: 390, height: 844 });
  await button('Change this format').click();
  await sheet()
    .getByText(/games each/)
    .waitFor();
  await shot(director, 'formats-phone');
  await director.setViewportSize({ width: 1366, height: 900 });
  // The lower four can also be finished after their pools.
  await sheet().getByLabel('Games for Places 9–12', { exact: true }).selectOption({ label: 'No more games' });
  await sheet().getByText('2 pools of 6, top 8 play on, single elimination').waitFor();
  await shot(director, 'formats-done');
  await sheet().getByRole('button', { name: 'Remove', exact: true }).click();
  await sheet().getByRole('textbox', { name: 'Pools' }).fill('1');
  await sheet().getByRole('textbox', { name: 'Pools' }).press('Enter');
  await sheet().getByLabel('Games', { exact: true }).selectOption({ label: 'Double elimination' });
  await sheet().getByText('Double elimination', { exact: true }).last().waitFor();
  await shot(director, 'formats-double');
  await button('Use this format').click();
  await sheet().waitFor({ state: 'hidden' });
  await button('Next: Schedule').click();
  await director
    .getByText(/^Winner of/)
    .first()
    .waitFor();
  await shot(director, 'formats-double-schedule');
  assert.deepEqual(problems, [], 'no page had an error');
  say('it was changed into a double elimination bracket');
} catch (e) {
  failed = true;
  console.error(e);
  for (const [name, page] of Object.entries(pages)) await shot(page, `FAILED-${name}`).catch(() => {});
}
await end(failed);
