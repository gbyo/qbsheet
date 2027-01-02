/**
 * A room that cannot connect at all. A device that has never joined opens a room link while Director is shut
 * and there is no mailbox, scores a game, and the result comes back as a form's response. Then the games
 * change, and links that are old, for another room or cut short are opened.
 *
 *   node apps/director-v2/e2e/links.mjs [folder for screenshots]
 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { begin, end, finish, firstTossup, killHub, open, PORT, problems } from './support.mjs';
import { roomBrowser, roomLinks, say, shot, startHub } from './support.mjs';

const TEAMS = ['Greenwood A', 'Bartholomew Consolidated Academy B', 'Lakeside', 'Dixie'];
const FORM = 'https://docs.google.com/forms/d/e/1a2b/viewform';
const button = (page, name) => page.getByRole('button', { name });
let failed = false;
let director;
let room;

/** Scorer's page from somewhere that is not Director, as qbsheet.com is. */
const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../dist');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
const site = createServer((request, response) => {
  const file = new URL(request.url, 'http://x').pathname.replace(/\/$/, '/index.html');
  readFile(path.join(dist, path.normalize(file))).then(
    (body) => {
      response.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
      response.end(body);
    },
    () => response.writeHead(404).end(),
  );
}).listen(PORT + 7, '127.0.0.1');
const SITE = `http://localhost:${PORT + 7}/`;

const copied = () => director.evaluate(() => navigator.clipboard.readText());
const api = (route) =>
  fetch(`http://127.0.0.1:${PORT}/api${route}`, { headers: { authorization: 'Bearer test' } }).then((r) =>
    r.json(),
  );
/** What a program that reads QBJ sees of one game, without the names each side gives things. */
const facts = (match) => ({
  teams: match.match_teams.map((t) => ({
    points: t.points,
    bonus: t.bonus_points,
    players: t.match_players
      .map((p) => [
        p.tossups_heard,
        p.answer_counts.map((a) => [a.number, a.answer?.value ?? a.answer]).sort(),
      ])
      .sort(),
  })),
  questions: match.match_questions?.map((q) => [q.question_number, q.buzzes?.length, q.bonus?.parts?.length]),
});

