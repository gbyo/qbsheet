/** The page with what Director really sends: a table for each pool, no overall table, and no time for any result. */
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { QbliveScheduledGame, QbliveSnapshot } from '@qbsheet/qblive-protocol';
import defaultSnapshot from '@qbsheet/qblive-protocol/fixtures/snapshot-default.json';
import manifest from '@qbsheet/qblive-protocol/fixtures/manifest.json';
import App from '../src/App';
import { dayOfTeam, placementForTeam } from '../src/state/derive';
import { formatDate, ordinal } from '../src/state/format';

const team = (n: number) => `team-${n}`;
const game = (round: number, room: number, a: number, b: number, state: QbliveScheduledGame['state']) => ({
  id: `game-${round}-${room}`,
  roundId: `round-${round}`,
  roundName: `Round ${round}`,
  roundNumber: round,
  sequence: round * 2,
  phaseId: null,
  phaseName: null,
  poolId: null,
  poolName: null,
  teamIds: [team(a), team(b)],
  roomId: null,
  scheduledStart: null,
  state,
});
const result = (round: number, room: number, scores: [number, number][]) => ({
  gameId: `game-${round}-${room}`,
  roundId: `round-${round}`,
  scores: scores.map(([n, score]) => ({ teamId: team(n), score })),
  outcome: 'played' as const,
  acceptedAt: null,
});
const pool = (name: string, teams: number[]) => ({
  id: name,
  title: name,
  scope: `pool:${name}`,
  scopeLabel: name,
  columns: [
    { id: 'rank', label: '#', kind: 'rank' as const },
    { id: 'team', label: 'Team', kind: 'team' as const },
    { id: 'record', label: 'W–L', kind: 'record' as const },
  ],
  rows: teams.map((n, i) => ({
    id: team(n),
    teamId: team(n),
    cells: [{ value: i + 1 }, { value: `School ${n}`, entityId: team(n) }, { value: `${2 - i}–${i}` }],
  })),
});
function day(): QbliveSnapshot {
  return {
    ...(structuredClone(defaultSnapshot) as unknown as QbliveSnapshot),
    teams: [1, 2, 3, 4].map((n) => ({ id: team(n), name: `School ${n}`, organization: null, seed: null })),
    schedule: [
      game(1, 1, 1, 2, 'final'),
      game(1, 2, 3, 4, 'final'),
      game(2, 1, 3, 1, 'final'),
      game(2, 2, 4, 2, 'final'),
      game(3, 1, 1, 4, 'live'),
      game(3, 2, 2, 3, 'live'),
    ],
    results: [
      result(1, 1, [
        [1, 300],
        [2, 200],
      ]),
      result(1, 2, [
        [3, 150],
        [4, 150],
      ]),
      result(2, 1, [
        [3, 90],
        [1, 410],
      ]),
      result(2, 2, [
        [4, 220],
        [2, 210],
      ]),
    ],
    liveGames: [
      {
        gameId: 'game-3-1',
        roundId: 'round-3',
        teamIds: [team(1), team(4)],
        roomId: null,
        scores: [
          { teamId: team(1), score: 35 },
          { teamId: team(4), score: 60 },
        ],
        tossupsRead: 7,
      },
    ],
    standings: [pool('Pool A', [1, 2]), pool('Pool B', [4, 3])],
    statistics: [],
    announcements: [],
    timeline: [],
  };
}

beforeEach(() => {
  window.history.replaceState({}, '', '/t/bcdfghjkmnpqrstvwxyz?b=https%3A%2F%2Fbackend.example&v=1');
  window.localStorage.clear();
  const snapshot = day();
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

async function open(name: string) {
  const user = userEvent.setup();
  const page = render(<App />);
  await user.click(await screen.findByRole('button', { name }));
  return { user, page };
}

test('anyone can see every game without picking a team, and that is remembered', async () => {
  const { page } = await open('See the whole tournament');
  const playing = within(screen.getByRole('region', { name: 'Playing now' })).getAllByRole('listitem');
  expect(playing.map((item) => item.textContent)).toEqual([
    'School 135School 460PlayingRound 3 · Tossup 7',
    'School 2School 3Game in progressRound 3',
  ]);
  expect(screen.getByRole('region', { name: 'Round 2 results' })).toHaveTextContent('410');
  expect(document.title).toBe('Saturday Invitational · QBSheet Live');

  page.unmount();
  const user = userEvent.setup();
  render(<App />);
  await user.click(await screen.findByRole('button', { name: 'Follow a team' }));
  await user.click(screen.getByRole('button', { name: 'School 3' }));
  expect(screen.getByRole('heading', { level: 2, name: 'School 3' })).toBeInTheDocument();
});

test('a team in the second pool has its own place, record and results, newest first', async () => {
  const { user } = await open('School 3');
  expect(screen.getByText('2nd of 2 in Pool B')).toBeInTheDocument();
  expect(screen.getByText('1–1')).toBeInTheDocument();
  const results = screen.getByRole('region', { name: 'Results' });
  expect(results).toHaveTextContent('LSchool 1Round 290–410TSchool 4Round 1150–150');
  await user.click(screen.getByRole('button', { name: 'Standings' }));
  expect(screen.getByRole('region', { name: 'Pool B, Pool B' })).toBeInTheDocument();
});

test('there is no Stats section when no stats are published', async () => {
  await open('School 1');
  expect(screen.queryByRole('button', { name: 'Stats' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Updates' })).toBeInTheDocument();
});

test('a team that is in no table has no place', () => {
  expect(placementForTeam(day(), 'team-9')).toBeNull();
});

test('lunch goes between rounds only when its place in the day is known', () => {
  const snapshot = day();
  const lunch = {
    id: 'break-2',
    type: 'lunch' as const,
    title: 'Lunch',
    description: null,
    sequence: 5 as number | null,
    scheduledStart: null,
    scheduledEnd: null,
    teamIds: [],
    roomId: null,
    location: null,
  };
  const order = () => dayOfTeam(snapshot, team(1)).map((entry) => (entry.game ?? entry.event).id);
  snapshot.timeline = [lunch];
  expect(order()).toEqual(['game-1-1', 'game-2-1', 'break-2', 'game-3-1']);
  snapshot.timeline = [{ ...lunch, sequence: null }];
  expect(order()).toEqual(['break-2', 'game-1-1', 'game-2-1', 'game-3-1']);
});

test('dates and places are worded properly', () => {
  expect([1, 2, 3, 4, 11, 12, 13, 21, 102, 111].map(ordinal)).toEqual(
    '1st 2nd 3rd 4th 11th 12th 13th 21st 102nd 111th'.split(' '),
  );
  expect(formatDate('2026-07-04')).toMatch(/4/);
  expect(formatDate(null)).toBeNull();
});
