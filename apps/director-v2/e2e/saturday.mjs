/**
 * The things that go wrong on a real Saturday, through the real programs: a game built in parts from a
 * saved template, planned times, a room that needs the director, a wrong packet, a team that turns up
 * late, and a player whose name was spelled wrong.
 *
 * Build and run as for day.mjs.
 */
import assert from 'node:assert/strict';
import { begin, end, finish, moveOn, open, PORT, problems, player } from './support.mjs';
import { roomBrowser, roomLinks, say, shot, startHub } from './support.mjs';

const TEAMS = ['Greenwood', 'Riverton', 'Lakeside', 'Dixie', 'Emerald'];
let director;
const rooms = [];
const button = (name, exact = false) => director.getByRole('button', { name, exact });
const dialog = () => director.getByRole('dialog').last();
const field = (label) => dialog().getByLabel(label, { exact: true });
const step = (name) =>
  director.getByRole('navigation', { name: 'Tournament' }).getByRole('button', { name }).click();
const save = async () => {
  await dialog().getByRole('button', { name: 'Save', exact: true }).click();
  await director.getByRole('dialog').waitFor({ state: 'detached' });
};
/** The team with the player whose name was fixed. */
let renamed;
/** A game of this day's rules: three tossups, then a turn for each team, then two more tossups. */
async function play(page, { first = true } = {}) {
  const { teams } = await begin(page);
  // The renamed player has the new name in the room too.
  const lead = teams[0] === renamed ? 'Jordan Hill' : player(teams[0], 1);
  await page.getByRole('button', { name: `${lead} Power`, exact: true }).click();
  await page.getByLabel('Bonus').getByRole('button', { name: '20', exact: true }).click();
  await page.getByRole('button', { name: 'No buzz' }).click();
  if (first) {
    await page.getByRole('button', { name: 'Start break' }).click();
    await shot(page, 'room-break');
    await page
      .getByRole('button', { name: /Continue$/ })
      .first()
      .click();
  }
  await page.getByRole('region', { name: 'Directed' }).waitFor();
  if (first) await shot(page, 'room-turn-first');
  await page.getByRole('button', { name: teams[1], exact: true }).click();
  if (first) await shot(page, 'room-turn');
  await page.getByRole('button', { name: `${teams[1]}, 3 right, 30 points` }).click();
  // The other team gets the one they missed.
  await page.getByRole('button', { name: `${teams[0]}, 1 right, 10 points` }).click();
  await page.getByRole('button', { name: `${teams[0]}, 4 right, 50 points` }).click();
  return teams;
}

