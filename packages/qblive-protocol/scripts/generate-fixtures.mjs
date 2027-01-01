/**
 * Generate the language-neutral QBLive fixtures.
 *
 * The fixtures are produced by the real projection from the real privacy fixture, so they are a
 * genuine snapshot rather than a hand-written approximation that could drift from what Director
 * actually publishes. TypeScript tests, the Cloudflare backend tests, the conformance suite and the
 * Swift test target all read these same files: that shared input is what keeps the three
 * implementations of the protocol from disagreeing.
 *
 * Run with `npm run fixtures --workspace=@qbsheet/qblive-protocol`.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { defaultLivePublicationSettings, closedLivePublicationSettings } from '@qbsheet/tournament-domain';
import { projectLiveSnapshot } from '@qbsheet/qblive-projection';
import { privacyFixture } from '@qbsheet/qblive-projection/fixture';

const here = dirname(fileURLToPath(import.meta.url));
const out = resolve(here, '..', 'fixtures');
mkdirSync(out, { recursive: true });

const capabilities = { snapshot: true, events: true, stream: true, applePush: false };
const generatedAt = new Date('2026-09-05T14:30:00.000Z');
const publicationId = 'bcdfghjkmnpqrstvwxyz';

function write(name, value) {
  writeFileSync(resolve(out, name), `${JSON.stringify(value, null, 2)}\n`);
  console.log(`wrote fixtures/${name}`);
}

const defaults = projectLiveSnapshot({
  state: privacyFixture(),
  settings: { ...defaultLivePublicationSettings(), enabled: true },
  publicationId,
  revision: 41,
  generatedAt,
  capabilities,
});
write('snapshot-default.json', defaults);

write(
  'snapshot-maximal.json',
  projectLiveSnapshot({
    state: privacyFixture(),
    settings: {
      ...defaultLivePublicationSettings(),
      enabled: true,
      playerNames: true,
      playerStatistics: true,
      liveScores: true,
      liveProgress: true,
    },
    publicationId,
    revision: 42,
    generatedAt,
    capabilities,
  }),
);

write(
  'snapshot-minimal.json',
  projectLiveSnapshot({
    state: privacyFixture(),
    settings: { ...closedLivePublicationSettings(), enabled: true, teamNames: true },
    publicationId,
    revision: 43,
    generatedAt,
    capabilities: { snapshot: true, events: false, stream: false, applePush: false },
  }),
);

write('manifest.json', {
  protocolVersion: 1,
  publicationId,
  revision: 41,
  generatedAt: generatedAt.toISOString(),
  tournament: defaults.tournament,
  capabilities,
  endpoints: {
    snapshot: `/qblive/v1/tournaments/${publicationId}/snapshot`,
    events: `/qblive/v1/tournaments/${publicationId}/events`,
    stream: `/qblive/v1/tournaments/${publicationId}/stream`,
  },
  final: false,
});

write('events.json', {
  protocolVersion: 1,
  publicationId,
  currentRevision: 43,
  resyncRequired: false,
  events: [
    {
      revision: 42,
      generatedAt: '2026-09-05T14:30:05.000Z',
      sections: { liveGames: defaults.liveGames },
    },
    {
      revision: 43,
      generatedAt: '2026-09-05T14:30:20.000Z',
      sections: { results: defaults.results, standings: defaults.standings },
    },
  ],
});

/** The projection makes no box scores, so this one is written out: Director's, with players published. */
const table = (id, title, columns, rows) => ({ id, title, scope: 'overall', columns, rows });
const column = (id, label, kind) => ({ id, label, kind });
write('game.json', {
  gameId: 'game-1',
  tossups: 20,
  overtime: false,
  tables: [
    table(
      'teams',
      'Teams',
      [column('team', 'Team', 'team'), column('points', 'Pts', 'score'), column('ppb', 'PPB', 'decimal')],
      [
        {
          id: 'team-1',
          teamId: 'team-1',
          cells: [
            { value: 'Ninety Six A', entityId: 'team-1' },
            { value: 210 },
            { value: 16.25, display: '16.25' },
          ],
        },
        {
          id: 'team-2',
          teamId: 'team-2',
          cells: [{ value: 'Dorman B', entityId: 'team-2' }, { value: 0 }, { value: null, display: '–' }],
        },
      ],
    ),
    table(
      'players-0',
      'Ninety Six A',
      [column('player', 'Player', 'player'), column('value-10', '10', 'integer')],
      [
        {
          id: 'player-1',
          playerId: 'player-1',
          teamId: 'team-1',
          cells: [{ value: 'Dana Cruz', entityId: 'player-1' }, { value: 8 }],
        },
      ],
    ),
  ],
});

