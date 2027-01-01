/**
 * What the director is told and what they tell others, through the real programs: a protest that waits while
 * its game counts, messages that rooms read, and backups that also go to an online folder.
 *
 * Build and run as for day.mjs.
 */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { begin, end, finish, firstTossup, open, PORT, problems } from './support.mjs';
import { roomBrowser, roomLinks, say, shot, startHub, wait } from './support.mjs';

// The hub looks for online folders in the person's own folder. This one has a Dropbox and nothing private.
const home = mkdtempSync(path.join(tmpdir(), 'qbs-home-'));
const dropbox = path.join(home, 'Dropbox');
mkdirSync(dropbox);
process.env.HOME = process.env.USERPROFILE = home;
const TOURNAMENT = 'Winter Classic';
const backups = path.join(dropbox, 'QBSheet backups');
// The tournament's folder there is named for it, followed by a few characters of its identity.
const copies = () => {
  const names = existsSync(backups) ? readdirSync(backups) : [];
  return path.join(backups, names.find((name) => name.startsWith(`${TOURNAMENT} `)) ?? TOURNAMENT);
};

const TEAMS = ['Greenwood A', 'Riverton', 'Lakeside B', 'Dixie'];
const DESKTOP = { width: 1366, height: 768 };
const PHONE = { width: 390, height: 844 };
let director;
let one;
let two;
const button = (page, name, exact = false) => page.getByRole('button', { name, exact });
const dialog = () => director.getByRole('dialog').last();
const closed = () => director.getByRole('dialog').waitFor({ state: 'detached' });
async function tell(text, room) {
  await button(director, 'Send a message').click();
  if (room) await dialog().getByRole('combobox', { name: /^To/ }).selectOption(room);
  await dialog().getByLabel('Message', { exact: true }).fill(text);
  await dialog().getByRole('button', { name: 'Send', exact: true }).click();
  await closed();
}
async function onPhone(name) {
  await director.setViewportSize(PHONE);
  const wide = await director.evaluate(() => document.documentElement.scrollWidth > innerWidth);
  assert.equal(wide, false, `${name} is wider than a phone`);
  await shot(director, `${name}-phone`);
  await director.setViewportSize(DESKTOP);
}
async function until(what, check) {
  for (let i = 0; i < 200; i++) {
    if (check()) return;
    await wait(50);
  }
  throw new Error(`never happened: ${what}`);
}

