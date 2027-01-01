/**
 * A whole ten-team day through the real programs: a director using Director, and five devices using the
 * real Scorer in their own browsers. Along the way the hub is killed, a device reloads in the middle of
 * a game, someone fixes a finished score, and the director types a score that disagrees with a room.
 *
 *   npx vite build && (cd apps/director-v2 && npx vite build) && cargo build -p qb-hub
 *   node apps/director-v2/e2e/day.mjs [folder for screenshots]
 *
 * BROWSER_PATH picks the browser. WEBKIT_PATH puts the rooms on WebKit, the engine every iPad browser uses.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  begin,
  moveOn,
  end,
  finish,
  firstTossup,
  killHub,
  open,
  player,
  PORT,
  problems,
  roomBrowser,
  roomLinks,
  say,
  shot,
  startHub,
  wait,
} from './support.mjs';

const TEAMS = ['Greenwood A', 'Greenwood B', 'Riverton', 'St. Mark’s', 'Lakeside A', 'Lakeside B'];
TEAMS.push('Ninety Six', 'Emerald', 'Abbeville', 'Dixie');

let failed = false;
let director;
const rooms = [];
try {
  await startHub();
  director = await open('Director', { width: 1366, height: 768 });
  await director.goto(`http://127.0.0.1:${PORT}/#token=test`);
  await director.getByLabel('Tournament name').fill('Winter Classic');
  await director.getByRole('button', { name: 'Create' }).click();
  await director.getByLabel('Teams, one per line').fill(TEAMS.join('\n'));
  await director.getByRole('button', { name: 'Add 10 teams' }).click();
  await shot(director, 'setup-teams');
  await director.getByRole('button', { name: 'Next: Format' }).click();
  await director.getByRole('button', { name: 'Change scoring' }).click();
  await shot(director, 'setup-scoring');
  await director.getByLabel('Tossups', { exact: true }).fill('2');
  await director.getByRole('button', { name: 'Save', exact: true }).click();
  await director.getByText('2 tossups, 15/10/−5, with bonuses').waitFor();
  await director.getByText('2 pools of 5, 4/6 playoffs').click();
  await shot(director, 'setup-format');
  await director.getByRole('button', { name: 'Next: Schedule' }).click();
  await director.getByLabel('Lunch break').selectOption({ label: 'After round 5' });
  await director
    .getByRole('cell', { name: 'Lunch' })
    .or(director.getByRole('columnheader', { name: 'Lunch' }))
    .first()
    .waitFor();
  await shot(director, 'setup-schedule');
  await director.getByRole('button', { name: 'Next: Rooms' }).click();
  await director.locator('.room-code svg').waitFor();
  say('set up ten teams in two pools');

  const links = await roomLinks();
  await Promise.all(
    links.map(async (link, i) => {
      rooms[i] = await open(`Room ${i + 1}`, { width: 1080, height: 810 }, roomBrowser);
      await rooms[i].goto(link);
      await rooms[i].getByText('Connected', { exact: true }).waitFor();
      assert(!rooms[i].url().includes('#'), 'the card is taken out of the address');
    }),
  );
  await shot(rooms[0], 'room-waiting');
  say('five devices joined by scanning');

  await shot(director, 'setup-rooms');
  await director.getByRole('button', { name: 'Next: Run the day' }).click();
  await shot(director, 'run-before');
  const expected = new Map();
  let typed = 0;
  let powers = 0;
  for (let round = 1; round <= 8; round++) {
    const start = director.getByRole('button', { name: `Start round ${round}`, exact: true });
    const tie = director.getByRole('button', { name: 'Use this order' });
    const brackets = director.getByRole('button', { name: 'Use these brackets' });
    for (;;) {
      await start.or(tie).or(brackets).first().waitFor();
      if (await start.isVisible()) break;
      const decision = (await tie.isVisible()) ? tie : brackets;
      await shot(director, decision === tie ? 'run-tie' : 'run-brackets');
      say(decision === tie ? 'broke a tie' : 'confirmed the brackets');
      const title = await director.locator('.decide').textContent();
      await decision.click();
      await director.waitForFunction((t) => document.querySelector('.decide')?.textContent !== t, title);
    }
    await start.click();
    await director.locator('.page-head h1', { hasText: `Round ${round}` }).waitFor();
    const names = await director
      .locator('.game-room')
      .evaluateAll((l) => l.map((x) => x.firstChild.textContent));
    const playing = names.map((n) => rooms[Number(n.replace('Room ', '')) - 1]);

    const games = await Promise.all(
      playing.map(async (page, k) => {
        await moveOn(page);
        await page.getByRole('heading', { name: `Round ${round}`, exact: true }).waitFor();
        await page.getByRole('button', { name: `Start round ${round}` }).waitFor();
        const game = await begin(page);
        typed += game.typed;
        const bonus = ((round + k) % 4) * 10;
        await firstTossup(page, game.teams[(round + k) % 2], bonus);
        return { ...game, points: (round + k) % 2 ? [0, 15 + bonus] : [15 + bonus, 0] };
      }),
    );
    if (round === 1) {
      await shot(playing[0], 'room-scoring');
      await director.getByText('1 of 2 tossups').first().waitFor();
      await shot(director, 'run-playing');
    }
    if (round === 2) {
      killHub();
      await wait(500);
      await Promise.all(playing.map(finish));
      await playing[0].getByText('Saved on this device. Sends').first().waitFor();
      await shot(playing[0], 'room-offline');
      await shot(director, 'run-hub-gone');
      await startHub('Winter Classic');
      say('killed the hub, finished a round without it, and started it again');
    } else if (round === 3) {
      await playing[1].reload();
      await playing[1].getByRole('button', { name: 'Go back to the game' }).click();
      await Promise.all(playing.map(finish));
      say('reloaded a device in the middle of a game');
    } else {
      await Promise.all(playing.map(finish));
    }
    powers += games.length;
    games.forEach((g) => expected.set(`${round}/${g.teams.join('/')}`, g.points));

    await director.waitForFunction(
      (n) => document.querySelectorAll('.game.final').length === n,
      playing.length,
      { timeout: 25_000 },
    );
    const shown = await director
      .locator('.game')
      .evaluateAll((l) =>
        l.map((g) =>
          [...g.querySelectorAll('.side')].map((s) => [
            s.children[0].textContent,
            Number(s.children[1].textContent),
          ]),
        ),
      );
    shown.forEach(([[a, x], [b, y]], i) =>
      assert.deepEqual([a, b, x, y], [...games[i].teams, ...games[i].points]),
    );

    if (round === 5) {
      // A scorekeeper goes back into a finished game: tossup 2 was not dead after all.
      const [first, fixed] = [playing[0], games[0]];
      const winner = (round + 0) % 2;
      await first.getByRole('button', { name: 'Fix a mistake' }).click();
      await shot(first, 'room-fixing');
      await first.getByRole('button', { name: 'Undo', exact: true }).click();
      await first
        .getByRole('button', { name: `${player(fixed.teams[1 - winner], 2)} Power`, exact: true })
        .click();
      await first.getByLabel('Bonus').getByRole('button', { name: '20', exact: true }).click();
      await first.getByLabel('Final score confirmed with both teams').check();
      await first.getByRole('button', { name: 'Submit result' }).click();
      fixed.points[1 - winner] += 35;
      powers += 1;
      await director.waitForFunction(
        (want) =>
          [...document.querySelectorAll('.game')[0].querySelectorAll('.side')]
            .map((x) => x.children[1].textContent)
            .join() === want,
        fixed.points.join(),
      );
      say('a room corrected a finished score');
    }
    if (round === 4) {
      // A stray device scans a room that already has one.
      const stray = await open('Stray', { width: 390, height: 760 });
      await stray.goto(links[0]);
      await stray.getByText('Ask the director to let this one in').waitFor();
      await director.getByText('is asking to keep score').waitFor();
      // And the director types something else for a game the room already sent.
      await director.locator('.game').nth(1).click();
      await director.locator('.score-entry input').nth(0).fill('500');
      await director.locator('.score-entry input').nth(1).fill('5');
      await director.getByRole('button', { name: 'Save', exact: true }).click();
      const force = director.getByRole('button', { name: 'Change it' });
      const typedScore = director.locator('.game b', { hasText: '500' });
      await force.or(typedScore).first().waitFor();
      if (await force.isVisible()) await force.click();
      await typedScore.waitFor();
      await shot(director, 'run-needs-you');
      await director.getByRole('button', { name: 'Don’t allow' }).click();
      await stray.getByText('can no longer use this room').waitFor();
      await stray.context().close();
      await director.getByRole('button', { name: /^Undo/ }).click();
      await typedScore.waitFor({ state: 'detached' });
      say('turned a stray device away and undid a typed score');
    }
    say(`round ${round} finished: ${playing.length} games`);
  }
  assert.equal(typed, TEAMS.length, 'each team’s players are typed once, in whichever room it plays first');

  await director.getByRole('heading', { name: 'All games are finished' }).waitFor();
  await director.getByRole('button', { name: 'See final standings' }).click();
  await director.getByRole('heading', { name: 'Playoffs' }).waitFor();
  await shot(director, 'standings');
  // The prelims have a report of their own, with only their games.
  const played = () =>
    director
      .locator('main .report .stat')
      .evaluateAll((all) =>
        all.flatMap((t) => [...t.querySelectorAll('tbody tr')].map((r) => Number(r.children[2].textContent))),
      );
  await director.getByRole('group', { name: 'Which games' }).getByRole('button', { name: 'Prelims' }).click();
  await director.getByRole('heading', { name: 'Playoffs' }).waitFor({ state: 'detached' });
  assert.equal(
    (await played()).reduce((a, b) => a + b, 0),
    20,
    'one win for each of the 20 prelim games',
  );
  await shot(director, 'standings-prelims');
  await director.getByRole('button', { name: 'Export' }).click();
  assert.equal(await director.getByRole('combobox', { name: /^Games/ }).inputValue(), 'Prelims');
  await shot(director, 'export-prelims');
  await director.keyboard.press('Escape');
  await director
    .getByRole('group', { name: 'Which games' })
    .getByRole('button', { name: 'All games' })
    .click();
  await director.getByRole('heading', { name: 'Playoffs' }).waitFor();
  const table = await director
    .locator('main .report .stat')
    .first()
    .locator('tbody tr')
    .evaluateAll((rows) => rows.map((r) => [...r.children].map((c) => c.textContent)));
  // Work out the playoff records separately from the scores the rooms showed.
  const sum = (i) => table.reduce((n, r) => n + Number(r[i]), 0);
  assert.equal(sum(2), sum(3), 'as many wins as losses');
  await director.getByRole('button', { name: 'Individuals' }).click();
  await director.getByRole('columnheader', { name: 'Player' }).waitFor();
  await shot(director, 'individuals');
  const counted = await director
    .locator('main .report .stat tbody tr')
    .evaluateAll((rows) => rows.map((r) => Number(r.children[4].textContent)));
  assert.equal(
    counted.reduce((a, b) => a + b, 0),
    powers,
    'every power reached the player table once',
  );
  await director.getByRole('button', { name: 'Export' }).click();
  await shot(director, 'export');
  for (const [i, ending] of ['zip', 'sqbs', 'qbj'].entries()) {
    const saved = director.waitForEvent('download');
    await director.locator('.exports').getByRole('button', { name: 'Save' }).nth(i).click();
    const file = await saved;
    assert(file.suggestedFilename().endsWith(`.${ending}`));
    if (ending === 'zip') continue;
    const text = readFileSync(await file.path(), 'utf8');
    TEAMS.forEach((team) => assert(text.includes(team), `${team} is in the ${ending} file`));
    if (ending === 'qbj') assert.equal(text.match(/"type": ?"Match"/g)?.length, expected.size);
  }
  say('saved the reports for other programs');
  await shot(rooms[0], 'room-finished');
  assert.deepEqual(problems, []);
  say(`all ${expected.size} games match on both sides`);
} catch (e) {
  failed = true;
  console.error(e);
  await shot(director, 'failed-director');
  await Promise.all(rooms.map((r, i) => shot(r, `failed-room-${i + 1}`)));
  console.error(problems);
}
await end(failed);
