/**
 * A day with everything the director's desk keeps track of: staff pasted in and put in rooms, buzzers
 * from two schools, teams checked in, fees, the checklist, a moderator who does not come and a buzzer
 * set that breaks during a round.
 *
 * Build and run as for day.mjs.
 */
import assert from 'node:assert/strict';
import { begin, end, finish, firstTossup, open, player, PORT, problems } from './support.mjs';
import { roomBrowser, roomLinks, say, shot, startHub } from './support.mjs';

const TEAMS = ['Greenwood A', 'Riverton', 'Greenwood B', 'Dixie', 'Lakeside', 'Emerald'];
let director;
const rooms = [];
const button = (name, exact = false) => director.getByRole('button', { name, exact });
const dialog = () => director.getByRole('dialog').last();
const place = (name) =>
  director.getByRole('navigation', { name: 'Tournament' }).getByRole('button', { name }).click();
const page = (name) =>
  director.getByRole('navigation', { name: 'Setup steps' }).getByRole('button', { name }).click();
const closed = () => director.getByRole('dialog').waitFor({ state: 'detached' });
/** The button that says who has a job in a room for most of the day. */
const who = (job, room) => director.getByRole('button', { name: `${job} in ${room}:` });
const reader = async (room) => (await who('Moderator', room).getAttribute('aria-label')).split(': ')[1];

