/**
 * Varsity and JV in one building: 8 and 6 teams that never play each other, with playoffs, packets and
 * champions of their own.
 *
 * Build and run as for day.mjs.
 */
import assert from 'node:assert/strict';
import { end, open, PORT, problems, say, shot, startHub } from './support.mjs';

const pages = {};
let director;
const button = (name) => director.getByRole('button', { name });
const sheet = () => director.getByRole('dialog').last();
const division = (name) =>
  director.getByRole('group', { name: 'Division' }).getByRole('button', { name, exact: true });
const step = (name) =>
  director.getByRole('navigation', { name: 'Setup steps' }).getByRole('button', { name });

const SCHOOLS = ['Adams', 'Baker', 'Clark', 'Dixon', 'Ellis', 'Flynn', 'Grant', 'Hayes'];
const VARSITY = SCHOOLS;
const JV = SCHOOLS.slice(0, 6).map((s) => `${s} JV`);

let failed = false;
try {
  await startHub();
  director = pages.director = await open('Director', { width: 1366, height: 768 });
  await director.goto(`http://127.0.0.1:${PORT}/#token=test`);
  await director.getByLabel('Tournament name').fill('Two Divisions');
  await button('Create').click();

  // One pasted list, and then divisions. Who is in which is worked out from the names.
  await director.getByLabel('Teams, one per line').fill([...VARSITY, ...JV].join('\n'));
  await button('Add 14 teams').click();
  await shot(director, 'teams-before');
  await button('Add divisions').click();
  await sheet().getByText('8 teams', { exact: true }).waitFor();
  await sheet().getByText('6 teams', { exact: true }).waitFor();
  await shot(director, 'divisions-sheet');
  await sheet().getByRole('button', { name: 'Add divisions' }).click();
  await sheet().waitFor({ state: 'hidden' });
  await director.getByRole('heading', { name: 'Varsity 8 teams' }).waitFor();
  await director.getByRole('heading', { name: 'JV 6 teams' }).waitFor();
  await shot(director, 'teams-divided');
  say('a pasted list became two divisions');

  // A team in the wrong one is moved, and moved back, from its own panel.
  await director.getByRole('row', { name: 'Hayes', exact: true }).click();
  const inDivision = director.locator('.team-panel').getByRole('combobox');
  await inDivision.selectOption({ label: 'JV' });
  await director.getByRole('heading', { name: 'JV 7 teams' }).waitFor();
  await inDivision.selectOption({ label: 'Varsity' });
  await director.getByRole('heading', { name: 'JV 6 teams' }).waitFor();
  // More of them can say which they are in.
  await director.getByLabel('More teams, one per line').fill('Iverson\tJV\nJensen');
  await button('Add 2 teams').click();
  await director.getByRole('heading', { name: 'Varsity 9 teams' }).waitFor();
  await director.getByRole('heading', { name: 'JV 7 teams' }).waitFor();
  await button('Undo: add teams').click();
  await director.getByRole('heading', { name: 'Varsity 8 teams' }).waitFor();
  say('teams were moved, and a list with a division column was read');

  // Each has a format of its own, and nothing goes on until both do.
  await button('Next: Format').click();
  await shot(director, 'format-varsity');
  await button('Build a format').click();
  await sheet().getByRole('textbox', { name: 'Pools' }).fill('2');
  await sheet().getByRole('textbox', { name: 'Pools' }).press('Enter');
  const playoffs = sheet().getByRole('button', { name: 'Add playoffs' });
  if (await playoffs.isVisible()) await playoffs.click();
  await sheet().getByLabel('Earlier games for 1st place').selectOption({ label: 'Do not count' });
  await sheet().getByRole('combobox', { name: 'Final', exact: true }).selectOption({ label: 'One game' });
  await sheet()
    .getByText(/^7 rounds/)
    .waitFor();
  await shot(director, 'format-built');
  await button('Use this format').click();
  await sheet().waitFor({ state: 'hidden' });
  await director.getByText('JV still needs a format.').waitFor();
  assert.ok(await button('Next: Schedule').isDisabled(), 'it waits for JV');
  assert.ok(await step('Schedule').isDisabled());
  await shot(director, 'format-one-left');
  await division('JV').click();
  await director.getByText('so JV can use 3', { exact: false }).waitFor();
  await shot(director, 'format-jv');
  await button('Build a format').click();
  await sheet().getByRole('textbox', { name: 'Pools' }).fill('2');
  await sheet().getByRole('textbox', { name: 'Pools' }).press('Enter');
  if (await playoffs.isVisible()) await playoffs.click();
  await sheet().getByLabel('Teams playing for 1st place').fill('4');
  await sheet()
    .getByLabel(/^Teams playing for Places 5/)
    .fill('2');
  for (const place of ['1st place', 'Places 5–6'])
    await sheet()
      .getByLabel(`Earlier games for ${place}`)
      .selectOption({ label: 'Count, and are not replayed' });
  await sheet()
    .getByText(/^5 rounds/)
    .waitFor();
  await button('Use this format').click();
  await sheet().waitFor({ state: 'hidden' });
  assert.equal(await director.getByRole('radiogroup', { name: 'Format' }).count(), 1);
  await button('Next: Schedule').click();
  await director.getByRole('heading', { name: 'Schedule' }).waitFor();
  assert.equal(await director.getByRole('radiogroup', { name: 'Format' }).count(), 0);
  say('each division has its own format');

  await button('Change Varsity packets').click();
  await button('Number them 1 to 7').click();
  await sheet().getByRole('button', { name: 'Save' }).click();
  await sheet().waitFor({ state: 'hidden' });
  await button('Change JV packets').click();
  for (let n = 1; n <= 5; n++) await sheet().getByLabel(`Round ${n}`).fill(`Novice ${n}`);
  await sheet()
    .getByLabel(/Backup packets/)
    .fill('Spare');
  await shot(director, 'packets-jv');
  await sheet().getByRole('button', { name: 'Save' }).click();
  await sheet().waitFor({ state: 'hidden' });
  await director.getByText('JV: Novice 1 to Novice 5').waitFor();
  await shot(director, 'schedule');
  say('each division reads its own packets');

  for (const [name, size] of [
    ['phone', { width: 390, height: 844 }],
    ['dark', { width: 1366, height: 768 }],
  ]) {
    await director.setViewportSize(size);
    if (name === 'dark') await director.emulateMedia({ colorScheme: 'dark' });
    await shot(director, `schedule-${name}`);
    await step('Format').click();
    await shot(director, `format-${name}`);
    await step(/^Teams/).click();
    await shot(director, `teams-${name}`);
    await button('Change divisions').click();
    await shot(director, `sheet-${name}`);
    await sheet().getByRole('button', { name: 'Close' }).click();
    await step('Schedule').click();
  }
  await director.emulateMedia({ colorScheme: 'light' });
} catch (e) {
  failed = true;
  console.error(e);
  for (const [name, page] of Object.entries(pages)) await shot(page, `FAILED-${name}`).catch(() => {});
}
assert.deepEqual(problems, []);
await end(failed);
