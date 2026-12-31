/** Two divisions on one page: each with its own games, tables and winner, and never mixed up. */
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { QbliveSnapshot } from '@qbsheet/qblive-protocol';
import fixture from '@qbsheet/qblive-protocol/fixtures/snapshot-divisions.json';
import oneField from '@qbsheet/qblive-protocol/fixtures/snapshot-default.json';
import manifest from '@qbsheet/qblive-protocol/fixtures/manifest.json';
import App from '../src/App';
import Board from '../src/views/Board';
import { champions, fieldOf, fieldsOf, withDivisions } from '../src/state/derive';

let snapshot: QbliveSnapshot;
const names = () => screen.getByRole('group', { name: 'Division' });
const pressed = () => within(names()).getByRole('button', { pressed: true }).textContent;

beforeEach(() => {
  snapshot = structuredClone(fixture) as unknown as QbliveSnapshot;
  window.history.replaceState({}, '', '/t/bcdfghjkmnpqrstvwxyz?b=https%3A%2F%2Fbackend.example&v=1');
  window.localStorage.clear();
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) =>
      Response.json(
        String(input).endsWith('/manifest')
          ? {
              ...manifest,
              revision: snapshot.revision,
              capabilities: { ...manifest.capabilities, stream: false },
            }
          : snapshot,
      ),
    ),
  );
});
afterEach(() => vi.unstubAllGlobals());

/** Follow this team, or none. */
async function open(team: string | null) {
  const user = userEvent.setup();
  render(<App />);
  await user.click(
    await screen.findByRole('button', { name: team ? new RegExp(`^${team}`) : 'See the whole tournament' }),
  );
  return user;
}

/** Everybody has played, and Director has said so. */
function finish() {
  snapshot = structuredClone(snapshot);
  snapshot.final = true;
  snapshot.standings = snapshot.tournament.divisions!.flatMap(({ id, name }) => {
    const overall = snapshot.statistics.find((table) => table.divisionId === id)!;
    const last = { ...overall, id: `${id}/standings-final`, scopeLabel: `${name}: Final` };
    return [last, ...snapshot.standings.filter((table) => table.divisionId === id)];
  });
}

test('one division reads as a tournament of its own', () => {
  const jv = fieldOf(snapshot, 'division-2');
  expect(jv.teams.map((team) => team.name)).toEqual(['Ellis', 'Flynn', 'Grant', 'Hayes']);
  expect([jv.schedule.length, jv.results.length, jv.liveGames.length]).toEqual([4, 2, 2]);
  expect(jv.standings.map((table) => [table.scope, table.scopeLabel])).toEqual([
    ['pool:0-0', 'Prelims: Pool A'],
    ['pool:0-1', 'Prelims: Pool B'],
  ]);
  expect(jv.statistics.map((table) => table.scope)).toEqual(['overall']);
  expect(jv.schedule[0].poolName).toBe('Pool A');
  expect(fieldOf(snapshot, 'division-1').schedule[0].poolName).toBeNull();
  expect(fieldOf(jv, 'division-1')).toBe(jv);
  const alone = oneField as unknown as QbliveSnapshot;
  expect(fieldsOf(alone)).toEqual([{ division: null, field: alone }]);
});

