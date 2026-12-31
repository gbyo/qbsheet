/** Box scores, pages for a game and a team, following several teams, and the view for a projector or a TV. */
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { QbliveSnapshot } from '@qbsheet/qblive-protocol';
import maximal from '@qbsheet/qblive-protocol/fixtures/snapshot-maximal.json';
import manifest from '@qbsheet/qblive-protocol/fixtures/manifest.json';
import boxFixture from '@qbsheet/qblive-protocol/fixtures/game.json';
import App from '../src/App';
import { readRoute } from '../src/state/route';

const page = maximal as unknown as QbliveSnapshot;
const played = page.results[0];
const [ours, theirs] = played.scores.map(({ teamId }) => page.teams.find((team) => team.id === teamId)!);
const saved = `qbsheet.live.v1.${page.publicationId}`;

let snapshot: QbliveSnapshot;
/** What `games/…` answers, or null when it fails. */
let box: object | null;
/** Whether the tournament is published yet. */
let there: boolean;
let asked: string[];

beforeEach(() => {
  window.history.replaceState({}, '', `/t/${page.publicationId}?b=https%3A%2F%2Fbackend.example&v=1`);
  window.localStorage.clear();
  snapshot = structuredClone(page);
  snapshot.results[0].box = 'one';
  box = { ...boxFixture, gameId: played.gameId };
  there = true;
  asked = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (!there) return Response.json({ error: 'not-found', message: 'no' }, { status: 404 });
      if (url.endsWith('/manifest')) {
        const capabilities = { ...manifest.capabilities, stream: false };
        return Response.json({ ...manifest, revision: snapshot.revision, capabilities });
      }
      if (!url.includes('/games/')) return Response.json(snapshot);
      asked.push(url);
      return box ? Response.json(box) : Response.json({ error: 'internal', message: 'no' }, { status: 500 });
    }),
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const go = (hash: string) =>
  act(async () => {
    window.history.pushState(null, '', hash);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  });

async function following(...names: string[]) {
  const user = userEvent.setup();
  window.localStorage.setItem(
    saved,
    JSON.stringify({
      publicationId: page.publicationId,
      backendOrigin: 'https://backend.example',
      followedTeamIds: names.map((name) => page.teams.find((team) => team.name === name)!.id),
      selectedPlayerId: null,
      snapshot,
      receivedAt: Date.now(),
    }),
  );
  render(<App />);
  await screen.findByRole('navigation', { name: 'Sections' });
  return user;
}

test('an address names a game, a team, or neither', () => {
  expect(readRoute('#game/game-12')).toEqual({ game: 'game-12' });
  expect(readRoute('#team/a%2Fb')).toEqual({ team: 'a/b' });
  expect(readRoute('#board')).toBe('board');
  expect(readRoute('#tv')).toBe('tv');
  for (const other of ['', '#main', '#game/', '#team/%', '#tvs']) expect(readRoute(other)).toBeNull();
});

test('a game shows how each side got its points, and is loaded once', async () => {
  await following(ours.name);
  await go(`#game/${played.gameId}`);
  expect(await screen.findByRole('cell', { name: 'Dana Cruz' })).toBeInTheDocument();
  expect(screen.getByRole('region', { name: 'Score' })).toHaveTextContent('20 tossups');
  expect(screen.getByRole('link', { name: theirs.name })).toBeInTheDocument();
  await go('#');
  await go(`#game/${played.gameId}`);
  expect(screen.getByRole('cell', { name: 'Dana Cruz' })).toBeInTheDocument();
  expect(asked).toHaveLength(1);
});

test('a box score that fails to load can be tried again', async () => {
  // A game of its own, because box scores that loaded are kept while the page is open.
  const gameId = 'game-of-its-own';
  snapshot.schedule.push({ ...snapshot.schedule.find((game) => game.id === played.gameId)!, id: gameId });
  snapshot.results.push({ ...snapshot.results[0], gameId });
  box = null;
  const user = await following(ours.name);
  await go(`#game/${gameId}`);
  await screen.findByText(/Stats failed to load/);
  box = { ...boxFixture, gameId };
  await user.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByRole('cell', { name: 'Dana Cruz' })).toBeInTheDocument();
});

