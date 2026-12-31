/**
 * The director's own copy of the mailbox, QBSheet Live on QBSheet's copy and on the director's, and what happens to a tournament when they fail or
 * Director moves. Everything is real except Live's outages, which a proxy in front of it makes.
 *
 * Build as for internet.mjs, also run `npm ci` in apps/qblive-backend-cloudflare, then:
 *   node apps/director-v2/e2e/services.mjs [folder for screenshots]
 */
import assert from 'node:assert/strict';
import { createServer, request as forward } from 'node:http';
import {
  begin,
  end,
  finish,
  firstTossup,
  killHub,
  look,
  open,
  player,
  PORT,
  problems,
  wait,
} from './support.mjs';
import { roomLinks, say, send, shot, startHub } from './support.mjs';
import { cutOff, serveScorer, startWorker, stopWorker } from './workers.mjs';

const [HOSTED, SITE, OWN, LIVE, PROXY, PUBLIC] = [48950, 48951, 48952, 48954, 48955, 48956];
/** Below the ports computers hand out on their own, so that nothing is already on it when Director moves. */
const MOVED = 28940;
const HUB = ['--mailbox', `ws://127.0.0.1:${HOSTED}`, '--scorer-url', `http://localhost:${SITE}/`];
HUB.push('--live', `http://127.0.0.1:${PUBLIC}`);
/** Live as QBSheet runs it for everyone. Each start is a server that has lost everything. */
const startPublic = () =>
  startWorker('qblive-backend-cloudflare', PUBLIC, { config: 'wrangler.hosted.jsonc' });
const SIZE = { width: 1080, height: 810 };
const button = (page, name) => page.getByRole('button', { name });
const pages = {};
let director;

let mode = 'ok';
let asked = 0;
const proxy = createServer((request, response) => {
  asked += 1;
  if (mode === 'down') return request.socket.destroy();
  if (mode === 'slow') return;
  if (mode === 'over its limit') return response.writeHead(429).end('error code: 1027');
  const { method, url, headers } = request;
  const on = forward({ port: LIVE, host: '127.0.0.1', method, path: url, headers }, (r) =>
    r.pipe(response.writeHead(r.statusCode, r.headers)),
  );
  // A connection Live drops is one Director sees dropped.
  on.on('error', () => request.socket.destroy());
  request.pipe(on);
});

const service = (name) => director.locator(`[data-service=${name}]`);
const status = (name, value, timeout = 40_000) =>
  director.locator(`[data-service=${name}][data-status=${value}]`).waitFor({ timeout });
const connected = (page) => page.getByText('Connected', { exact: true }).waitFor({ timeout: 40_000 });
async function toRooms() {
  await director
    .getByRole('button', { name: 'Setup' })
    .or(director.getByRole('link', { name: 'Setup' }))
    .first()
    .click();
  await button(director, /Rooms/).first().click();
}
// The tab also counts what needs the director, such as a computer that cannot be kept awake.
const toRun = () =>
  director
    .getByRole('button', { name: /^Run/ })
    .or(director.getByRole('link', { name: /^Run/ }))
    .first()
    .click();
async function deploy(name, address, secret, action) {
  await director.getByLabel('Setup secret').fill(secret);
  await director.getByLabel('Paste the address').fill(address);
  await shot(director, `services-${name}-setup`);
  await button(director, action).click();
}
async function join(name, link) {
  const page = (pages[name] = await open(name, SIZE));
  await page.goto(link);
  await connected(page);
  return page;
}
/** Play a whole game, and return how long Director took to have the result. */
async function play(page, round) {
  await toRun();
  await button(director, `Start round ${round}`).click();
  const { teams } = await begin(page);
  await firstTossup(page, teams[0], 10);
  await finish(page);
  const t = Date.now();
  await director.locator('.game.final').first().waitFor({ timeout: 30_000 });
  return Date.now() - t;
}

