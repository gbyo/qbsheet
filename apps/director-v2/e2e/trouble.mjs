/**
 * What goes wrong in a room in the middle of a game, through the real programs: the iPad dies and
 * another takes over, the page is open twice, the director removes the device or moves the game. In
 * every case the scorekeeper can go on, and nothing scored is lost.
 *
 * Build and run as for day.mjs.
 */
import assert from 'node:assert/strict';
import { begin, end, finish, firstTossup, open, player, PORT, problems } from './support.mjs';
import { roomBrowser, roomLinks, say, shot, startHub } from './support.mjs';

const TEAMS = ['Greenwood A', 'Riverton', 'Lakeside B', 'Dixie'];
const SIZE = { width: 1080, height: 810 };
let director;
const pages = {};
const scoreOf = (page, team) => page.getByLabel(`${team} score`).textContent();
const button = (page, name) => page.getByRole('button', { name });

async function startRound(n) {
  await button(director, `Start round ${n}`).click();
  await director.locator('.page-head h1', { hasText: `Round ${n}` }).waitFor();
}
async function settled(count) {
  await director.waitForFunction((n) => document.querySelectorAll('.game.final').length === n, count);
}

let failed = false;
try {
  await startHub();
  director = pages.director = await open('Director', { width: 1366, height: 768 });
  await director.goto(`http://127.0.0.1:${PORT}/#token=test`);
  await director.getByLabel('Tournament name').fill('Winter Classic');
  await button(director, 'Create').click();
  await director.getByLabel('Teams, one per line').fill(TEAMS.join('\n'));
  await button(director, 'Add 4 teams').click();
  // Typing players for the first two teams never leaves the keyboard: Enter moves down, then to the next team.
  for (const team of TEAMS.slice(0, 2)) {
    await director.waitForFunction(
      (n) => document.activeElement.closest('.team-panel')?.getAttribute('aria-label') === n,
      team,
    );
    for (const n of [1, 2]) {
      await director.keyboard.type(player(team, n));
      await director.keyboard.press('Enter');
    }
    await director.keyboard.press('Enter');
  }
  await button(director, 'Next: Format').click();
  await button(director, 'Change scoring').click();
  await director.getByLabel('Tossups', { exact: true }).fill('3');
  await director.getByRole('button', { name: 'Save', exact: true }).click();
  await director.getByText('3 tossups, 15/10/−5, with bonuses').waitFor();
  await button(director, 'Use the suggested format').click();
  await button(director, 'Next: Rooms').click();
  await director.locator('.room-code svg').waitFor();
  const links = await roomLinks();
  const join = async (name, link) => {
    const page = (pages[name] = await open(name, SIZE, roomBrowser));
    await page.goto(link);
    return page;
  };
  const one = await join('one', links[0]);
  const two = await join('two', links[1]);
  await Promise.all([one, two].map((p) => p.getByText('Connected', { exact: true }).waitFor()));
  await button(director, 'Next: Run the day').click();

  // Round 1: the device in room 1 dies after a tossup, and a spare one takes over.
  await startRound(1);
  const [a, b] = await Promise.all([begin(one), begin(two)]);
  await firstTossup(one, a.teams[0], 20);
  await director.locator('.side b', { hasText: '35' }).waitFor();
  await director.getByText('1 of 3 tossups').waitFor();
  await one.context().close();
  const spare = await join('spare', links[0]);
  await spare.getByText('Another device already scores this room').waitFor();
  await shot(spare, 'spare-waiting');
  await director.getByRole('button', { name: 'Allow', exact: true }).click();
  await button(spare, 'Carry on with this game').waitFor();
  await shot(spare, 'spare-carry-on');
  await button(spare, 'Carry on with this game').click();
  await spare.getByText('Tossup 2 of 3').waitFor();
  await spare.getByText('Check the score with both teams').waitFor();
  assert.equal(await scoreOf(spare, a.teams[0]), '35');
  await shot(spare, 'spare-scoring');
  await button(spare, 'No buzz').click();
  await finish(spare);
  await firstTossup(two, b.teams[1], 0);
  await button(two, 'No buzz').click();
  await finish(two);
  await settled(2);
  assert.match(await director.locator('.games').innerText(), /35/);
  say('a spare device carried on where the first one stopped');

  // Round 2: room 2 opens the page twice, then its device is removed in the middle of the game.
  await startRound(2);
  const [c, d] = await Promise.all([begin(spare), begin(two)]);
  await firstTossup(two, d.teams[0], 10);
  const again = (pages.again = await two.context().newPage());
  await again.goto(`http://localhost:${PORT + 1}/scorer/`);
  await shot(again, 'second-tab');
  const useHere = button(again, 'Use this tab');
  const back = button(again, 'Go back to the game');
  await useHere.or(back).first().waitFor();
  if (await useHere.isVisible()) await useHere.click();
  await back.click();
  await button(again, 'Score here instead').click();
  await again.getByText('Tossup 2 of 3').waitFor();
  assert.equal(await scoreOf(again, d.teams[0]), '25');
  await two
    .getByText(/another tab/)
    .first()
    .waitFor();
  await shot(two, 'first-tab-after');
  await two.close();
  say('a second tab took the game over without losing a point');

  await director.getByRole('link', { name: 'Setup' }).or(button(director, 'Setup')).first().click();
  await button(director, /Rooms/).first().click();
  await button(director, /^Room 2/).click();
  await director.locator('.devices').getByRole('button', { name: 'Remove' }).click();
  await firstTossup(again, d.teams[1], 30);
  await button(again, 'No buzz').click();
  await again.getByLabel('Final score confirmed with both teams').check();
  await button(again, 'Submit result').click();
  await again.getByText('can no longer use this room').waitFor();
  await again
    .getByText(/Saved on this device/)
    .first()
    .waitFor();
  await shot(again, 'removed');
  await again.goto(links[1]);
  await again
    .getByText(/^Connected$|Ask the director/)
    .first()
    .waitFor();
  await shot(again, 'removed-rescanned');
  await director.getByRole('link', { name: 'Run' }).or(button(director, /^Run/)).first().click();
  const allow = director.getByRole('button', { name: 'Allow', exact: true });
  await allow.or(director.locator('.game.final')).first().waitFor();
  if (await allow.isVisible()) await allow.click();
  await firstTossup(spare, c.teams[0], 30);
  await button(spare, 'No buzz').click();
  await finish(spare);
  await settled(2);
  assert.match(await director.locator('.games').innerText(), /45/);
  say('a removed device finished its game, joined again and delivered it');

  // Round 3: the director swaps the two rooms after room 1 has begun.
  await startRound(3);
  const e = await begin(spare);
  await firstTossup(spare, e.teams[0], 0);
  await director.locator('.game').first().click();
  await director.getByRole('combobox').last().selectOption({ index: 1 });
  await shot(director, 'move-game');
  await director.getByRole('button', { name: 'Save', exact: true }).click();
  await spare.getByText('The director moved this game to another room').waitFor();
  await shot(spare, 'moved-while-scoring');
  await button(spare, 'No buzz').click();
  await finish(spare);
  await spare.getByText('The director has this result').waitFor();
  await shot(spare, 'moved-finished');
  await button(spare, /^(Go to round|Done)/).click();
  await spare.getByRole('heading', { name: 'No longer in this room' }).waitFor();
  await shot(spare, 'moved-list');
  await settled(1);
  assert.match(await director.locator('.game').first().innerText(), /Room 1/);
  await shot(director, 'moved-director');
  say('a game moved to another room while it was being scored');
  assert.deepEqual(problems, []);
} catch (error) {
  failed = true;
  console.error(error);
  for (const [name, page] of Object.entries(pages))
    if (!page.isClosed()) await shot(page, `failed-${name}`).catch(() => {});
  console.error(problems);
}
await end(failed);
