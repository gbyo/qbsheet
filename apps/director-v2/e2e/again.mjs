/**
 * The director turns a score down, and the room is asked for another one, through the real programs.
 *
 * Build and run as for day.mjs.
 */
import { begin, end, finish, firstTossup, moveOn, open, PORT, problems } from './support.mjs';
import { roomBrowser, roomLinks, say, shot, startHub } from './support.mjs';
import assert from 'node:assert/strict';

const pages = {};
const button = (page, name) => page.getByRole('button', { name });

let failed = false;
try {
  await startHub();
  const director = (pages.director = await open('Director', { width: 1366, height: 768 }));
  await director.goto(`http://127.0.0.1:${PORT}/#token=test`);
  await director.getByLabel('Tournament name').fill('Second Look');
  await button(director, 'Create').click();
  await director.getByLabel('Teams, one per line').fill('Greenwood A\nRiverton');
  await button(director, 'Add 2 teams').click();
  await button(director, 'Next: Format').click();
  await button(director, 'Change scoring').click();
  await director.getByLabel('Tossups', { exact: true }).fill('2');
  await director.getByRole('button', { name: 'Save', exact: true }).click();
  await button(director, 'Use the suggested format').click();
  await button(director, 'Next: Rooms').click();
  await director.locator('.room-code svg').waitFor();
  const [link] = await roomLinks();
  const room = (pages.room = await open('room', { width: 390, height: 844 }, roomBrowser));
  await room.goto(link);
  await room.getByText('Connected', { exact: true }).waitFor({ timeout: 40_000 });
  await button(director, 'Next: Run the day').click();
  await button(director, 'Start round 1').click();
  const { teams } = await begin(room);
  await firstTossup(room, teams[0], 10);
  await finish(room);
  await room.getByText('The director has this result').waitFor();
  await shot(room, 'again-finished');

  // The row changes as the result arrives, and a press during that can miss it.
  await director.locator('.game.final').first().click();
  await button(director, 'Erase this score').click();
  await room.getByRole('heading', { name: 'Needs a new score' }).waitFor();
  assert.equal(await room.getByText('The director has this result').count(), 0);
  await shot(room, 'again-asked');
  await button(room, /^Round 1/).click();
  await shot(room, 'again-open');
  await button(room, 'Fix a mistake').click();
  await room.getByLabel('Final score confirmed with both teams').check();
  await button(room, 'Submit result').click();
  await room.locator('.director-room').waitFor();
  await room.getByText('The director has this result').waitFor();
  await moveOn(room).catch(() => undefined);
  assert.equal(await room.getByRole('heading', { name: 'Needs a new score' }).count(), 0);
  await shot(room, 'again-sent');
  say('a score was turned down, fixed and sent again');
  assert.deepEqual(problems, []);
} catch (e) {
  failed = true;
  console.error(e);
  for (const [name, page] of Object.entries(pages)) await shot(page, `failed-again-${name}`).catch(() => {});
}
await end(failed);