let failed = false;
let site;
try {
  [site] = await Promise.all([
    serveScorer(SITE),
    startWorker('mailbox', HOSTED, { config: 'wrangler.hosted.jsonc' }),
    startWorker('mailbox', OWN, { vars: { SETUP_SECRET: 'open-sesame' } }),
    startWorker('qblive-backend-cloudflare', LIVE, { vars: { QBLIVE_SETUP_TOKEN: 'live-token' } }),
    startPublic(),
    new Promise((ok) => proxy.listen(PROXY, ok)),
  ]);
  await startHub(undefined, HUB);
  director = pages.director = await open('Director', { width: 1366, height: 768 });
  await director.goto(`http://127.0.0.1:${PORT}/#token=test`);
  await director.getByLabel('Tournament name').fill('Two Services');
  await button(director, 'Create').click();
  await director
    .getByLabel('Teams, one per line')
    .fill('Greenwood\nRiverton\nLakeside\nDixie\nEaston\nWesley');
  await button(director, 'Add 6 teams').click();
  await button(director, 'Next: Format').click();
  await button(director, 'Change scoring').click();
  await director.getByLabel('Tossups', { exact: true }).fill('2');
  await director.getByRole('button', { name: 'Save', exact: true }).click();
  await button(director, 'Use the suggested format').click();
  await button(director, 'Next: Rooms').click();
  await status('internet', 'on');
  await shot(director, 'services-start');
  const before = await roomLinks();

  await service('internet').getByRole('button').click();
  await shot(director, 'services-backup');
  await button(director, 'Use my own').click();
  await deploy('internet', `http://127.0.0.1:${OWN}/`, 'wrong', 'Use it');
  await director.getByText('That is not the setup secret').waitFor();
  await director.getByLabel('Setup secret').fill('open-sesame');
  await button(director, 'Use it').click();
  await director.getByRole('dialog').waitFor({ state: 'detached' });
  await wait(1500);
  const after = await roomLinks();
  assert.ok(after[0].length > before[0].length, 'the code says where the new copy is');
  say('the director’s own copy is in use, and a wrong secret was refused');

  const linkToShare = async () => {
    const link = await director.getByLabel('Link to share').inputValue();
    return { link, id: /\/t\/(\w{20})\?/.exec(link)[1] };
  };
  const published = async (from = LIVE, page = id) => {
    const response = await fetch(`http://127.0.0.1:${from}/qblive/v1/tournaments/${page}/snapshot`);
    return { code: response.status, page: await response.json() };
  };
  /** Live waits up to 10 seconds between changes, and longer after a failure. */
  const publishes = async (what, fits, ...where) => {
    for (let i = 0; i < 120; i++) {
      const now = await published(...where).catch(() => null);
      if (now && fits(now)) return now;
      await wait(500);
    }
    throw new Error(`Live never showed ${what}`);
  };

  await service('live').getByRole('button', { name: 'Turn on' }).click();
  const first = await linkToShare();
  await status('live', 'on');
  const stayOn = director.getByText('Keep the computer running Director on');
  await stayOn.waitFor();
  await shot(director, 'services-live-hosted');
  const names = director.getByLabel('Show players’ names and stats to everyone');
  assert.ok(await names.isChecked(), 'player names show unless the director turns them off');
  await names.click();
  const early = await publishes('the tournament', (now) => now.code === 200, PUBLIC, first.id);
  assert.equal(early.page.tournament.name, 'Two Services');
  assert.equal(early.page.schedule.length, 0, 'no matchups before a round starts');
  await director.getByLabel('Show rounds before they start').click();
  await publishes('later rounds', (now) => now.page.schedule?.length > 0, PUBLIC, first.id);
  say('one press started a page on QBSheet’s copy, and later rounds show only when asked');

  stopWorker(PUBLIC);
  await startPublic();
  assert.equal((await published(PUBLIC, first.id)).code, 404, 'the server has lost the page');
  await director.getByLabel('Show rounds before they start').click();
  await publishes('the page again', (now) => now.code === 200, PUBLIC, first.id);
  assert.equal((await linkToShare()).link, first.link);
  say('the server lost everything, and Director put the page back at the same link');

  await button(director, 'Use my own').click();
  await deploy('live', `http://127.0.0.1:${PROXY}`, 'live-token', 'Use it');
  await director.getByText('This page is on your own copy').waitFor();
  const { id } = await linkToShare();
  assert.notEqual(id, first.id);
  await status('live', 'on');
  await shot(director, 'services-live');
  await director.getByRole('button', { name: 'Close', exact: true }).click();
  await publishes('nothing at the old link', (now) => now.code === 410, PUBLIC, first.id);
  assert.equal(
    (await publishes('the new page', (now) => now.code === 200)).page.tournament.name,
    'Two Services',
  );
  say('the director’s own copy took over, and the old link stopped working');

  // Room 1 has a card from before, and room 2 one from after. Neither can reach Director locally.
  const [one, two] = await Promise.all([join('one', cutOff(before[0])), join('two', cutOff(after[1]))]);
  say('rooms with desk cards from before and after the change both joined over the internet');

  await toRun();
  await button(director, 'Start round 1').click();
  const games = await Promise.all([begin(one), begin(two)]);
  await firstTossup(two, games[1].teams[0], 10);
  const playing = await publishes('a score so far', (now) =>
    now.page.liveGames?.some((g) => g.scores[0].score > 0 || g.scores[1].score > 0),
  );
  assert.equal(playing.page.results.length, 0);
  say('Live shows the score of a game being played');
  stopWorker(OWN);
  let t = Date.now();
  await firstTossup(one, games[0].teams[0], 10);
  await Promise.all([finish(one), finish(two)]);
  await director.waitForFunction(() => document.querySelectorAll('.game.final').length === 2, null, {
    timeout: 40_000,
  });
  say(`own copy died mid-game: both results still arrived, ${((Date.now() - t) / 1000).toFixed(1)} s later`);
  await toRooms();
  await director.getByText('Your own copy is not answering').waitFor({ timeout: 30_000 });
  await shot(director, 'services-spare');

  let page;
  for (let i = 0; i < 40; i++) {
    ({ page } = await published());
    if (page.results.length === 2) break;
    await wait(500);
  }
  assert.equal(page.results.length, 2);
  assert.ok(page.standings[0].rows.length === 6);
  assert.ok(!JSON.stringify(page).includes(player(games[0].teams[0], 1)), 'no player is ever named');
  say('Live shows both results and the standings, and no player names');

  await toRun();
  await button(director, 'Send a message').click();
  await director.getByRole('combobox', { name: /^To/ }).selectOption('Everyone on QBSheet Live');
  await director.getByLabel('Message', { exact: true }).fill('Lunch is ready');
  await shot(director, 'services-live-say');
  await button(director, 'Send').last().click();
  const told = await publishes('the announcement', (now) => now.page.announcements?.length === 1);
  assert.equal(told.page.announcements[0].title, 'Lunch is ready');
  await toRooms();
  await service('live').getByRole('button').click();
  await director.getByLabel('Show players’ names and stats to everyone').click();
  const name = player(games[0].teams[0], 1);
  const listed = (now) => now.page.statistics?.some((table) => table.title === 'Players');
  const stats = await publishes('players', listed);
  assert.ok(JSON.stringify(stats.page.statistics).includes(name));
  const { gameId, box } = stats.page.results[0];
  assert.ok(box, 'the result says that it has a box score');
  const game = async () => {
    const at = `http://127.0.0.1:${LIVE}/qblive/v1/tournaments/${id}/games/${gameId}`;
    return (await fetch(at)).json();
  };
  assert.equal((await game()).tables.length, 3, 'both teams, and the players of each');
  await shot(director, 'services-live-players');
  await director.getByLabel('Show players’ names and stats to everyone').click();
  const without = await publishes('no players', (now) => now.code === 200 && !listed(now));
  assert.ok(without.page.statistics.length > 0, 'team stats stay');
  assert.equal((await game()).tables.length, 1, 'box scores name nobody either');
  assert.ok(!JSON.stringify(without.page).includes(name));
  const events = await fetch(`http://127.0.0.1:${LIVE}/qblive/v1/tournaments/${id}/events?after=0`);
  assert.ok(!(await events.text()).includes(name), 'the history names no player either');
  await director.getByLabel('The tournament is over').click();
  await publishes('final results', (now) => now.page.final === true);
  await stayOn.waitFor({ state: 'detached' });
  await director.getByRole('button', { name: 'Close', exact: true }).click();
  say(
    'an announcement, stats, box scores and final results reached Live, and the names were gone again when asked',
  );

  // One round for each way Live can fail. Room 1 plays; results must arrive as fast as ever.
  const local = await join('local', before[2]);
  const late = await begin(local);
  await firstTossup(local, late.teams[0], 10);
  await finish(local);
  let round = 2;
  for (mode of ['down', 'slow', 'over its limit']) {
    asked = 0;
    const took = await play(local, round);
    assert.ok(took < 3000, `${took} ms`);
    // A request that was already hanging is given 15 seconds before the next try.
    for (let i = 0; i < 200 && !asked; i++) await wait(200);
    assert.ok(asked, 'Live was tried');
    say(`Live ${mode}: round ${round} started and its result arrived in ${took} ms`);
    // Turning it off and on tries again at once, so the next failure is a fresh one.
    await toRooms();
    if (mode === 'over its limit') await status('live', 'over-limit');
    await shot(director, `services-live-${mode.split(' ')[0]}`);
    if (mode !== 'over its limit') {
      await service('live').getByRole('button').click();
      await button(director, 'Turn off').click();
      await button(director, 'Turn on').click();
      await director.getByRole('button', { name: 'Close', exact: true }).click();
    }
    round += 1;
  }
  mode = 'ok';
  await service('live').getByRole('button').click();
  await button(director, 'Turn off').click();
  await button(director, 'Turn on').waitFor();
  for (let i = 0; i < 40 && (await published()).code !== 410; i++) await wait(250);
  assert.equal((await published()).code, 410, 'turning Live off takes the page down');
  await button(director, 'Turn on').click();
  await director.getByRole('button', { name: 'Close', exact: true }).click();
  await status('live', 'on');
  assert.equal((await published()).page.results.length, 6);
  assert.equal((await published()).page.final, false, 'another round opened the page again');
  say('Live came back and caught up with every result');

  // Director moves in the middle of a game: same tournament, but nothing answers where the rooms knew it.
  await toRun();
  await button(director, `Start round ${round}`).click();
  const { teams } = await begin(local);
  await firstTossup(local, teams[0], 10);
  await killHub();
  await wait(300);
  t = Date.now();
  await startHub('Two Services', [...HUB, '--link-port', String(MOVED)]);
  await finish(local);
  await director.waitForFunction(() => document.querySelectorAll('.game.final').length >= 1, null, {
    timeout: 40_000,
  });
  await connected(local);
  say(
    `Director moved mid-game: the room found it and delivered in ${((Date.now() - t) / 1000).toFixed(1)} s, no new code`,
  );

  // Two divisions on one page. Varsity has 8 teams and JV 12, so JV's brackets start two rounds later.
  await button(director, 'Tournaments').click();
  await director.getByLabel('New tournament').fill('Two Divisions');
  await button(director, 'Create').click();
  await director.getByLabel('Teams, one per line').waitFor();
  const list = (of, n) => Array.from({ length: n }, (_, i) => `${of} ${String(i + 1).padStart(2, '0')}`);
  const text = [...list('Varsity', 8), ...list('JV', 12)].join('\n');
  await send({ do: 'add-teams', text, division: null, force: false });
  await send({ do: 'set-room-count', count: 10 });
  const everyone = (await look('setup')).teams;
  const divisions = ['Varsity', 'JV'].map((name) => ({
    id: null,
    name,
    teams: everyone.filter((x) => x.name.startsWith(name)).map((x) => x.id),
  }));
  await send({ do: 'set-divisions', divisions, force: false });
  const shape = { kind: 'pools', pools: 2, per_tier: 2 };
  for (const { id: division } of (await look('setup')).divisions)
    await send({ do: 'choose-plan', division, shape, force: false });
  await toRooms();
  await service('live').getByRole('button', { name: 'Turn on' }).click();
  await status('live', 'on');
  const shared = await linkToShare();
  await director.getByRole('button', { name: 'Close', exact: true }).click();
  const settle = async () => {
    for (;;) {
      const [next] = (await look('run')).decisions;
      if (!next) return;
      const { kind, stage, group, groups, teams } = next.step;
      await send(
        kind === 'confirm-brackets'
          ? { do: kind, stage, groups: groups.map((g) => g.seats.map((s) => s.team)) }
          : { do: 'break-tie', stage, group, order: teams.map((t) => t.team) },
      );
    }
  };
  const playAll = async (n) => {
    await settle();
    await send({ do: 'start-round', round: n });
    for (const g of (await look('run', n)).round.games) {
      const points = g.names[0] < g.names[1] ? [300, 200] : [200, 300];
      const result = { outcome: 'played', sheet: null, settles: false, force: false };
      await send({ do: 'enter-result', game: g.id, points, ...result });
    }
  };
  for (let n = 1; n <= 5; n++) await playAll(n);
  await settle();
  const labelled = (now, start) => now.page.standings?.some((x) => x.scopeLabel.startsWith(start));
  const wall = [PUBLIC, shared.id];
  const middle = await publishes(
    'round 5',
    (now) => new Set(now.page.results?.map((r) => r.roundId)).size === 5,
    ...wall,
  );
  assert.deepEqual(
    middle.page.tournament.divisions.map((d) => d.name),
    ['Varsity', 'JV'],
  );
  assert.ok(labelled(middle, 'Varsity: Playoffs') && labelled(middle, 'JV: Prelims'));
  assert.ok(!labelled(middle, 'JV: Playoffs'), 'JV’s brackets are chosen, and nobody can see them yet');
  assert.ok(middle.page.schedule.every((g) => g.roundNumber <= 5));
  await send({ do: 'start-round', round: 6 });
  await publishes('JV’s brackets', (now) => labelled(now, 'JV: Playoffs'), ...wall);
  say('Live has both divisions, and JV’s brackets stayed hidden until their first round started');
  assert.deepEqual(problems, []);
} catch (error) {
  failed = true;
  console.error(error);
  for (const [name, page] of Object.entries(pages))
    if (!page.isClosed()) await shot(page, `failed-${name}`).catch(() => {});
  console.error(problems);
}
site?.close();
proxy.closeAllConnections();
proxy.close();
for (const port of [HOSTED, OWN, LIVE, PUBLIC]) stopWorker(port);
await end(failed);