let failed = false;
try {
  await startHub();
  director = await open('Director', { width: 1366, height: 768 });
  await director.goto(`http://127.0.0.1:${PORT}/#token=test`);
  await director.getByLabel('Tournament name').fill('Long Saturday');
  await button('Create').click();
  await director.getByLabel('Teams, one per line').fill(TEAMS.join('\n'));
  await button('Add 5 teams').click();
  await button('Next: Format').click();

  await button('Change scoring').click();
  await shot(director, 'sat-rules');
  await dialog()
    .getByRole('combobox', { name: /^Rules/ })
    .selectOption('Illinois middle school (IESA)');
  await shot(director, 'sat-rules-state');
  await dialog()
    .getByRole('combobox', { name: /^Rules/ })
    .selectOption('NAQT, untimed');
  await dialog()
    .getByLabel(/Build it in parts/)
    .check();
  const parts = dialog().locator('.parts > ol > li');
  await parts.nth(0).getByLabel('How many').fill('2');
  await dialog().getByRole('group', { name: 'Add a part' }).getByRole('button', { name: 'Directed' }).click();
  await parts.nth(1).getByLabel('Turns for each team').fill('1');
  await parts.nth(1).getByLabel('Answers in a turn').fill('4');
  await parts.nth(1).getByLabel('Extra for all of them').fill('10');
  await dialog().getByRole('group', { name: 'Add a part' }).getByRole('button', { name: 'Tossups' }).click();
  await parts.nth(2).getByLabel('How many').fill('1');
  await dialog().getByLabel('After part 1').selectOption('Break');
  await field('Timeouts for each team').fill('1');
  await shot(director, 'sat-parts');
  await parts.nth(1).scrollIntoViewIfNeeded();
  await shot(director, 'sat-parts-top');
  // On a phone nothing is wider than the screen.
  await director.setViewportSize({ width: 390, height: 844 });
  assert.equal(await dialog().evaluate((d) => d.scrollWidth > d.clientWidth), false);
  await parts.nth(1).scrollIntoViewIfNeeded();
  await shot(director, 'sat-parts-phone');
  await director.setViewportSize({ width: 1366, height: 768 });
  await dialog().getByRole('button', { name: 'Save as a template' }).click();
  await field('Template name').fill('Greenwood Saturday');
  await shot(director, 'sat-template');
  await dialog().getByRole('button', { name: 'Save template' }).click();
  await dialog().getByRole('button', { name: 'Delete the template Greenwood Saturday' }).waitFor();
  await save();
  await director.getByText('Greenwood Saturday').first().waitFor();
  say('built the rounds, and saved them as a template');

  await button('Change ties').click();
  await shot(director, 'sat-ties');
  await director.keyboard.press('Escape');
  await button('Increase Rooms you can use').click();
  await button('Use the suggested format').click();
  await shot(director, 'sat-format');
  await step(/Setup/);
  await button(/Schedule/)
    .first()
    .click();
  await director.getByLabel('Lunch break').selectOption({ label: 'After round 2' });
  await button('Change times').click();
  await field('Round 1 starts').fill('00:01');
  await field('Minutes for each round').fill('30');
  await shot(director, 'sat-times');
  await save();
  await director.getByText(/12:01/).first().waitFor();
  await button(/packet/i)
    .first()
    .click();
  await dialog()
    .getByLabel(/^Backup packets/)
    .fill('Extra 1\nExtra 2');
  await shot(director, 'sat-packets');
  await save();
  await director.getByText('Not chosen, 2 backups').waitFor();
  await shot(director, 'sat-schedule');

  await button('Next: Rooms').click();
  await director.locator('.room-code svg').waitFor();
  await director
    .getByRole('button', { name: /Room 3/ })
    .first()
    .waitFor();
  const links = await roomLinks();
  for (const [i, size] of [
    { width: 1080, height: 810 },
    { width: 390, height: 844 },
    { width: 1080, height: 810 },
  ].entries()) {
    rooms[i] = await open(`Room ${i + 1}`, size, roomBrowser);
    await rooms[i].goto(links[i]);
    await rooms[i].getByText('Connected', { exact: true }).waitFor();
  }
  // A room on paper gets sheets with the same parts on them.
  await button('Room 3').click();
  await director.getByLabel('Keeps score with').selectOption('paper');
  await button('Scoresheets').click();
  await director.emulateMedia({ media: 'print' });
  await director.locator('.score-sheet').first().waitFor();
  await shot(director, 'sat-paper');
  await director.emulateMedia({ media: 'screen' });
  await director.getByLabel('Keeps score with').selectOption('qbsheet');
  await step(/Run/);
  await director.getByText(/Round 1 starts at 12:01/).waitFor();
  await shot(director, 'sat-before');
  await button('Start round 1', true).click();
  await director.locator('.page-head h1', { hasText: 'Round 1' }).waitFor();

  const [one, two] = rooms;
  // Room 1 has the wrong packet.
  await one.getByRole('button', { name: 'Get the director' }).click();
  await one.getByLabel('Wrong packet, or a team has heard it').check();
  await shot(one, 'room-call');
  await one.getByRole('dialog').getByRole('button', { name: 'Get the director' }).click();
  await director.getByText('Wrong packet, or a team has heard it').waitFor();
  await one.getByRole('dialog').getByText('The director knows you need help.').waitFor();
  await one.getByRole('dialog').getByRole('button', { name: 'OK' }).click();
  await shot(director, 'sat-call');
  await director.setViewportSize({ width: 390, height: 844 });
  await shot(director, 'sat-call-phone');
  await director.setViewportSize({ width: 1366, height: 768 });
  await button('On my way').click();
  await one.getByText('The director is on the way.').waitFor();
  await shot(one, 'room-coming');
  await button('Change the packet').click();
  await dialog()
    .getByLabel(/^This game reads/)
    .selectOption('Extra 1');
  await dialog()
    .getByLabel(/^Started by mistake/)
    .selectOption('Packet 3');
  await shot(director, 'sat-reading');
  await save();
  await one.getByText('Extra 1').first().waitFor();
  await button('Done').click();
  await one.getByText('The director is on the way.').waitFor({ state: 'detached' });
  say('a room asked for the director, and was given another packet');

  const [a, b] = await Promise.all([play(one), play(two, { first: false })]);
  await shot(two, 'room-phone');
  await Promise.all([finish(one), finish(two)]);
  await director.locator('.side b', { hasText: '95' }).first().waitFor();
  assert.equal(await director.locator('.side b', { hasText: '30' }).count(), 2);
  await shot(director, 'sat-after');
  // The box score has a place for each part, and what the room sent is in it.
  await director.locator('.game').first().click();
  assert.equal(await field('Directed').first().inputValue(), '60');
  await shot(director, 'sat-box');
  await dialog().getByRole('button', { name: 'Close' }).click();
  say('two games were played in parts');

  await director
    .getByText(/heard|Packet 3/)
    .first()
    .waitFor();

  // A name was spelled wrong, and that player has already played.
  await step(/Setup/);
  await button(/Teams/).first().click();
  await director
    .getByRole('button', { name: new RegExp(`^${a[0]}`) })
    .first()
    .click();
  await director.getByLabel('Player 1', { exact: true }).fill('Jordan Hill');
  await director.getByText(/becomes Jordan Hill, in 1 finished game too/).waitFor();
  await shot(director, 'sat-rename');
  await button('Add a late team').click();
  await field('Team').fill('Abbeville');
  await shot(director, 'sat-late');
  await dialog().getByRole('button', { name: 'Add team' }).click();
  await director.getByRole('dialog').waitFor({ state: 'detached' });
  await director.getByText('Abbeville').first().waitFor();
  renamed = a[0];
  say('fixed a name, and let a team in after round 1');

  await step(/Run/);
  await shot(director, 'sat-before-2');
  await button('Start round 2', true).click();
  await director.locator('.page-head h1', { hasText: 'Round 2' }).waitFor();
  assert.equal(await director.locator('.game').count(), 3, 'nobody has a bye any more');
  await Promise.all(
    rooms.map(async (page) => {
      await moveOn(page);
      await play(page, { first: false });
      await finish(page);
    }),
  );
  await step(/Standings|Reports|Stats/);
  await shot(director, 'sat-standings');
  await button('Individuals').click();
  await director
    .getByRole('cell', { name: 'Jordan Hill' })
    .or(director.getByText('Jordan Hill'))
    .first()
    .waitFor();
  assert.equal(await director.getByText(player(a[0], 1), { exact: true }).count(), 0, 'the old name is gone');
  assert(b.length === 2);
  await shot(director, 'sat-individuals');
  assert.deepEqual(problems, []);
  say('the late team played, and the reports have the right name');
} catch (e) {
  failed = true;
  console.error(e);
  await shot(director, 'failed-director');
  await Promise.all(rooms.map((r, i) => shot(r, `failed-room-${i + 1}`)));
  console.error(problems);
}
await end(failed);