let failed = false;
try {
  await startHub();
  director = await open('Director', DESKTOP);
  await director.goto(`http://127.0.0.1:${PORT}/#token=test`);
  await director.getByLabel('Tournament name').fill(TOURNAMENT);
  await button(director, 'Create').click();
  await director.getByLabel('Teams, one per line').fill(TEAMS.join('\n'));
  await button(director, 'Add 4 teams').click();
  await button(director, 'Next: Format').click();
  await button(director, 'Change scoring').click();
  await director.getByLabel('Tossups', { exact: true }).fill('3');
  await button(director, 'Save', true).click();
  await button(director, 'Use the suggested format').click();
  await button(director, 'Next: Rooms').click();
  await director.locator('.room-code svg').waitFor();
  const links = await roomLinks();
  one = await open('Room 1', { width: 1080, height: 810 }, roomBrowser);
  await one.goto(links[0]);
  await one.getByText('Connected', { exact: true }).waitFor();
  await button(director, 'Next: Run the day').click();

  // Backups also go to a folder that something else keeps online.
  await button(director, 'Back up to a USB stick or online folder too').click();
  await dialog().getByLabel('Dropbox').check();
  await shot(director, 'told-places');
  await onPhone('told-places');
  await dialog().getByLabel('Another folder').check();
  await dialog().getByLabel('Folder', { exact: true }).fill(path.join(home, 'not here'));
  await dialog().getByRole('button', { name: 'Save', exact: true }).click();
  await director.getByText(/There is no folder there/).waitFor();
  await shot(director, 'told-places-wrong');
  await dialog().getByLabel('Dropbox').check();
  await dialog().getByRole('button', { name: 'Save', exact: true }).click();
  await closed();
  await director.getByText(/and to Dropbox at/).waitFor();
  assert(existsSync(path.join(copies(), 'Latest.qbst')));
  await shot(director, 'told-backup');
  say('backups go to a second place');

  // One room has nobody in it yet, and the director is told before sending.
  await button(director, 'Send a message').click();
  await dialog().getByText('Room 2 has no device, so it will not see this.').waitFor();
  await shot(director, 'told-message');
  await onPhone('told-message');
  await director.keyboard.press('Escape');
  await closed();
  two = await open('Room 2', PHONE, roomBrowser);
  await two.goto(links[1]);
  await two.getByText('Connected', { exact: true }).waitFor();
  await tell('Lunch is now at 12:30 in the cafeteria.');
  await Promise.all([one, two].map((p) => p.getByText('Lunch is now at 12:30').waitFor()));
  await shot(one, 'told-room');
  await shot(two, 'told-room-phone');
  await director.getByText(/Not read yet in Room 1 and Room 2/).waitFor();
  await shot(director, 'told-unread');
  await onPhone('told-unread');
  await button(one, 'OK', true).click();
  await one.getByText('Lunch is now at 12:30').waitFor({ state: 'detached' });
  await director.getByText(/Read in 1 room. Not read yet in Room 2/).waitFor();
  await one.reload();
  await one.getByText('Connected', { exact: true }).waitFor();
  assert.equal(await one.getByText('Lunch is now at 12:30').count(), 0, 'it does not come back');
  await button(two, 'OK', true).click();
  await director.getByText(/Not read yet/).waitFor({ state: 'detached' });
  say('both rooms read a message');

  await button(director, 'Start round 1').click();
  const { teams } = await begin(one);
  const other = await begin(two);
  await tell('Skip tossup 2.', 'Room 1');
  await one.getByText('Skip tossup 2.').waitFor();
  await shot(one, 'told-game');
  assert.equal(await two.getByText('Skip tossup 2.').count(), 0, 'it was for the other room');
  await button(one, 'OK', true).click();
  await one.getByText('Skip tossup 2.').waitFor({ state: 'detached' });
  await tell('Speak up, please.', 'Room 2');
  await two.getByText('Speak up, please.').waitFor();
  await shot(two, 'told-game-phone');
  await button(director, 'See messages').click();
  await shot(director, 'told-sent');
  await onPhone('told-sent');
  await dialog().locator('li', { hasText: 'Speak up' }).getByRole('button', { name: 'Take back' }).click();
  await two.getByText('Speak up, please.').waitFor({ state: 'detached' });
  await director.keyboard.press('Escape');
  await closed();
  say('a message reached one room in the middle of a game, and another was taken back');

  // A protest that could change who won.
  await firstTossup(one, teams[0], 20);
  await button(one, 'Flag').first().click();
  await button(one, 'Protest a ruling').click();
  await one.getByLabel('Protesting team').selectOption({ label: teams[1] });
  await one.getByLabel('Details').fill('The moderator should have accepted Turkey.');
  await button(one, 'Record protest and keep playing').click();
  await one.keyboard.press('Escape');
  await button(one, 'No buzz').click();
  await finish(one);
  await director.getByText('The moderator should have accepted Turkey.').waitFor();
  await shot(director, 'told-protest');
  await onPhone('told-protest');
  await button(director, 'Count it for now').click();
  await director.getByRole('heading', { name: 'Open protests' }).waitFor();
  await director.locator('.game', { hasText: 'Protest open' }).waitFor();
  await shot(director, 'told-open');
  await onPhone('told-open');
  await firstTossup(two, other.teams[1], 0);
  await button(two, 'No buzz').click();
  await finish(two);
  await until('round 1 reached the second place', () =>
    existsSync(path.join(copies(), 'After round 1.qbst')),
  );
  say('a protested game counts, and its round was backed up twice');

  // The folder goes away, as when a USB stick is pulled out, and comes back.
  renameSync(dropbox, `${dropbox} gone`);
  await button(director, 'Start round 2').click();
  await director.getByRole('heading', { name: 'Round 2' }).waitFor();
  // From the next round, the protest is still in reach.
  await button(director, 'Change score').click();
  await director.getByRole('dialog', { name: 'Round 1, Room 1' }).waitFor();
  assert(await dialog().getByLabel('This settles the protest').isChecked());
  await dialog().getByRole('textbox', { name: teams[0], exact: true }).fill('20');
  await dialog().getByRole('textbox', { name: teams[1], exact: true }).fill('45');
  await shot(director, 'told-settle');
  await dialog().getByRole('button', { name: 'Save', exact: true }).click();
  // The players’ points no longer add up to it, which is the director’s business.
  await button(director, 'Change it').click();
  await closed();
  await director.getByRole('heading', { name: 'Open protests' }).waitFor({ state: 'detached' });
  await director.locator('.side.won', { hasText: '45' }).waitFor();
  say('the protest was settled from the next round');
  await Promise.all(
    [one, two].map(async (page) => {
      const now = await begin(page);
      await firstTossup(page, now.teams[0], 10);
      await button(page, 'No buzz').click();
      await finish(page);
    }),
  );
  // The backup on this computer is fine, so this is all there is to say.
  await director
    .getByText('Dropbox is not connected, so new backups are only on this computer.')
    .first()
    .waitFor();
  await shot(director, 'told-gone');
  await onPhone('told-gone');
  assert.equal(existsSync(dropbox), false, 'nothing was made in its place');
  say('the director heard that the second place is gone');
  assert.deepEqual(problems, []);
} catch (e) {
  failed = true;
  console.error(e);
  await shot(director, 'failed-director');
  for (const [name, page] of Object.entries({ one, two })) if (page) await shot(page, `failed-${name}`);
  console.error(problems);
}
await end(failed);