let failed = false;
try {
  await startHub();
  director = await open('Director', { width: 1366, height: 768 });
  await director.goto(`http://127.0.0.1:${PORT}/#token=test`);
  await director.getByPlaceholder('Greenwood Winter Classic').fill('Staffed Classic');
  await button('Create').click();
  await director
    .getByLabel('Teams, one per line')
    .fill(TEAMS.map((t) => [t, player(t, 1), player(t, 2)].join(', ')).join('\n'));
  await button('Add 6 teams').click();
  await button('Next: Format').click();
  await button('Change scoring').click();
  await dialog().getByLabel('Tossups', { exact: true }).fill('2');
  await dialog().getByRole('button', { name: 'Save', exact: true }).click();
  await closed();
  await button('Use the suggested format').click();
  await director.locator('.schedule').waitFor();

  await page(/Staff/);
  await shot(director, 'desk-staff-empty');
  await director
    .getByLabel('Staff, one per line')
    .fill(
      'Ana Ruiz, 555-0101, Greenwood, moderator\nBo Chen, 555-0102, moderator\nCy Park, Dixie, 555-0103\nDee Fox, scorekeeper\nEve Long, 555-0105, scorekeeper\nGus Hart',
    );
  await button('Add 6 people').click();
  await who('Moderator', 'Room 1').waitFor();
  await shot(director, 'desk-staff-none');
  await button('People', true).click();
  await button('Edit Gus Hart').click();
  await dialog().getByLabel('What they can do').selectOption('other');
  await dialog().getByLabel('Their job').fill('Check-in');
  await shot(director, 'desk-person');
  await dialog().getByRole('button', { name: 'Save' }).click();
  await closed();
  await director.getByRole('group', { name: 'Show' }).getByRole('button', { name: 'Rooms' }).click();
  await button('Fill empty rooms').click();
  await button('Fill empty rooms').waitFor({ state: 'detached' });
  const readers = await Promise.all([1, 2, 3].map((n) => reader(`Room ${n}`)));
  assert.deepEqual([...readers].sort(), ['Ana Ruiz', 'Bo Chen', 'Cy Park']);
  await shot(director, 'desk-staff');
  await button('Fix own-school rounds').click();
  await button('Fix own-school rounds').waitFor({ state: 'detached' });
  await shot(director, 'desk-staff-traded');
  await button('People', true).click();
  await shot(director, 'desk-people');
  assert.equal(await director.getByRole('link', { name: '555-0101' }).getAttribute('href'), 'tel:5550101');
  say('staff were pasted in, put in rooms, and kept away from their own schools');

  await page(/Equipment/);
  for (const [n, from] of [
    ['2', ''],
    ['2', 'greenwood'],
  ]) {
    await button('Add equipment', true).click();
    await dialog().getByLabel('How many').fill(n);
    await dialog().getByLabel('From').fill(from);
    await dialog().getByRole('button', { name: 'Add', exact: true }).click();
    await closed();
  }
  await button('Give rooms buzzers').click();
  await button('Give rooms buzzers').waitFor({ state: 'detached' });
  await director
    .getByRole('row', { name: /Buzzers 4/ })
    .getByText('Spare')
    .waitFor();
  await shot(director, 'desk-equipment');
  say('every room has buzzers, and there is a spare set');

  await page(/Check-in/);
  await button('Set fees').click();
  await dialog().getByLabel('Each team').fill('80');
  await dialog().getByLabel('A school’s other teams').fill('60');
  await dialog().getByLabel('Off for each buzzer set').fill('10');
  await dialog().getByLabel('Off for each staff member').fill('$20');
  await shot(director, 'desk-fees');
  await dialog().getByRole('button', { name: 'Save' }).click();
  await closed();
  // Two teams, less two buzzer sets and one moderator.
  await director
    .getByRole('row', { name: /Greenwood A/ })
    .getByText('Owes $100')
    .waitFor();
  await button('Contact for Emerald').click();
  await dialog().getByLabel('Contact').fill('Pat Lee');
  await dialog().getByLabel('Phone').fill('555-0199');
  await dialog().getByLabel('Add, or take off with −').fill('-7.50');
  await dialog().getByLabel('Reason').fill('Long drive');
  await shot(director, 'desk-school');
  await dialog().getByRole('button', { name: 'Save' }).click();
  await closed();
  await director.getByText('Owes $72.50').waitFor();
  await button('Mark Greenwood paid').click();
  await director.getByText('Paid $100').waitFor();
  for (const t of TEAMS.filter((t) => t !== 'Emerald')) await director.getByLabel(t, { exact: true }).click();
  await director.getByText('5 of 6 teams here').first().waitFor();
  await shot(director, 'desk-check-in');
  say('five teams checked in, and each school’s bill counts what it brought');

  await page(/Checklist/);
  await director.getByRole('checkbox', { name: 'Unlock the rooms and turn on the lights' }).click();
  await director.getByLabel('Add to Morning').fill('Fill the coffee urn');
  await director.getByLabel('Add to Morning').press('Enter');
  await director.getByRole('checkbox', { name: 'Fill the coffee urn' }).waitFor();
  await director.getByText('1 of 18 done').first().waitFor();
  await shot(director, 'desk-checklist');

  // Bo is seen, Ana does not come.
  await page(/Staff/);
  await button('People', true).click();
  await director.getByLabel('Bo Chen is here').click();
  await button('Edit Ana Ruiz').click();
  await dialog().getByRole('button', { name: 'Left or not coming' }).click();
  await closed();
  await place(/^Run/);
  const before = director.getByRole('region', { name: 'Round 1 still needs' });
  await before.getByText('Emerald (Pat Lee, 555-0199)').waitFor();
  const gap = /Room \d/.exec(
    await before.getByRole('listitem').filter({ hasText: 'No moderator' }).innerText(),
  )[0];
  await shot(director, 'desk-before');
  await before.getByRole('listitem').filter({ hasText: 'No moderator' }).getByRole('button').click();
  await shot(director, 'desk-gap');
  await who('Moderator', gap).click();
  await shot(director, 'desk-pick');
  await dialog()
    .getByRole('button', { name: /Gus Hart/ })
    .click();
  await closed();
  await director.getByRole('button', { name: `Moderator in ${gap}: Gus Hart` }).waitFor();
  say('a moderator did not come: Run said which room, and somebody else has it');

  const links = await roomLinks();
  for (const [i, link] of links.entries()) {
    const room = await open(`room ${i + 1}`, { width: 1080, height: 810 }, roomBrowser);
    await room.goto(link);
    await room.getByText('Connected', { exact: true }).waitFor();
    rooms.push(room);
  }
  const at = links.length === 3 ? Number(gap.slice(-1)) - 1 : 0;
  await rooms[at].getByText('Moderator: Gus Hart').waitFor();
  await shot(rooms[at], 'desk-room');

  // The buzzers in that room break.
  await rooms[at].getByRole('button', { name: 'Get the director' }).click();
  await rooms[at].getByText('Buzzers or device not working').click();
  await rooms[at].getByRole('dialog').getByRole('button', { name: 'Get the director' }).click();
  await place(/^Run/);
  await director.locator('.needs').getByText('Buzzers or device not working').waitFor();
  await shot(director, 'desk-call');
  await button('Send Buzzers 4', true).click();
  await rooms[at]
    .getByText(/coming|on the way/i)
    .first()
    .waitFor();
  await button('Send Buzzers 4', true).waitFor({ state: 'detached' });
  await director.locator('.needs').getByRole('button', { name: 'Done' }).click();
  await place('Setup');
  await page(/Equipment/);
  await director
    .getByRole('row', { name: /Buzzers 4/ })
    .getByText(gap)
    .waitFor();
  assert.equal(await director.locator('main .needed', { hasText: 'Broken' }).count(), 1);
  await shot(director, 'desk-broken');
  say('a set broke during the day, and the spare went to that room');

  await place(/^Run/);
  await button('Start round 1').click();
  const games = [];
  for (const room of rooms) games.push(await begin(room));
  for (const [i, room] of rooms.entries()) {
    await firstTossup(room, games[i].teams[0], 10);
    await finish(room);
  }
  await director.waitForFunction(() => document.querySelectorAll('.game.final').length === 3);
  await shot(director, 'desk-run');
  await place('Stats');
  await button(/^Rounds?|Games/)
    .first()
    .click()
    .catch(() => {});
  const file = await (
    await fetch(`http://127.0.0.1:${PORT}/api/export/qbj`, { headers: { authorization: 'Bearer test' } })
  ).json();
  const moderators = file.objects.filter((o) => o.type === 'Match' && o.moderator).map((o) => o.moderator);
  assert.equal(moderators.length, 3);
  assert.deepEqual([...moderators].sort(), ['Bo Chen', 'Cy Park', 'Gus Hart']);
  const text = JSON.stringify(file);
  assert.ok(!text.includes('555-01'), 'phone numbers stay here');
  say('the exported file names each moderator, and has nobody’s phone number');

  // On a phone, and on paper.
  await place('Setup');
  await director.setViewportSize({ width: 390, height: 844 });
  for (const [name, file] of [
    [/Staff/, 'staff'],
    [/Equipment/, 'equipment'],
    [/Check-in/, 'check-in'],
    [/Checklist/, 'checklist'],
  ]) {
    await page(name);
    await shot(director, `desk-phone-${file}`);
    const over = await director.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    assert.ok(over <= 0, `${file} is ${over} pixels too wide for a phone`);
  }
  await director.setViewportSize({ width: 816, height: 1056 });
  await director.evaluate(() => (window.print = () => {}));
  await director.emulateMedia({ media: 'print' });
  await shot(director, 'desk-paper-checklist');
  await director.emulateMedia({ media: 'screen' });
  for (const [name, files, press] of [
    [/Staff/, ['staff'], []],
    [/Check-in/, ['bills'], []],
    [/Equipment/, ['equipment', 'labels'], [null, 'Labels']],
  ]) {
    await page(name);
    for (const [i, file] of files.entries()) {
      if (press[i]) await button(press[i]).click();
      await director.emulateMedia({ media: 'print' });
      await shot(director, `desk-paper-${file}`);
      await director.emulateMedia({ media: 'screen' });
    }
  }
  assert.deepEqual(problems, []);
} catch (error) {
  failed = true;
  console.error(error);
  if (director) await shot(director, 'failed-director').catch(() => {});
  for (const [i, room] of rooms.entries()) await shot(room, `failed-room-${i + 1}`).catch(() => {});
  console.error(problems);
}
await end(failed);
