/**
 * Varsity and JV in one building: 8 and 6 teams that never play each other, with playoffs, packets and
 * champions of their own.
 *
 * Build and run as for day.mjs.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { begin, end, finish, firstTossup, open, PORT, problems } from './support.mjs';
import { roomBrowser, roomLinks, say, shot, startHub } from './support.mjs';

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

const headers = { authorization: 'Bearer test', 'content-type': 'application/json' };
let sent = 0;
/** What a screen would do, without the clicks, for the parts of the day that are the same as any other. */
async function send(command) {
  const body = JSON.stringify({ id: `${++sent}`.padStart(32, '0'), command, seen: null });
  const answer = await fetch(`http://127.0.0.1:${PORT}/api/commands`, { method: 'POST', headers, body });
  assert.ok(answer.ok, `${command.do}: ${await answer.text()}`);
}
async function look(screen, round = null) {
  const watch = new WebSocket(`ws://127.0.0.1:${PORT}/api/watch?token=test`);
  const view = await new Promise((ok) => {
    watch.onopen = () => watch.send(JSON.stringify({ screen, round }));
    watch.onmessage = (e) => ok(JSON.parse(e.data).view);
  });
  watch.close();
  return view;
}
/** In the playoffs these win against teams above them, which leaves two JV teams level for the title. */
const UPSETS = ['Dixon JV, Baker JV', 'Baker JV, Adams JV'];
const ORDER = [...VARSITY, ...JV, 'Zimmer JV'];
/** Every game of the round that nobody has scored. The team listed first is the better one. */
async function playRest(round) {
  const { games } = (await look('run', round)).round;
  for (const g of games.filter((g) => g.state !== 'final')) {
    const [a, b] = g.names;
    const upset = round > 3 && UPSETS.includes(`${a}, ${b}`);
    const other = round > 3 && UPSETS.includes(`${b}, ${a}`);
    const first = upset || (!other && ORDER.indexOf(a) < ORDER.indexOf(b));
    const points = first ? [300, 200] : [200, 300];
    const rest = { outcome: 'played', sheet: null, settles: false, force: true };
    await send({ do: 'enter-result', game: g.id, points, ...rest });
  }
}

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
  await button('Change scoring').click();
  await director.getByLabel('Tossups', { exact: true }).fill('2');
  await sheet().getByRole('button', { name: 'Save', exact: true }).click();
  await sheet().waitFor({ state: 'hidden' });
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

  // Room 5 has JV in round 1 and Varsity in round 2.
  const cell = (round, room) =>
    director.getByRole('row', { name: new RegExp(`^${round} `) }).locator(`[data-room="${room}"]`);
  await cell(2, 'Room 5').getByRole('button').click();
  await sheet().getByLabel(/^Room/).selectOption({ label: 'Room 1' });
  await sheet().getByRole('button', { name: 'Save' }).click();
  await sheet().waitFor({ state: 'hidden' });
  await cell(2, 'Room 5').getByText('Varsity').waitFor();
  await cell(2, 'Room 1').getByText('JV', { exact: true }).waitFor();
  await director.emulateMedia({ media: 'print' });
  await shot(director, 'paper-schedule');
  await director.emulateMedia({ media: 'screen' });
  await button('Next: Rooms').click();
  await director.locator('.room-code svg').waitFor();
  const links = await roomLinks();
  await director.emulateMedia({ media: 'print' });
  await shot(director, 'paper-desk-cards');
  await director.emulateMedia({ media: 'screen' });
  await send({ do: 'set-tie-order', order: ['play-off', 'points-per-game'] });
  await button('Next: Run the day').click();
  await button('Start round 1').click();
  await director.getByRole('region', { name: 'JV' }).getByText('Novice 1').waitFor();
  await shot(director, 'run-round-1');

  const room = (pages.room = await open('room', { width: 1080, height: 810 }, roomBrowser));
  await room.goto(links[4]);
  await room.getByText('Connected', { exact: true }).waitFor({ timeout: 40_000 });
  await room.getByRole('heading', { name: 'Round 1, JV' }).waitFor();
  await room.getByText('Packet: Novice 1').waitFor();
  await shot(room, 'scorer-jv');
  const { teams } = await begin(room);
  await shot(room, 'scorer-game');
  await firstTossup(room, teams[0], 20);
  await finish(room);
  await director.locator('.game', { hasText: 'Final' }).first().waitFor();
  await playRest(1);
  await button('Start round 2').click();
  await room.getByRole('button', { name: /^Go to round 2/ }).click();
  await room.getByRole('heading', { name: 'Round 2, Varsity' }).waitFor();
  await room.getByText('Packet: Packet 2').waitFor();
  await shot(room, 'scorer-varsity');
  say('one room scored JV, and was then given a Varsity game and its packet');

  // A JV team turns up late and takes a bye in a JV pool.
  await director.getByRole('button', { name: 'Setup', exact: true }).click();
  await step(/^Teams/).click();
  await button('Add a late team').click();
  await sheet().getByRole('textbox', { name: 'Team' }).fill('Zimmer JV');
  // JV has byes and Varsity has none, so JV comes first.
  assert.ok(
    await sheet()
      .getByLabel(/^Join Pool . in JV/)
      .first()
      .isChecked(),
  );
  await sheet()
    .getByText(/^Plays in rounds? /)
    .waitFor();
  await shot(director, 'late-team');
  await sheet().getByRole('button', { name: 'Add team' }).click();
  await sheet().waitFor({ state: 'hidden' });
  await director.getByRole('heading', { name: 'JV 7 teams' }).waitFor();
  await director.getByRole('button', { name: 'Run', exact: true }).click();
  await playRest(2);
  await button('Start round 3').click();
  await playRest(3);
  say('a late team joined JV');

  // Both reach their brackets at once, and round 4 waits for both.
  const varsityBrackets = director.getByRole('region', { name: 'Check the Varsity brackets' });
  const jvBrackets = director.getByRole('region', { name: 'Check the JV brackets' });
  await varsityBrackets.waitFor();
  await jvBrackets.waitFor();
  assert.equal(await button(/^Start round/).count(), 0);
  await shot(director, 'both-brackets');
  await jvBrackets.getByRole('button', { name: 'Use these brackets' }).click();
  await jvBrackets.waitFor({ state: 'hidden' });
  assert.equal(await button(/^Start round/).count(), 0, 'Varsity still has none');
  await varsityBrackets.getByRole('button', { name: 'Use these brackets' }).click();
  await button('Start round 4').click();
  await playRest(4);
  await button('Start round 5').click();
  await playRest(5);
  say('each had its own brackets, and one did not hide the other’s');

  // JV is over, with two teams level. Varsity does not wait for that.
  const tie = director.getByRole('region', { name: /^Break a tie in .* for JV$/ });
  await tie.waitFor();
  await button('Start round 6').waitFor();
  assert.equal(await tie.getByRole('listitem').count(), 2);
  await shot(director, 'jv-tie');
  await button('Start round 6').click();
  await tie.getByRole('button', { name: 'Use this order' }).click();
  await tie.waitFor({ state: 'hidden' });
  assert.equal(
    await director.getByRole('region', { name: 'JV', exact: true }).count(),
    0,
    'JV has no round 6',
  );
  await playRest(6);
  await button('Use these brackets').click();
  await button('Start round 7').click();
  await shot(director, 'run-final');
  await playRest(7);
  await director.getByRole('heading', { name: 'All games are finished' }).waitFor();
  await shot(director, 'run-over');
  say('JV’s title was settled while Varsity played on');

  for (const [name, size] of [
    ['phone', { width: 390, height: 844 }],
    ['dark', { width: 1366, height: 768 }],
  ]) {
    await director.setViewportSize(size);
    if (name === 'dark') await director.emulateMedia({ colorScheme: 'dark' });
    await director
      .getByRole('button', { name: /^(Round )?4/ })
      .first()
      .click();
    await shot(director, `run-${name}`);
  }
  await director.emulateMedia({ colorScheme: 'light' });

  // Each division has reports of its own, and files that open again with the same standings.
  await button('See final standings').click();
  await division('Varsity').waitFor();
  const places = async () => {
    const [one] = await look('reports');
    return one.view.teams.map((t) => [t.rank, t.line.name, t.line.wins, t.line.losses, t.line.points_for]);
  };
  // Files do not say how ties are compared, so compare them the usual way. The title stays as it was settled.
  await send({ do: 'set-tie-order', order: ['head-to-head', 'points-per-game'] });
  const reports = await look('reports');
  assert.equal(reports[1].view.teams[0].line.name, 'Adams JV');
  assert.deepEqual(
    reports.map((r) => [r.division.name, r.view.teams.length, r.view.games.length]),
    [
      ['Varsity', 8, 25],
      ['JV', 7, 12],
    ],
  );
  await shot(director, 'stats-varsity');
  await division('JV').click();
  await shot(director, 'stats-jv');
  await director.getByRole('navigation', { name: 'Reports' }).getByRole('button', { name: 'Awards' }).click();
  await shot(director, 'stats-awards');
  const files = [];
  for (const [n, name] of ['Varsity', 'JV'].entries()) {
    await button('Export').click();
    await sheet()
      .getByLabel(/^Division/)
      .selectOption({ label: name });
    if (n) await shot(director, 'export-sheet');
    for (const kind of ['QBJ file', 'YellowFruit file', 'SQBS file', 'Web pages']) {
      const [saved] = await Promise.all([
        director.waitForEvent('download'),
        sheet()
          .getByRole('listitem')
          .filter({ has: director.getByRole('heading', { name: kind }) })
          .getByRole('button', { name: 'Save' })
          .click(),
      ]);
      files.push([n, saved.suggestedFilename(), readFileSync(await saved.path())]);
    }
    await sheet().getByRole('button', { name: 'Close' }).click();
  }
  assert.deepEqual(
    files.filter(([n]) => n).map(([, name]) => name),
    ['qbj', 'yft', 'sqbs'].map((x) => `Two Divisions, JV.${x}`).concat('Two Divisions reports.zip'),
  );
  await director.setViewportSize({ width: 390, height: 844 });
  await shot(director, 'stats-phone');
  await director.setViewportSize({ width: 1366, height: 768 });
  for (const [n, name, buffer] of files.filter(([, name]) => /qbj|yft/.test(name))) {
    await button('Tournaments').click();
    await director
      .locator('.home input[type=file]')
      .setInputFiles({ name, mimeType: 'application/json', buffer });
    await director.getByRole('button', { name: 'Stats', exact: true }).waitFor();
    const { teams } = reports[n].view;
    const was = teams.map((t) => [t.rank, t.line.name, t.line.wins, t.line.losses, t.line.points_for]);
    assert.deepEqual(await places(), was, name);
  }
  say('each division’s files opened again with the same standings');
} catch (e) {
  failed = true;
  console.error(e);
  for (const [name, page] of Object.entries(pages)) await shot(page, `FAILED-${name}`).catch(() => {});
}
assert.deepEqual(problems, []);
await end(failed);
