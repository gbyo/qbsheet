/**
 * The director changes things while rooms are scoring, through the real programs: the rules, the number
 * of rooms, the whole format, and at last the computer itself. No room loses a score, and each person
 * is told what is going on.
 *
 * Build and run as for day.mjs.
 */
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { begin, end, finish, firstTossup, killHub, open, PORT, problems } from './support.mjs';
import { roomBrowser, roomLinks, say, shot, startHub } from './support.mjs';

const TEAMS = ['Greenwood A', 'Riverton', 'Lakeside B', 'Dixie'];
let director;
const pages = {};
const button = (page, name) => page.getByRole('button', { name });
const step = (name) =>
  director.getByRole('navigation', { name: 'Tournament' }).getByRole('button', { name }).click();
const startRound = async (n) => {
  await button(director, `Start round ${n}`).click();
  await director.locator('.page-head h1', { hasText: `Round ${n}` }).waitFor();
};
const setTossups = async (n) => {
  await button(director, 'Change scoring').click();
  await director.getByLabel('Tossups', { exact: true }).fill(String(n));
  await director.getByRole('button', { name: 'Save', exact: true }).click();
};
const connect = async (page, link) => {
  await page.goto('about:blank');
  await page.goto(link);
  await page.getByText('Connected', { exact: true }).waitFor({ timeout: 40_000 });
};

let failed = false;
try {
  await startHub();
  director = pages.director = await open('Director', { width: 1366, height: 768 });
  await director.goto(`http://127.0.0.1:${PORT}/#token=test`);
  await director.getByLabel('Tournament name').fill('Changing Day');
  await button(director, 'Create').click();
  await director.getByLabel('Teams, one per line').fill(TEAMS.join('\n'));
  await button(director, 'Add 4 teams').click();
  await button(director, 'Next: Format').click();
  await setTossups(3);
  await button(director, 'Use the suggested format').click();
  await button(director, 'Next: Rooms').click();
  await director.locator('.room-code svg').waitFor();
  const links = await roomLinks();
  const [one, two] = await Promise.all(
    ['one', 'two'].map(async (name, i) => {
      pages[name] = await open(name, { width: 1080, height: 810 }, roomBrowser);
      await connect(pages[name], links[i]);
      return pages[name];
    }),
  );
  await button(director, 'Next: Run the day').click();
  await startRound(1);

  const first = await begin(one);
  await firstTossup(one, first.teams[0], 20);
  await director.locator('.side b', { hasText: '35' }).waitFor();
  await step(/Setup/);
  await button(director, /Format/)
    .first()
    .click();
  await setTossups(4);
  await director.getByText('They keep the old scoring').waitFor();
  await shot(director, 'changes-rules');
  await button(director, 'Change it').click();
  await director.getByText('Change this anyway?').waitFor({ state: 'hidden' });
  // A game started in the moment before the new rules reach the room rightly keeps the old ones.
  await connect(two, links[1]);
  const second = await begin(two);
  await one
    .getByText(/Tossup 2 of 3/)
    .first()
    .waitFor();
  await two
    .getByText(/Tossup 1 of 4/)
    .first()
    .waitFor();
  say('the game being played kept its rules, and the next one uses the new rules');

  await button(director, 'Increase Rooms you can use').click();
  await step(/Run/);
  await director.locator('.side b', { hasText: '35' }).waitFor();
  assert.equal(await director.getByText('Change this anyway?').count(), 0);
  say('a third room did not touch the games');

  await step(/Setup/);
  await button(director, /Format/)
    .first()
    .click();
  await director.getByRole('textbox', { name: 'Rounds you have time for' }).fill('6');
  await director.keyboard.press('Tab');
  await director.locator('.plan:not([data-selected]):not([data-disabled])').first().click();
  await director.getByText('makes a new schedule without them').waitFor();
  await shot(director, 'changes-format');
  await button(director, 'Change it').click();
  await one.getByText('This game is no longer in this room.').waitFor();
  await shot(one, 'changes-told');
  await button(one, 'No buzz').click();
  await finish(one);
  await step(/Run/);
  await director.getByText(/that game is not on the schedule/).waitFor();
  await shot(director, 'changes-extra-score');
  await button(director, /^Use it for round/).click();
  await director.getByText(/that game is not on the schedule/).waitFor({ state: 'hidden' });
  say('the score from the old schedule was offered, and used');

  await firstTossup(two, second.teams[0], 20);
  await button(two, 'No buzz').click();
  await button(two, 'No buzz').click();
  const saving = director.waitForEvent('download');
  await button(director, 'Save a copy').click();
  const elsewhere = mkdtempSync(path.join(tmpdir(), 'qbs-e2e-new-'));
  const copy = path.join(elsewhere, 'usb', 'Changing Day.qbst');
  await (await saving).saveAs(copy);
  await finish(two);
  await director.getByText(/that game is not on the schedule/).waitFor();
  killHub();
  await startHub(undefined, [], elsewhere);
  await director.goto('about:blank');
  await director.goto(`http://127.0.0.1:${PORT}/#token=test`);
  await shot(director, 'changes-new-computer');
  await director.getByLabel('Open a file').setInputFiles(copy);
  await button(director, /Run/).first().waitFor();
  const again = await roomLinks();
  assert.deepEqual(again, links.concat(again.slice(2)), 'the printed codes still work');
  await Promise.all([connect(one, again[0]), connect(two, again[1])]);
  await step(/Run/);
  await director.getByText(/that game is not on the schedule/).waitFor();
  await button(director, /^Use it for round/).click();
  say('another computer opened the copy, and the room sent what the copy did not have');
  await shot(director, 'changes-end');
  assert.deepEqual(problems, []);
} catch (e) {
  failed = true;
  console.error(e);
  for (const [name, page] of Object.entries(pages))
    if (!page.isClosed()) await shot(page, `failed-changes-${name}`).catch(() => {});
}
await end(failed);