try {
  const extra = ['--scorer-url', SITE];
  await startHub(undefined, extra);
  director = await open('Director', { width: 1366, height: 900 });
  await director.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await director.goto(`http://127.0.0.1:${PORT}/#token=test`);
  await director.getByLabel('Tournament name').fill('Hotel Classic');
  await button(director, 'Create').click();
  await director.getByLabel('Teams, one per line').fill(TEAMS.join('\n'));
  await button(director, 'Add 4 teams').click();
  await button(director, 'Next: Format').click();
  await button(director, 'Change scoring').click();
  await director.getByLabel('Tossups', { exact: true }).fill('10');
  await director.getByRole('button', { name: 'Save', exact: true }).click();
  await button(director, 'Use the suggested format').click();
  await button(director, 'Next: Rooms').click();
  await button(director, 'Set up the form').click();
  await director.getByRole('checkbox', { name: /^Google Form/ }).check();
  // Google could not be reached to look at the form, so results are pasted into it.
  await director.route('**/api/form', (r) => r.fulfill({ json: { to: FORM } }));
  await director.getByLabel('Link to the form').fill(FORM);
  await director.getByRole('button', { name: 'Save', exact: true }).click();
  await director.getByText('If a room can’t connect', { exact: true }).click();
  await shot(director, 'links-rooms');
  await button(director, 'Copy link').click();
  await director.getByText('You copied version 1, which is up to date.').waitFor();
  const link = await copied();
  await shot(director, 'links-copied');
  await button(director, 'Copy every room’s link').click();
  await director.waitForFunction(async () => (await navigator.clipboard.readText()).includes('Room 2: http'));
  const other = /Room 2: (\S+)/.exec(await copied())[1];
  assert(link.startsWith(`${SITE}#r=`) && link.length < 2000, `${link.length}`);
  const card = (await roomLinks())[0];
  await killHub();

  room = await open('Room 1', { width: 820, height: 1100 }, roomBrowser);
  await room.addInitScript(() => {
    Clipboard.prototype.writeText = async (text) => void (window.copied = text);
  });
  await room.context().route('https://docs.google.com/**', (r) => r.fulfill({ body: 'The form' }));
  const asked = [];
  room.on('request', (r) => asked.push(r.url()));
  await room.goto(link);
  await room.getByText('Opened from a link').waitFor();
  assert.equal(new URL(room.url()).hash, '', 'the link does not stay in the address');
  await room.getByText('Link version 1').waitFor();
  await shot(room, 'links-opened');
  const game = await begin(room);
  for (let i = 0; i < 9; i++) await firstTossup(room, game.teams[i % 3 ? 0 : 1], (i % 4) * 10);
  await finish(room);
  await room.getByText('The director does not have it yet').waitFor();
  await shot(room, 'links-after');
  const [form] = await Promise.all([room.waitForEvent('popup'), button(room, 'Copy and open form').click()]);
  await form.close();
  const result = await room.evaluate(() => window.copied);
  await shot(room, 'links-pasted');
  await button(room, /^Go to round/).click();
  await button(room, /^Round 1/).click();
  await button(room, 'Send result').click();
  await button(room, 'Send it another way').click();
  await room.getByRole('button', { name: 'Another way', exact: true }).click();
  const [download] = await Promise.all([room.waitForEvent('download'), button(room, /^Download/).click()]);
  const saved = JSON.parse(await readFile(await download.path(), 'utf8'));
  await button(room, 'Close dialog').click();
  const elsewhere = asked.filter((u) => !u.startsWith(SITE) && !/^(blob|data):/.test(u));
  assert.deepEqual(elsewhere, [], 'nothing was asked of Director or a mailbox');
  say(`a link of ${link.length} letters, and a whole game scored with Director shut`);

  await startHub('Hotel Classic', extra);
  await director.reload();
  await button(director, 'Run').first().click();
  await button(director, 'Import results').first().click();
  const csv = `Timestamp,Room,Round,Result\r\n10:05,1,1,"${result.replaceAll('"', '""')}"`;
  await director
    .getByLabel('Result files')
    .setInputFiles([{ name: 'Responses.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) }]);
  await director.getByText('Director cannot tell which device made it').first().waitFor();
  await shot(director, 'links-import');
  await director.getByRole('button', { name: 'Close' }).click();
  assert.equal(await director.locator('.game.final').count(), 0, 'it waits');
  await director.locator('.needs').waitFor();
  await shot(director, 'links-needs-you');
  await director.locator('.needs').getByRole('button', { name: /^Use / }).click();
  await director.locator('.game.final').first().waitFor();
  const find = (file) => {
    const all = [];
    const visit = (x) => {
      if (x && typeof x === 'object') {
        if (Array.isArray(x.match_teams) && x.match_teams[0]?.match_players) all.push(x);
        Object.values(x).forEach(visit);
      }
    };
    visit(file);
    return all;
  };
  const [[sent], [counted]] = [find(saved), find(await api('/export/qbj'))];
  assert.deepEqual(facts(counted), facts(sent));
  assert(facts(sent).questions?.length >= 9, 'the history came too');
  say('the score, the player statistics and the history are the same on both sides');

  // The games change. The director is told which room needs a new link.
  await button(director, 'Setup').click();
  await director
    .getByRole('button', { name: /^Teams/ })
    .first()
    .click();
  await director.getByText('Lakeside', { exact: true }).first().click();
  await director.getByLabel('Team', { exact: true }).fill('Lakeside Prep');
  await director.keyboard.press('Tab');
  await button(director, 'Run').first().click();
  await director.getByText('Room 1 and Room 2 need new links').first().waitFor();
  await shot(director, 'links-old-run');
  await button(director, 'Setup').click();
  await director.getByRole('button', { name: /Rooms/ }).first().click();
  await director.getByText('Needs a new link').waitFor();
  await shot(director, 'links-old-rooms');
  const row = director.locator('.needs li', { hasText: 'Room 1' });
  await row.getByRole('button', { name: 'Copy link' }).click();
  await row.waitFor({ state: 'detached' });
  const newer = await copied();
  await killHub();

  await room.goto(newer);
  await room.getByText('Link version 2').waitFor();
  await room.goto(link);
  await room.getByText('That link is version 1. This device already has version 2').waitFor();
  await shot(room, 'links-older');
  await room.goto(link.slice(0, link.length - 200));
  await room.getByText('Part of that room link is missing').waitFor();
  await room.getByText('Link version 2').waitFor();
  await room.goto(other);
  const dialog = room.getByRole('dialog', { name: 'Change to Room 2?' });
  await dialog.waitFor();
  await room.setViewportSize({ width: 390, height: 844 });
  await shot(room, 'links-another-room');
  await dialog.getByRole('button', { name: 'Stay in Room 1' }).click();
  await room.getByRole('heading', { name: 'Room 1' }).waitFor();
  await shot(room, 'links-phone');
  const fresh = await open('Someone else', { width: 390, height: 844 }, roomBrowser);
  await fresh.goto(link.slice(0, 300));
  await fresh.getByText('Part of that room link is missing').waitFor();
  // A test runner has no camera, so this offers the code box instead.
  await fresh.getByRole('button', { name: /^(Scan|Enter) code$/ }).waitFor();
  await shot(fresh, 'links-cut');
  say('a newer link replaced the games; an old one, a cut one and one for another room did not');

  // The room can connect after all. Its device joins with the code on the door, and is asked nothing.
  await startHub('Hotel Classic', extra);
  await room.goto(card);
  await room.getByText('Connected', { exact: true }).waitFor();
  await room.getByText('The director has this result').first().waitFor({ state: 'attached' });
  await director.reload();
  await button(director, 'Run').first().click();
  await director.locator('.game.final').first().waitFor();
  assert.equal(await director.locator('.needs').count(), 1, 'only Room 2 still needs something');
  assert.match(await director.locator('.needs').innerText(), /Room 2 needs a new link/);
  say('the device joined with the room’s code, and its result was not counted twice');
  assert.deepEqual(problems, []);
} catch (error) {
  failed = true;
  console.error(error, problems);
  if (director) await shot(director, 'failed').catch(() => {});
  if (room) await shot(room, 'failed-room').catch(() => {});
}
site.close();
await end(failed);
