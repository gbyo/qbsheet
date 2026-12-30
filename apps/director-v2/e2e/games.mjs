/**
 * Games Director did not make: a finished tournament opened from a YellowFruit file, and a schedule the
 * director changes by hand, with a tiebreaker and two final places traded.
 *
 * Build and run as for day.mjs.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { end, open, PORT, problems, say, shot, startHub } from './support.mjs';

const pages = {};
let director;
const button = (name) => director.getByRole('button', { name });
const dialog = () => director.getByRole('dialog').last();
const field = (label) => dialog().getByLabel(new RegExp(`^${label}`));
const choose = (label, name) => field(label).selectOption({ label: name });

const headers = { authorization: 'Bearer test', 'content-type': 'application/json' };
const api = async (path, body) => {
  const init = body === null ? { headers } : { method: 'POST', headers, body: JSON.stringify(body ?? {}) };
  const answer = await fetch(`http://127.0.0.1:${PORT}/api/${path}`, init);
  assert.ok(answer.ok, `${path}: ${answer.status}`);
  return answer;
};
const command = (c) => api('commands', { id: crypto.randomUUID(), command: c });
/** The numbers of a round's games, from the same place the page gets them. */
const openGames = (round) =>
  new Promise((ok, no) => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/api/watch?token=test`);
    ws.onopen = () => ws.send(JSON.stringify({ screen: 'run', round }));
    ws.onerror = no;
    ws.onmessage = (m) => {
      const { view } = JSON.parse(m.data);
      if (view?.round?.round !== round) return;
      ws.close();
      ok(view.round.games.map((g) => g.id));
    };
  });

/** Every game in a YellowFruit file, without the ids, which are the program's own business. */
function plain(text) {
  const [t] = JSON.parse(text).objects;
  const players = new Map(
    t.registrations.flatMap((r) => r.teams.flatMap((x) => x.players.map((p) => [p.id, p.name]))),
  );
  const counts = (list) =>
    Object.fromEntries(list.filter((c) => c.number).map((c) => [c.answer_type.$ref, c.number]));
  const side = (s) => ({
    team: s.team.$ref,
    points: s.points,
    bonus: s.bonus_points,
    without: s.correct_tossups_without_bonuses,
    overtime: counts(s.YfData.overTimeBuzzes),
    players: s.match_players
      .filter((p) => p.tossups_heard)
      .map((p) => [players.get(p.player.$ref), p.tossups_heard, counts(p.answer_counts)])
      .sort(([a], [b]) => a.localeCompare(b)),
  });
  return t.phases.map((p) => ({
    name: p.name,
    pools: p.pools.map((g) => [
      g.name,
      g.position,
      g.YfData.hasCarryover,
      g.pool_teams.map((x) => x.team.$ref).sort(),
    ]),
    rounds: p.rounds.map((r) =>
      r.matches
        .map((m) => ({
          read: m.tossups_read,
          overtime: m.overtime_tossups_read ?? 0,
          carried: m.carryover_phases.length,
          sides: m.match_teams.map(side),
        }))
        .sort((a, b) => a.sides[0].team.localeCompare(b.sides[0].team)),
    ),
  }));
}

const SAMPLE = 'packages/tournament-formats/tests/fixtures/yft-sample.yft.json';

let failed = false;
try {
  await startHub();
  director = pages.director = await open('Director', { width: 1366, height: 900 });
  await director.goto(`http://127.0.0.1:${PORT}/#token=test`);
  await shot(director, 'games-home');
  const contents = readFileSync(SAMPLE);
  await director
    .locator('input[type=file]')
    .setInputFiles({ name: 'opener.yft', mimeType: 'application/json', buffer: contents });
  await button('Stats')
    .or(director.getByRole('link', { name: 'Stats' }))
    .first()
    .click();
  await director.getByText('Final places').first().waitFor();
  await shot(director, 'games-file-standings');

  // The records are the ones the file's own games give.
  const records = new Map();
  for (const m of JSON.parse(contents)
    .objects[0].phases.flatMap((p) => p.rounds)
    .flatMap((r) => r.matches)) {
    const [a, b] = m.match_teams;
    for (const [me, you] of [
      [a, b],
      [b, a],
    ]) {
      const name = me.team.$ref.replace('Team_', '');
      const [w, l] = records.get(name) ?? [0, 0];
      const won = !me.forfeit_loss && (you.forfeit_loss || me.points > you.points);
      records.set(name, won ? [w + 1, l] : [w, l + 1]);
    }
  }
  const rows = await director.locator('.stats > .report table').first().locator('tbody tr').all();
  assert.equal(rows.length, records.size);
  for (const row of rows) {
    const name = (await row.locator('th').innerText()).trim();
    const cells = await row.locator('td').allInnerTexts();
    assert.deepEqual(cells.slice(1, 3).map(Number), records.get(name), name);
  }
  say('a finished YellowFruit tournament opened with every record right');

  // Saved as a YellowFruit file again, every game says what the first file said.
  await button('Export').click();
  const row = dialog().getByRole('listitem').filter({ hasText: 'YellowFruit file' });
  await shot(director, 'games-export');
  const [saved] = await Promise.all([
    director.waitForEvent('download'),
    row.getByRole('button', { name: 'Save' }).click(),
  ]);
  assert.match(saved.suggestedFilename(), /\.yft$/);
  assert.deepEqual(plain(readFileSync(await saved.path(), 'utf8')), plain(contents));
  await director.keyboard.press('Escape');
  say('it was saved as a YellowFruit file with the same games and box scores');

  // Two teams trade places, with the reason in the report.
  const before = await director.locator('.stats > .report table').first().locator('tbody th').allInnerTexts();
  await button('Change places').click();
  await dialog()
    .getByLabel('First team')
    .selectOption({ label: `1. ${before[0].trim()}` });
  await dialog()
    .getByLabel('Second team')
    .selectOption({ label: `2. ${before[1].trim()}` });
  await dialog()
    .getByLabel(/^Reason/)
    .fill('Riverton used a player who was not eligible.');
  await shot(director, 'games-places');
  await button('Trade places').click();
  await director.locator('.stats > .report').getByText('not eligible').waitFor();
  const after = await director.locator('.stats > .report table').first().locator('tbody th').allInnerTexts();
  assert.deepEqual(after.slice(0, 2), before.slice(0, 2).reverse());
  say('two final places were traded');

  // The schedule from the file.
  await button('Setup')
    .or(director.getByRole('link', { name: 'Setup' }))
    .first()
    .click();
  await shot(director, 'games-file-setup');

  await api('close');
  await director.reload();
  await director.getByPlaceholder('Greenwood Winter Classic').fill('By Hand');
  await button('Create').click();
  await director.getByLabel('Teams, one per line').fill('Greenwood A\nRiverton\nLakeside B\nDixie');
  await button('Add 4 teams').click();
  await button('Next: Format').click();
  await button('Use the suggested format').click();
  await director.locator('.schedule').waitFor();
  const cells = () => director.locator('.schedule tbody td button').allInnerTexts();
  const first = await cells();

  // A team trades with another in the same round.
  await director.locator('.schedule tbody td button').first().click();
  const others = await field('Second team').locator('option').allInnerTexts();
  await shot(director, 'games-change');
  const now = first[0].split('\n').filter(Boolean)[1];
  await choose(
    'Second team',
    others.find((o) => o && o !== now),
  );
  await dialog().getByText('trade games in round 1').waitFor();
  await button('Save').click();
  await director.getByText('also play each other').waitFor();
  await button('Change it').click();
  await dialog().waitFor({ state: 'hidden' });
  // The new schedule can arrive just after the window closes.
  await director.waitForFunction(
    (was) => document.querySelector('.schedule tbody td button').innerText !== was,
    first[0],
  );
  say('two teams traded games');

  // A new round with one more game.
  await button('Add a game').click();
  await choose('First team', 'Greenwood A');
  await choose('Second team', 'Dixie');
  const more = await field('Round').locator('option').allInnerTexts();
  await choose('Round', more.at(-1));
  await shot(director, 'games-add');
  await dialog().getByRole('button', { name: 'Add game' }).click();
  await dialog().waitFor({ state: 'hidden' });
  await director
    .locator('.schedule tbody th', { hasText: String(more.length - 1) })
    .last()
    .waitFor();
  await shot(director, 'games-schedule');
  say('a game was added in a new round');

  // Two pools where every game was a tie, so the director has to decide who goes on.
  await api('close');
  await director.reload();
  await director.getByLabel(/New tournament|Tournament name/).fill('Level Day');
  await button('Create').click();
  await director.getByLabel('Teams, one per line').fill('A\nB\nC\nD\nE\nF\nG\nH');
  await button('Add 8 teams').click();
  await button('Next: Format').click();
  const shape = { kind: 'pools', pools: 2, per_tier: 2 };
  await command({ do: 'choose-plan', shape, force: true });
  await button('Run').click();
  for (let round = 1; round <= 3; round++) {
    await button(`Start round ${round}`).first().click();
    const ids = await openGames(round);
    for (const game of ids)
      await command({
        do: 'enter-result',
        game,
        points: [100, 100],
        outcome: 'played',
        sheet: null,
        force: true,
      });
  }
  await director.getByText(/Break a tie in/).waitFor();
  await shot(director, 'games-tie');
  await button('Add a tiebreaker game').click();
  await shot(director, 'games-tiebreaker');
  await dialog().getByRole('button', { name: 'Add game' }).click();
  await director.locator('.games', { hasText: 'Tiebreaker' }).waitFor();
  await shot(director, 'games-tiebreaker-run');
  say('a tie was sent to a tiebreaker game');

  // A tournament from the first Director, with a round to go and a team that left.
  await api('close');
  await director.reload();
  await director
    .locator('input[type=file]')
    .first()
    .setInputFiles('packages/tournament-formats/tests/fixtures/director-v1.qbst');
  await button('Run').click();
  await button('Start round 8').first().waitFor();
  await shot(director, 'games-old');
  await button('Stats').click();
  const wells = director.locator('.stats > .report tbody tr', { hasText: 'Wells' }).first();
  assert.match(await wells.innerText(), /dropped|left/i);
  await shot(director, 'games-old-stats');
  assert.deepEqual(problems, [], 'no page had an error');
  say('a tournament from the first Director opened, ready for its last round');
} catch (e) {
  failed = true;
  console.error(e);
  for (const [name, page] of Object.entries(pages)) await shot(page, `FAILED-${name}`).catch(() => {});
}
await end(failed);
