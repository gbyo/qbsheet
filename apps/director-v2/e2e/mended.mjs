/**
 * Three things a day has to be mended from, through the real programs: neither team turns up, a room is
 * lost, and a score is corrected after its brackets were used.
 *
 * Build and run as for day.mjs.
 */
import assert from 'node:assert/strict';
import { begin, end, look, open, PORT, problems, roomBrowser } from './support.mjs';
import { roomLinks, say, send, shot, startHub } from './support.mjs';

const TEAMS = ['Ash', 'Birch', 'Cedar', 'Dogwood', 'Elm', 'Fir', 'Ginkgo', 'Hazel'];
let director;
const pages = {};
const button = (name) => director.getByRole('button', { name });
const step = (name) =>
  director.getByRole('navigation', { name: 'Tournament' }).getByRole('button', { name }).click();
const score = (game, points, force = false) =>
  send({ do: 'enter-result', game, points, outcome: 'played', sheet: null, settles: false, force });
/** Whoever comes first in the list wins. */
const play = async (round, but = null) => {
  const { round: now } = await look('run', round);
  for (const g of now.games)
    if (g.id !== but && g.state !== 'final')
      await score(g.id, TEAMS.indexOf(g.names[0]) < TEAMS.indexOf(g.names[1]) ? [300, 100] : [100, 300]);
};
const openRoom = async (name) => {
  await step(/Setup/);
  await button(/Rooms/).first().click();
  await director.getByRole('list', { name: 'Rooms' }).getByRole('button', { name }).click();
  await director.getByRole('heading', { name, exact: true }).waitFor();
};