test('older stats are marked as such when newer ones fail to load', async () => {
  const gameId = 'game-with-old-stats';
  snapshot.schedule.push({ ...snapshot.schedule.find((game) => game.id === played.gameId)!, id: gameId });
  snapshot.results.push({ ...snapshot.results[0], gameId });
  box = { ...boxFixture, gameId };
  await following(ours.name);
  await go(`#game/${gameId}`);
  await screen.findByRole('cell', { name: 'Dana Cruz' });
  cleanup();

  snapshot.results.at(-1)!.box = 'two';
  box = null;
  await following(ours.name);
  await go(`#game/${gameId}`);
  await screen.findByText(/out of date/);
  expect(screen.getByRole('cell', { name: 'Dana Cruz' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
});

test('a game with only a score says that there are no stats', async () => {
  delete snapshot.results[0].box;
  await following(ours.name);
  await go(`#game/${played.gameId}`);
  expect(screen.getByText('No stats available')).toBeInTheDocument();
  expect(asked).toHaveLength(0);
  await go('#game/nothing');
  expect(screen.getByText('Game not found')).toBeInTheDocument();
});

test('any team opens from a game, and can be followed there', async () => {
  const user = await following(ours.name);
  await go(`#team/${theirs.id}`);
  expect(screen.getByRole('heading', { level: 2, name: theirs.name })).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Follow' }));
  await user.click(screen.getByRole('button', { name: 'Following' }));
  await user.click(screen.getByRole('button', { name: 'Follow' }));
  await user.click(screen.getByRole('button', { name: 'Home' }));
  expect(window.location.hash).toBe('');
  expect(screen.getByRole('heading', { level: 2, name: 'Your teams' })).toBeInTheDocument();
  expect(JSON.parse(window.localStorage.getItem(saved)!).followedTeamIds).toEqual([ours.id, theirs.id]);
});

test('several teams can be chosen, and choosing none shows the whole tournament', async () => {
  const user = await following(ours.name);
  await user.click(screen.getByRole('button', { name: 'Choose teams' }));
  await user.click(screen.getByRole('checkbox', { name: new RegExp(theirs.name) }));
  await user.click(screen.getByRole('button', { name: 'Done' }));
  await user.click(await screen.findByRole('button', { name: 'Not now' }));
  for (const { name } of [ours, theirs]) {
    expect(screen.getByRole('region', { name })).toBeInTheDocument();
  }
  await user.click(screen.getByRole('button', { name: 'Schedule' }));
  const whose = within(screen.getByRole('group', { name: 'Whose games' }));
  expect(whose.getAllByRole('button').map((button) => button.textContent)).toEqual([
    ours.name,
    theirs.name,
    'All games',
  ]);
  await user.click(screen.getByRole('button', { name: 'Home' }));
  await user.click(screen.getByRole('button', { name: 'Choose teams' }));
  for (const { name } of [ours, theirs]) {
    await user.click(screen.getByRole('checkbox', { name: new RegExp(name) }));
  }
  await user.click(screen.getByRole('button', { name: 'Done' }));
  expect(screen.getByRole('heading', { level: 2, name: 'Scoreboard' })).toBeInTheDocument();
});

test('a team saved before several could be followed is still followed', async () => {
  window.localStorage.setItem(
    saved,
    JSON.stringify({
      publicationId: page.publicationId,
      backendOrigin: 'https://backend.example',
      followedTeamId: ours.id,
      selectedPlayerId: null,
      snapshot,
      receivedAt: 1,
    }),
  );
  render(<App />);
  expect(await screen.findByRole('heading', { level: 2, name: ours.name })).toBeInTheDocument();
});

test('stats are only those of the chosen part of the day', async () => {
  const table = structuredClone(page.statistics.find((entry) => entry.scope === 'overall')!);
  snapshot.statistics = [
    { ...table, title: 'Teams' },
    { ...table, id: 'rounds', title: 'Rounds' },
    { ...table, id: 'prelims', title: 'Teams', scope: 'phase:0', scopeLabel: 'Prelims' },
  ];
  const user = await following(ours.name);
  await user.click(screen.getByRole('button', { name: 'Stats' }));
  expect(screen.getByRole('heading', { level: 3, name: 'Rounds' })).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Prelims' }));
  expect(screen.queryByRole('heading', { level: 3, name: 'Rounds' })).toBeNull();
});

test('a projector needs no team, and can be paused and closed', async () => {
  window.history.replaceState(null, '', '#board');
  const user = userEvent.setup();
  render(<App />);
  expect(await screen.findByRole('img', { name: /Code/ })).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Pause' }));
  expect(screen.getByRole('button', { name: 'Resume' })).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Close' }));
  expect(screen.getByRole('button', { name: 'See the whole tournament' })).toBeInTheDocument();
});

test('a TV has nothing to press, moves on, and waits for a tournament that is not up yet', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  window.history.replaceState(null, '', '#tv');
  there = false;
  render(<App />);
  await screen.findByText('Waiting for tournament');
  there = true;
  await act(() => vi.advanceTimersByTimeAsync(61_000));
  await screen.findByRole('img', { name: /Code/ });
  expect(screen.queryAllByRole('button')).toHaveLength(0);
  const first = screen.getByRole('heading', { level: 2 }).textContent;
  await act(() => vi.advanceTimersByTimeAsync(12_500));
  expect(screen.getByRole('heading', { level: 2 }).textContent).not.toBe(first);
});

test('once the results are final, Home and the projector say who won', async () => {
  snapshot.final = true;
  const table = snapshot.standings.find((entry) => entry.scope === 'overall')!;
  const rank = table.columns.findIndex((column) => column.kind === 'rank');
  const winner = page.teams.find((team) => team.id === table.rows[0].teamId)!;
  expect(table.rows[0].cells[rank].value).toBe(1);
  const other = page.teams.find((team) => team.id === table.rows[1].teamId)!;
  await following(other.name);
  const champion = screen.getByRole('region', { name: 'Champion' });
  expect(within(champion).getByRole('link', { name: winner.name })).toBeInTheDocument();
  expect(within(screen.getByRole('region', { name: 'Your team' })).getByText(other.name)).toBeInTheDocument();
  expect(screen.getByRole('heading', { level: 3, name: 'Standings' })).toBeInTheDocument();
  await go('#board');
  expect(await screen.findByRole('heading', { level: 2, name: 'Final results' })).toBeInTheDocument();
  expect(within(screen.getByRole('main')).getByRole('link', { name: winner.name })).toBeInTheDocument();
});

/** Two pools and nothing after them, the way Director sends it: the pools, and one list of final places. */
function twoPools(first: { a: number[]; b: number[] }) {
  const overall = snapshot.standings.find((entry) => entry.scope === 'overall')!;
  const rank = overall.columns.findIndex((column) => column.kind === 'rank');
  const placed = (rows: typeof overall.rows, places: number[]) =>
    rows.map((row, index) => ({
      ...row,
      cells: row.cells.map((cell, at) => (at === rank ? { value: places[index] } : cell)),
    }));
  const pool = (name: string, at: number, rows: typeof overall.rows, places: number[]) => ({
    ...overall,
    id: `standings-0-${at}`,
    title: `Prelims: ${name}`,
    scope: `pool:0-${at}`,
    scopeLabel: `Prelims: ${name}`,
    rows: placed(rows, places),
  });
  const [w, x, y, z] = overall.rows;
  snapshot.final = true;
  snapshot.standings = [
    { ...overall, rows: placed([w, x, y, z], [first.a[0], first.a[1], first.b[0], first.b[1]]) },
    pool('Pool A', 0, [w, x], first.a),
    pool('Pool B', 1, [y, z], first.b),
  ] as typeof snapshot.standings;
  const name = (row: typeof w) => page.teams.find((team) => team.id === row.teamId)!.name;
  return [w, x, y, z].map(name);
}

test('two pools that never met have two winners, and no co-champions', async () => {
  const [w, x, y] = twoPools({ a: [1, 3], b: [1, 3] });
  await following(x);
  const winners = screen.getByRole('region', { name: 'Winners' });
  expect(within(winners).getByRole('link', { name: w }).closest('div')).toHaveTextContent('Pool A');
  expect(within(winners).getByRole('link', { name: y }).closest('div')).toHaveTextContent('Pool B');
  expect(screen.queryByText('Co-champions')).not.toBeInTheDocument();
  await go('#board');
  expect(await screen.findByRole('region', { name: 'Winners' })).toHaveTextContent('Pool B');
});

test('teams of one pool that share first place are co-champions', async () => {
  const [w, x, y] = twoPools({ a: [1, 1], b: [3, 4] });
  await following(y);
  const winners = screen.getByRole('region', { name: 'Co-champions' });
  expect(within(winners).getByRole('link', { name: w })).toBeInTheDocument();
  expect(within(winners).getByRole('link', { name: x })).toBeInTheDocument();
  expect(winners).not.toHaveTextContent('Pool');
});

test('awards show with the final results, and not among the stats', async () => {
  const people = snapshot.statistics.find((table) => table.rows.some((row) => row.playerId))!;
  snapshot.final = true;
  snapshot.statistics.push({
    ...people,
    id: 'awards-players-0',
    title: 'Top JV scorer',
    scope: 'awards',
    scopeLabel: 'Awards',
    rows: people.rows.slice(0, 1),
  });
  const user = await following(ours.name);
  expect(screen.getByRole('heading', { level: 3, name: 'Top JV scorer' })).toBeInTheDocument();
  expect(screen.queryByRole('heading', { level: 3, name: 'Top scorers' })).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Stats' }));
  expect(await screen.findByRole('heading', { level: 2, name: 'Stats' })).toBeInTheDocument();
  expect(screen.queryByText('Top JV scorer')).not.toBeInTheDocument();
});
