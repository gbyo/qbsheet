/**
 * Scores that come in on paper, through the real programs: the director types a whole scoresheet, is told
 * what does not add up, and opens it again to change it. A game Scorer kept opens in the same window.
 *
 * Build and run as for day.mjs.
 */
import assert from 'node:assert/strict';
import { begin, end, finish, firstTossup, open, PORT, problems } from './support.mjs';
import { roomBrowser, roomLinks, say, shot, startHub } from './support.mjs';

const pages = {};
let director;
const button = (name) => director.getByRole('button', { name });
const cell = (name) => director.getByRole('dialog').getByLabel(name, { exact: true });

let failed = false;
try {
  await startHub();
  director = pages.director = await open('Director', { width: 1366, height: 900 });
  await director.goto(`http://127.0.0.1:${PORT}/#token=test`);
  await director.getByLabel('Tournament name').fill('Paper Day');
  await button('Create').click();
  await director.getByLabel('Teams, one per line').fill('Greenwood A\nRiverton\nLakeside B\nDixie');
  await button('Add 4 teams').click();
  await button('Next: Format').click();
  await button('Change scoring').click();
  await director.getByLabel('Tossups', { exact: true }).fill('3');
  await director.getByLabel('Other point values').fill('5, −10');
  await shot(director, 'paper-scoring');
  await director.getByRole('button', { name: 'Save', exact: true }).click();
  await director.getByText('15/10/5/−5/−10').waitFor();
  await button('Use the suggested format').click();
  await button('Next: Rooms').click();
  await director.locator('.room-code svg').waitFor();
  const links = await roomLinks();
  await button('Next: Run the day').click();
  await button('Start round 1').click();
  say('a round is on');

  // Room 1 keeps score in Scorer, with the extra values.
  const room = (pages.room = await open('room', { width: 1080, height: 810 }, roomBrowser));
  await room.goto(links[0]);
  await room.getByText('Connected', { exact: true }).waitFor({ timeout: 40_000 });
  const { teams } = await begin(room);
  await shot(room, 'paper-room');
  // Every button is in sight, on an iPad and on a phone.
  const hidden = () =>
    room
      .locator('.scorer-roster')
      .evaluateAll((all) => all.filter((x) => x.scrollWidth > x.clientWidth).length);
  assert.equal(await hidden(), 0);
  await room.setViewportSize({ width: 390, height: 844 });
  assert.equal(await hidden(), 0);
  await shot(room, 'paper-room-phone');
  await room.setViewportSize({ width: 1080, height: 810 });
  await firstTossup(room, teams[0], 20);
  await room.getByRole('button', { name: 'No buzz' }).click();
  await finish(room);
  await director.locator('.game', { hasText: 'Final' }).getByText('35', { exact: true }).waitFor();
  say('room 1 sent its game');

  // Room 2 hands over a sheet of paper.
  await button(/Enter score/).click();
  const sheet = director.getByRole('dialog');
  await button('Add players and bonuses').click();
  const names = await sheet.locator('.box-team th:first-child').allTextContents();
  await shot(director, 'paper-empty');
  const type = async (team, line, name, counts) => {
    await cell(`${names[team]}, new player ${line + 1}`).fill(name);
    for (const [value, n] of Object.entries(counts)) await cell(`${value}, ${name}`).fill(String(n));
  };
  await type(0, 0, 'Ana', { 15: 1, 10: 1 });
  await type(0, 1, 'Bo', { '−5': 1 });
  await type(1, 0, 'Cy', { 5: 1 });
  await sheet.getByLabel('Points on 2 bonuses').fill('40');
  await sheet.getByLabel('Points on 1 bonus').fill('10');
  await sheet.getByLabel(names[0], { exact: true }).first().fill('70');
  await sheet.getByText('Adds up to 60, not 70').waitFor();
  await sheet.getByLabel('Moderator').fill('Mrs. Bell');
  await sheet.getByLabel('Notes').fill('Read by candlelight');
  await shot(director, 'paper-typed');
  await sheet.getByRole('button', { name: 'Save', exact: true }).click();
  const ask = director.getByRole('alertdialog').or(director.getByRole('dialog', { name: /anyway/ }));
  await ask.getByText(`${names[0]} adds up to 60, not 70.`).waitFor();
  await ask.getByRole('button', { name: 'Cancel' }).click();
  await sheet.getByLabel(names[0], { exact: true }).first().fill('');
  await sheet.getByRole('button', { name: 'Save', exact: true }).click();
  await sheet.waitFor({ state: 'hidden' });
  await director.locator('.side b', { hasText: '60' }).waitFor();
  say('a paper scoresheet was typed in, and its mistake pointed out');

  // Opened again, it is all still there.
  await director.setViewportSize({ width: 390, height: 844 });
  await director.locator('.games button', { hasText: names[0] }).first().click();
  assert.equal(await cell('15, Ana').inputValue(), '1');
  assert.equal(await sheet.getByLabel('Moderator').inputValue(), 'Mrs. Bell');
  await shot(director, 'paper-phone');
  await director.setViewportSize({ width: 1366, height: 900 });
  await cell('10, Ana').fill('2');
  await sheet.getByLabel('Points on 3 bonuses').waitFor();
  await cell('10, Ana').fill('1');
  await sheet.getByRole('button', { name: 'Save', exact: true }).click();
  await sheet.waitFor({ state: 'hidden' });

  // The game from Scorer opens in the same window, and warns about its questions.
  await director.locator('.games button', { hasText: teams[0] }).first().click();
  await sheet.locator('.box-team').first().waitFor();
  await cell(`15, ${teams[0].replace(/[^\w]/g, '')} 1`).fill('0');
  await sheet.getByText('removes this game’s record of each question').waitFor();
  await shot(director, 'paper-scorer');
  await sheet.getByRole('button', { name: 'Close' }).click();

  const report = await (
    await fetch(`http://127.0.0.1:${PORT}/api/export/qbj`, { headers: { authorization: 'Bearer test' } })
  ).json();
  const match = report.objects.filter((o) => o.type === 'Match').find((m) => m.moderator === 'Mrs. Bell');
  assert.equal(match?.notes, 'Read by candlelight');
  assert.deepEqual(problems, [], 'no page had an error');
  say('all of it reached the exported file');
} catch (e) {
  failed = true;
  console.error(e);
  for (const [name, page] of Object.entries(pages)) await shot(page, `FAILED-${name}`).catch(() => {});
}
await end(failed);