/**
 * Varsity and JV on the same day, as Director publishes them. The projection knows one field, so this is written out.
 * Round 2 is being played. Both divisions have a Pool A, and Varsity has nothing else.
 */
const divisions = [
  { id: 'division-1', name: 'Varsity', schools: ['Adams', 'Baker', 'Clark', 'Dixon'], pools: ['Pool A'] },
  {
    id: 'division-2',
    name: 'JV',
    schools: ['Ellis', 'Flynn', 'Grant', 'Hayes'],
    pools: ['Pool A', 'Pool B'],
  },
];
const both = divisions.map(({ id, name, schools, pools }, d) => {
  const teams = schools.map((school, i) => ({
    id: `team-${d * 4 + i + 1}`,
    name: school,
    organization: school,
    seed: null,
    divisionId: id,
  }));
  // Pool A is the first two teams, unless there is only one pool.
  const poolOf = (i) => Math.floor((i * pools.length) / teams.length);
  const games = [
    [1, 0, 1],
    [1, 2, 3],
    [2, 1, 0],
    [2, 3, 2],
  ].map(([round, a, b], i) => ({
    id: `game-${d * 4 + i + 1}`,
    roundId: `round-${round}`,
    roundName: `Round ${round}`,
    roundNumber: round,
    sequence: round * 2,
    phaseId: `stage-${d + 1}`,
    phaseName: 'Prelims',
    poolId: pools.length > 1 ? `stage-${d + 1}-${poolOf(a)}` : id,
    poolName: pools.length > 1 ? `${name}: ${pools[poolOf(a)]}` : name,
    teamIds: [teams[a].id, teams[b].id],
    roomId: `room-${d * 2 + (i % 2) + 1}`,
    scheduledStart: null,
    state: round === 1 ? 'final' : 'live',
  }));
  const scores = ({ teamIds }, points) => teamIds.map((teamId, i) => ({ teamId, score: points[i] }));
  // Whoever is first in a game won it.
  const standing = (team, i) => ({ team, won: i % 2 === 0, points: i % 2 === 0 ? 300 - i : 100 + i });
  const placed = (list) =>
    list
      .sort((x, y) => y.points - x.points)
      .map(({ team, won, points }, i) => ({
        id: team.id,
        teamId: team.id,
        cells: [
          { value: i + 1 },
          { value: team.name, entityId: team.id },
          { value: won ? '1–0' : '0–1' },
          { value: points, display: `${points}.0` },
        ],
      }));
  const about = (what, title, scope, label, list) => ({
    id: `${id}/${what}`,
    title,
    scope: `${id}/${scope}`,
    scopeLabel: `${name}: ${label}`,
    divisionId: id,
    columns: [
      column('rank', '#', 'rank'),
      column('team', 'Team', 'team'),
      column('record', 'W–L', 'record'),
      column('ppg', 'PPG', 'decimal'),
    ],
    rows: placed(list),
  });
  const list = teams.map(standing);
  return {
    teams,
    schedule: games,
    results: games.slice(0, 2).map((game, i) => ({
      gameId: game.id,
      roundId: game.roundId,
      scores: scores(game, [300 - i * 2, 101 + i * 2]),
      outcome: 'played',
      acceptedAt: null,
    })),
    liveGames: games.slice(2).map((game, i) => ({
      gameId: game.id,
      roundId: game.roundId,
      teamIds: game.teamIds,
      roomId: game.roomId,
      scores: scores(game, [40 + i * 10, 25]),
      tossupsRead: 6,
    })),
    standings: pools.map((pool, p) => {
      const title = pools.length > 1 ? `Prelims: ${pool}` : 'Prelims';
      return about(
        `standings-0-${p}`,
        title,
        `pool:0-${p}`,
        title,
        list.filter((_, i) => poolOf(i) === p),
      );
    }),
    statistics: [about('teams-overall', 'Teams', 'overall', 'Overall', list)],
  };
});
const all = (section) => both.flatMap((one) => one[section]);
write('snapshot-divisions.json', {
  protocolVersion: 1,
  publicationId,
  revision: 44,
  generatedAt: generatedAt.toISOString(),
  capabilities,
  final: false,
  tournament: { ...defaults.tournament, divisions: divisions.map(({ id, name }) => ({ id, name })) },
  teams: all('teams'),
  rooms: [1, 2, 3, 4].map((n) => ({ id: `room-${n}`, name: `Room ${n}`, building: null, directions: null })),
  timeline: [],
  schedule: all('schedule'),
  results: all('results'),
  liveGames: all('liveGames'),
  standings: all('standings'),
  statistics: all('statistics'),
  announcements: [],
});

write('error.json', { error: 'conflict', message: 'The publication has moved on.', currentRevision: 44 });