test('Standings, Stats and Schedule start on the followed team’s division, and switch', async () => {
  const user = await open('Grant');
  expect(screen.getByText('JV')).toBeInTheDocument();
  expect(screen.getByText('1st of 2 in Prelims: Pool B')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Standings' }));
  expect(pressed()).toBe('JV');
  expect(screen.getByRole('table')).toHaveTextContent('Grant');
  await user.click(within(names()).getByRole('button', { name: 'Varsity' }));
  expect(screen.getByRole('table')).toHaveTextContent('Adams');
  expect(screen.queryByText('Grant')).toBeNull();

  // The switch stays where it was put.
  await user.click(screen.getByRole('button', { name: 'Stats' }));
  expect(pressed()).toBe('Varsity');
  expect(screen.getByRole('table')).toHaveTextContent('Adams');

  // A team's own day needs no switch. The list of every game does.
  await user.click(screen.getByRole('button', { name: 'Schedule' }));
  expect(screen.queryByRole('group', { name: 'Division' })).toBeNull();
  await user.click(screen.getByRole('button', { name: 'All games' }));
  expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual([
    'Round 1',
    'Round 2',
  ]);
  await user.click(within(names()).getByRole('button', { name: 'JV' }));
  expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual([
    'Round 1 · Pool A',
    'Round 1 · Pool B',
    'Round 2 · Pool A',
    'Round 2 · Pool B',
  ]);
});

test('games of both divisions side by side say which one they are in, and so does a game’s page', async () => {
  const user = await open(null);
  const playing = within(screen.getByRole('region', { name: 'Playing now' })).getAllByRole('listitem');
  expect(playing.map((item) => /Varsity|JV/.exec(item.textContent!)?.[0])).toEqual([
    'Varsity',
    'Varsity',
    'JV',
    'JV',
  ]);
  await user.click(within(playing[2]).getByRole('link'));
  expect(await screen.findByRole('heading', { level: 2, name: 'Round 2 · JV: Pool A' })).toBeInTheDocument();
});

test('each division has a champion, with the followed team’s first', async () => {
  finish();
  await open('Hayes');
  const won = screen.getAllByRole('region', { name: /champion$/i });
  expect(won.map((one) => one.textContent)).toEqual(['JV championEllis1–0', 'Varsity championAdams1–0']);
  expect(screen.getByRole('region', { name: 'Your team' })).toHaveTextContent('HayesJV · 0–1');
  expect(pressed()).toBe('JV');
  expect(screen.getByRole('region', { name: 'Standings' })).toHaveTextContent('Ellis');
  expect(screen.queryByText('Baker')).toBeNull();
  expect(champions(fieldOf(snapshot, 'division-1')).map((one) => one.teamId)).toEqual(['team-1']);
});

test('every slide on a projector says which division it is', async () => {
  const slides = async () => {
    const user = userEvent.setup();
    render(<Board snapshot={snapshot} now={new Date()} live onLeave={() => undefined} />);
    const count = Number(/of (\d+)/.exec(screen.getByText(/^\d+ of \d+$/).textContent!)![1]);
    const titles = [];
    for (let i = 0; i < count; i += 1) {
      titles.push(screen.getByRole('heading', { level: 2 }).textContent);
      await user.click(screen.getByRole('button', { name: 'Next' }));
    }
    cleanup();
    return titles;
  };
  expect(await slides()).toEqual([
    'Varsity: Round 2, playing now',
    'JV: Round 2, playing now',
    'Varsity: Round 1 results',
    'JV: Round 1 results',
    'Varsity: Standings: Prelims',
    'JV: Standings: Prelims: Pool A',
    'JV: Standings: Prelims: Pool B',
  ]);
  finish();
  expect(await slides()).toEqual(['Final results', 'Varsity: Standings: Final', 'JV: Standings: Final']);
});

/** What a service from before release 4 makes of it: it keeps only the fields it knows. */
function olderService() {
  delete snapshot.tournament.divisions;
  snapshot.teams = snapshot.teams.map(({ divisionId: _, ...team }) => team);
  for (const section of ['standings', 'statistics'] as const)
    snapshot[section] = snapshot[section].map(({ divisionId: _, ...table }) => table);
}

test('divisions are found again on a page from an older service, and each has its champion', async () => {
  finish();
  const [names, teams] = [snapshot.tournament.divisions, snapshot.teams];
  olderService();
  const back = withDivisions(snapshot);
  expect(back.tournament.divisions).toEqual(names);
  expect(back.teams).toEqual(teams);
  await open('Hayes');
  const won = screen.getAllByRole('region', { name: /champion$/i });
  expect(won.map((one) => one.textContent)).toEqual(['JV championEllis1–0', 'Varsity championAdams1–0']);
  expect(screen.getByRole('region', { name: 'Standings' })).toHaveTextContent('Ellis');
});

test('a division’s name can have a colon, and a page without divisions is left alone', () => {
  const [varsity] = snapshot.tournament.divisions!;
  const renamed = (label: string) => label.replace(/^Varsity: /, 'Upper: A: ');
  for (const section of ['standings', 'statistics'] as const)
    snapshot[section] = snapshot[section].map((table) => ({
      ...table,
      scopeLabel: renamed(table.scopeLabel!),
    }));
  olderService();
  expect(withDivisions(snapshot).tournament.divisions![0]).toEqual({ id: varsity.id, name: 'Upper: A' });
  const alone = oneField as unknown as QbliveSnapshot;
  expect(withDivisions(alone)).toBe(alone);
});