let failed = false;
try {
  await startHub();
  director = pages.director = await open('Director', { width: 1366, height: 768 });
  await director.goto(`http://127.0.0.1:${PORT}/#token=test`);
  await director.getByLabel('Tournament name').fill('Mended Day');
  await button('Create').click();
  await director.getByLabel('Teams, one per line').waitFor();
  await send({ do: 'add-teams', text: TEAMS.join('\n'), division: null, force: false });
  await send({ do: 'set-room-count', count: 4 });
  await send({
    do: 'choose-plan',
    division: null,
    shape: { kind: 'pools', pools: 2, per_tier: 2 },
    force: false,
  });

  // Neither team stays. Scorer has a button for it, and nobody wins.
  const [link] = await roomLinks();
  const room = (pages.room = await open('room', { width: 1080, height: 810 }, roomBrowser));
  await room.goto(link);
  await room.getByText('Connected', { exact: true }).waitFor({ timeout: 40_000 });
  await send({ do: 'start-round', round: 1 });
  const { teams } = await begin(room);
  await room
    .getByRole('button', { name: /^(Game|Game menu|Menu)$/ })
    .first()
    .click();
  await room.getByRole('menuitem', { name: /forfeit/i }).click();
  await room.getByRole('button', { name: 'Double forfeit' }).click();
  await room.getByRole('button', { name: 'Record forfeit' }).click();
  await room.getByLabel('Final score confirmed with both teams').check();
  await room.getByRole('button', { name: 'Submit result' }).click();
  await step(/Run/);
  const line = director.locator('.game', { hasText: teams[0] });
  await line.getByText('Forfeit').waitFor();
  assert.deepEqual(await line.locator('.side b').allTextContents(), ['F', 'F']);
  assert.equal(await director.locator('.game .side.won').count(), 0);
  await shot(director, 'mended-forfeit');
  await line.click();
  assert.equal(await director.getByRole('combobox', { name: /^Forfeit/ }).inputValue(), 'both-forfeit');
  await director.keyboard.press('Escape');
  const [{ view: stats }] = await look('reports');
  for (const name of teams) {
    const { line: l } = stats.teams.find((t) => t.line.name === name);
    assert.deepEqual([l.wins, l.losses, l.ties], [0, 1, 0]);
  }
  say('a double forfeit from a room is a loss for both teams');

  // The real result, so that the rest of the day is an ordinary one.
  const first = (await look('run', 1)).round.games.find((g) => g.names[0] === teams[0]);
  await send({ do: 'clear-result', game: first.id, force: false });
  await play(1);

  // A room is lost at lunch.
  await openRoom('Room 2');
  await button('Close this room').click();
  await director.getByText(/Every other room has a game in rounds 2, 3/).waitFor();
  await send({ do: 'set-room-count', count: 5 });
  await button('Close this room').click();
  await director.getByText(/^Room 2’s games in rounds 2, 3.* go to Room 5\.$/).waitFor();
  await shot(director, 'mended-closing');
  await button('Change it').click();
  await director.getByText('This room is closed. It gets no more games.').waitFor();
  await shot(director, 'mended-closed');
  for (const round of [2, 3]) {
    const names = (await look('run', round)).round.games.map((g) => g.room_name);
    assert.ok(names.includes('Room 5') && !names.includes('Room 2'), names.join());
  }
  say('the games of a closed room went to one other room');

  for (const round of [2, 3]) {
    await send({ do: 'start-round', round });
    await play(round);
  }
  await step(/Run/);
  await button('Use these brackets').click();
  await button(/^Start round 4/).waitFor();

  // Second and third in a pool turn out to be the wrong way round.
  const before = (await look('run', 4)).round.games.map((g) => g.names.join(' v '));
  const wrong = await (async () => {
    const [{ view: stats }] = await look('reports');
    const [, second, third] = stats.stages
      .find((s) => s.name === 'Prelims')
      .groups[0].rows.map((r) => r.line.name);
    for (const round of [1, 2, 3])
      for (const g of (await look('run', round)).round.games)
        if (g.names.includes(second) && g.names.includes(third)) return { ...g, round, second, third };
  })();
  await director
    .getByRole('button', { name: new RegExp(`Round ${wrong.round}`) })
    .first()
    .click();
  await director.locator('.game', { hasText: wrong.third }).click();
  const box = director.getByRole('dialog');
  await box.getByRole('textbox', { name: wrong.third }).fill('400');
  await box.getByRole('textbox', { name: wrong.second }).fill('10');
  await box.getByRole('button', { name: 'Save' }).click();
  await director.getByText(/Director asks about the brackets again/).waitFor();
  await button('Change it').click();
  await director.getByRole('heading', { name: 'The standings changed' }).waitFor();
  await director
    .getByText(/, was in /)
    .first()
    .waitFor();
  assert.equal(await director.getByText(/, was in /).count(), 2);
  assert.equal(await button(/^Start round/).count(), 0);
  await shot(director, 'mended-brackets');
  await director.setViewportSize({ width: 390, height: 800 });
  await shot(director, 'mended-brackets-narrow');
  await director.setViewportSize({ width: 1366, height: 768 });
  await button('Use these brackets').click();
  await director.getByRole('heading', { name: 'The standings changed' }).waitFor({ state: 'hidden' });
  const after = (await look('run', 4)).round.games.map((g) => g.names.join(' v '));
  assert.notDeepEqual(after, before);
  say('the brackets followed the corrected score');

  // Put it back, and keep the brackets this time.
  await score(wrong.id, wrong.points, true);
  await button('Keep the old brackets').click();
  await director.getByRole('heading', { name: 'The standings changed' }).waitFor({ state: 'hidden' });
  assert.deepEqual(
    (await look('run', 4)).round.games.map((g) => g.names.join(' v ')),
    after,
  );
  await button(/^Start round 4/).click();
  await director.locator('.page-head h1', { hasText: 'Round 4' }).waitFor();
  say('the director can keep the old ones, and the day goes on');
  assert.deepEqual(problems, []);
} catch (e) {
  failed = true;
  console.error(e);
  for (const [name, page] of Object.entries(pages)) await shot(page, `failed-${name}`).catch(() => {});
}
await end(failed);
