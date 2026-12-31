/** The files Director reads teams from, and the ones it writes for other statistics programs. */
import { PLAIN } from '../apps/director-v2/src/setup/rules';
import { unzipSync } from 'fflate';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { ReportView, SideReport, Tag, TeamLine } from '@qbsheet/hub-types';
import { exportSqbsTournamentFile, parseSqbsTournamentFile } from '@qbsheet/tournament-formats';
import { folders, sqbs, webPages } from '../apps/director-v2/src/reports/files';
import { readFile } from '../apps/director-v2/src/setup/readFile';
import { areDivisions, likelyDivision, teamsFrom } from '../apps/director-v2/src/setup/fields';
import { isOld, readAny, readOld } from '../apps/director-v2/src/setup/readOld';

const fixture = (name: string) => readFileSync(`packages/tournament-formats/tests/fixtures/${name}`, 'utf8');

describe('teams from another program', () => {
  it('reads a YellowFruit file: teams in seed order, players, grades, scoring and details', () => {
    const file = JSON.parse(fixture('yft-sample.yft.json'));
    const tournament = file.objects[0];
    const found = readFile('sample.yft', JSON.stringify(file));
    expect(found.kind).toBe('YellowFruit file');
    const seeds = tournament.YfData.seeds.map((s: { $ref: string }) => s.$ref.replace('Team_', ''));
    expect(found.teams.map((t) => t.name)).toEqual(seeds);
    const inFile = tournament.registrations.flatMap((r: { teams: { players: unknown[] }[] }) =>
      r.teams.flatMap((t) => t.players),
    );
    expect(found.teams.flatMap((t) => t.players)).toHaveLength(inFile.length);
    expect(found.teams.every((t) => t.school)).toBe(true);
    expect(found.teams[0].players[0].grade).toMatch(/\d+th/);
    expect(found.rules).toMatchObject({ tossup: 10, power: 15, neg: -5, bonuses: true, bonus_parts: 3 });
    expect(found.games).toBeGreaterThan(0);
  });

  it('reads final places, which teams can share, and ignores a file that leaves one out', () => {
    const file = JSON.parse(fixture('yft-sample.yft.json'));
    const teams = file.objects[0].registrations.flatMap((r: { teams: object[] }) => r.teams);
    file.objects[0].YfData.finalRankingsReady = true;
    const place = (all: number[]) => {
      teams.forEach((t: { ranks?: object[] }, i: number) => (t.ranks = [{ position: all[i] }]));
      const found = readFile('sample.yft', JSON.stringify(file));
      return [...(found.day?.places ?? [])].sort((a, b) => a - b);
    };
    const shared = teams.map((_: object, i: number) => (i < 2 ? i + 1 : 3));
    expect(place(shared)).toEqual(shared);
    expect(place([0, ...shared.slice(1)])).toEqual([]);
  });

  it('keeps a game that both teams forfeited', () => {
    const file = JSON.parse(fixture('yft-sample.yft.json'));
    const phase = file.objects[0].phases[0];
    const match = phase.rounds[0].matches[0];
    for (const side of match.match_teams) side.forfeit_loss = true;
    const before = readFile('sample.yft', fixture('yft-sample.yft.json')).day?.games ?? [];
    const games = readFile('sample.yft', JSON.stringify(file)).day?.games ?? [];
    expect(games).toHaveLength(before.length);
    expect(games.filter((g) => g.outcome === 'both-forfeit')).toHaveLength(1);
  });

  it('reads a YellowFruit file’s schedule and scores', () => {
    const { day, teams, name } = readFile('sample.yft', fixture('yft-sample.yft.json'));
    if (!day) throw new Error('no schedule');
    expect(name).toBe('2025 MEQBA Season Opener - Revised');
    expect(day.stages.map((s) => [s.name, s.rounds])).toEqual([
      ['Prelims', [1, 5]],
      ['Playoffs', [6, 8]],
    ]);
    const [a] = day.stages[0].groups;
    expect(a).toMatchObject({ name: 'Prelim A', tier: 0, legs: 1, carry: false, size: 6 });
    expect(a.advance).toEqual([
      [0, [1, 2, 3]],
      [1, [4, 5, 6]],
    ]);
    expect(day.stages[1].groups.map((g) => [g.tier, g.carry, g.teams.length])).toEqual([
      [0, true, 6],
      [1, true, 6],
    ]);
    expect(day.games).toHaveLength(48);
    const first = day.games[0];
    expect(first.teams.map((i) => teams[i].name)).toEqual(['Hebron Academy', 'Plymouth B']);
    expect(first.points).toEqual([360, 0]);
    // Every sheet adds up once its players and answers are written out in full.
    for (const g of day.games.filter((x) => x.outcome === 'played')) {
      const { match_teams } = g.qbj as {
        match_teams: {
          bonus_points: number;
          bonuses_heard: number;
          match_players: {
            player: { name: string };
            answer_counts: { number: number; answer: { value: number } }[];
          }[];
        }[];
      };
      match_teams.forEach((side, i) => {
        const counts = side.match_players.flatMap((p) => p.answer_counts);
        const tossups = counts.reduce((n, c) => n + c.number * c.answer.value, 0);
        expect(tossups + side.bonus_points).toBe(g.points?.[i]);
        expect(side.bonuses_heard * 30).toBeGreaterThanOrEqual(side.bonus_points);
        expect(side.match_players.every((p) => p.player.name)).toBe(true);
      });
    }
  });

  it('puts a YellowFruit tiebreaker with the round before it, and finals in groups of their own', () => {
    const file = JSON.parse(fixture('yft-sample.yft.json'));
    const [prelims, playoffs] = file.objects[0].phases;
    const game = prelims.rounds[0].matches[0];
    const phase = (kind: string, name: string, number: number, matches: unknown[]) => ({
      name,
      id: `Phase_${name}`,
      YfData: { phaseType: kind },
      rounds: [{ name, YfData: { number }, matches }],
    });
    file.objects[0].phases = [
      prelims,
      phase('Tiebreaker', 'Tiebreaker', 5, [game]),
      playoffs,
      phase('Finals', 'Finals', 9, [game]),
    ];
    const { day } = readFile('sample.yft', JSON.stringify(file));
    expect(day?.stages.map((s) => [s.name, s.rounds])).toEqual([
      ['Prelims', [1, 5]],
      ['Playoffs', [6, 8]],
      ['Finals', [9, 9]],
    ]);
    expect(day?.games.filter((g) => g.tiebreaker)).toMatchObject([{ stage: 0, round: 5 }]);
    expect(day?.stages[2].groups).toMatchObject([{ name: 'Everyone', carry: false, legs: 0 }]);
  });

  it('opens a tournament from the first Director as the same teams, games and box scores', async () => {
    const bytes = new Uint8Array(readFileSync('packages/tournament-formats/tests/fixtures/director-v1.qbst'));
    expect(isOld(bytes)).toBe(true);
    const old = await readOld(bytes);
    // It was made from this file, and then the last round was taken back and one team left.
    const from = readFile('sample.yft', fixture('yft-sample.yft.json'));
    const plain = (x: string[]) => [...x].sort();
    expect(old.name).toBe(from.name);
    expect(plain(old.teams.map((t) => t.name))).toEqual(plain(from.teams.map((t) => t.name)));
    expect(old.teams[0].players.map((p) => p.name)).toEqual(from.teams[0].players.map((p) => p.name));
    expect(old.rules).toEqual(from.rules);
    expect(old.details).toEqual(from.details);
    expect(old.games).toBe(42);
    expect(old.day?.left.map((i) => old.teams[i].name)).toEqual(['Wells']);
    expect(old.day?.stages.map((s) => [s.name, s.rounds, s.groups.map((g) => [g.name, g.carry])])).toEqual(
      from.day?.stages.map((s) => [s.name, s.rounds, s.groups.map((g) => [g.name, g.carry])]),
    );
    const games = ({ day, teams }: typeof old) =>
      (day?.games ?? [])
        .filter((g) => g.points && g.round < 8)
        .map((g) => {
          const box = g.qbj as {
            tossups_read: number;
            match_teams: {
              bonuses_heard: number;
              bonus_points: number;
              match_players: {
                player: { name: string };
                tossups_heard?: number;
                answer_counts: { number: number; answer: { value: number } }[];
              }[];
            }[];
          };
          return JSON.stringify([
            g.round,
            g.teams.map((i) => teams[i].name),
            g.points,
            box.tossups_read,
            box.match_teams.map((side) => [
              // The first Director did not keep which answers came in overtime.
              box.tossups_read === 20 && side.bonuses_heard,
              side.bonus_points,
              side.match_players
                .filter((p) => p.tossups_heard)
                .map((p) => [
                  p.player.name,
                  p.tossups_heard,
                  p.answer_counts.filter((c) => c.number).map((c) => [c.answer.value, c.number]),
                ]),
            ]),
          ]);
        });
    expect(plain(games(old))).toEqual(plain(games(from)));
  });

  it('reads a QBJ file, following its references', () => {
    const found = readFile('sample.qbj', fixture('sample.qbj'));
    expect(found.kind).toBe('QBJ file');
    expect(found.teams).toHaveLength(2);
    expect(found.teams.every((t) => t.players.length > 0)).toBe(true);
    expect(found.rules?.tossup).toBe(10);
  });

  it('reads an SQBS file, taking the grade out of the name', () => {
    const { kind, teams } = readFile('sample.sqbs', fixture('sample.sqbs'));
    expect(kind).toBe('SQBS file');
    expect(teams.map((t) => t.name)).toEqual(['Alpha A', 'Beta A']);
    expect(teams[0].players.map((p) => [p.name, p.grade])).toEqual([
      ['Alice', '12'],
      ['Arun', ''],
    ]);
  });

  it('reads the divisions in an SQBS file, and knows them from pools', async () => {
    const write = async (divisions: string[]) => {
      const made = exportSqbsTournamentFile({
        tournamentName: 'Two Divisions',
        pointValues: [15, 10, -5],
        useBonuses: true,
        divisions,
        teams: ['Alpha', 'Beta', 'Alpha JV', 'Beta JV'].map((name, i) => ({
          name,
          players: ['Ana'],
          divisionIndex: i < 2 ? 0 : 1,
        })),
        games: [],
        packetNames: [],
      });
      if (!made.ok) throw new Error(made.errors[0].message);
      return readAny(new File([made.value.text], 'two.sqbs'));
    };
    const found = await write(['Varsity', 'JV']);
    expect(found.teams.map((t) => t.division)).toEqual(['Varsity', 'Varsity', 'JV', 'JV']);
    expect(areDivisions(found.divisions)).toBe(true);
    const pools = await write(['Pool A', 'Pool B']);
    expect(areDivisions(pools.divisions)).toBe(false);
    expect(teamsFrom(pools.teams, false).every((t) => t.division === null)).toBe(true);
  });

  it('works out who is in which division from names and marks', () => {
    const at = (name: string, tags: Tag[] = [], names = ['Varsity', 'JV']) =>
      likelyDivision({ name, tags }, names);
    expect(at('Greenwood')).toBe(0);
    expect(at('Greenwood JV')).toBe(1);
    expect(at('Greenwood (Junior Varsity)')).toBe(1);
    expect(at('Greenwood B', ['junior-varsity'])).toBe(1);
    expect(at('JVC Academy')).toBe(0);
    expect(at('Lakeside Middle School', [], ['High School', 'Middle School'])).toBe(1);
  });

  it('says what is wrong with a file it cannot use', () => {
    expect(() => readFile('list.csv', 'Team,Player\nAlpha,Ana')).toThrow(/paste the teams instead/);
    expect(() => readFile('half.yft', '{"objects": [')).toThrow(/damaged or incomplete/);
    expect(() => readFile('short.sqbs', '2\n3\nAlpha A\n')).toThrow(/not laid out as expected/);
    expect(() => readFile('empty.qbj', '{"version":"2.1.1","objects":[]}')).toThrow(/no teams/);
  });
});

const line = (team: number, name: string, wins: number, points: number, against: number): TeamLine => ({
  team,
  name,
  tags: [],
  wins,
  losses: 1 - wins,
  ties: 0,
  win_rate: wins,
  points_for: points,
  points_against: against,
  points_per_game: points,
  against_per_game: against,
  per_regulation: points,
  counts: [1, 2, 1],
  heard: 20,
  bonuses_heard: 3,
  bonus_points: 40,
  per_bonus: 13.33,
  bounceback_rate: null,
  lightning_per_game: null,
  parts: [],
});
const side = (team: number, name: string, points: number): SideReport => ({
  team,
  name,
  points,
  counts: [1, 2, 1],
  bonuses_heard: 3,
  bonus_points: points - 30,
  per_bonus: 10,
  bounceback_points: 0,
  bouncebacks_heard: 0,
  lightning: 0,
  parts: [],
  players: [
    { name: 'Ana', heard: 20, counts: [1, 1, 1], points: 20 },
    { name: 'Ben', heard: 10, counts: [0, 1, 0], points: 10 },
  ],
});
const names = ['Alpha <A>', 'Beta'];
const view: ReportView = {
  name: 'Winter Classic',
  details: { date: '2027-01-16', place: 'Greenwood', question_set: '' },
  rules: {
    tossups: 20,
    tossup: 10,
    power: 15,
    super_power: null,
    more: [],
    neg: -5,
    bonuses: true,
    bouncebacks: false,
    bonus_parts: 3,
    bonus_part: 10,
    bonus_total: null,
    overtime: 1,
    overtime_bonuses: false,
    lightning: false,
    players: 4,
    timed: false,
    ...PLAIN,
  },
  values: [15, 10, -5],
  stages: [
    {
      name: 'Prelims',
      stage: 1,
      carries_over: false,
      groups: [
        {
          name: '',
          rows: names.map((name, i) => ({
            rank: i + 1,
            shared: false,
            line: line(i + 1, name, 1 - i, i ? 60 : 70, i ? 70 : 60),
            because: null,
            to: null,
          })),
        },
      ],
    },
  ],
  teams: names.map((name, i) => ({
    rank: i + 1,
    shared: false,
    line: line(i + 1, name, 1 - i, i ? 60 : 70, i ? 70 : 60),
    school: '',
    dropped: false,
    opponents_win_rate: null,
    path: [],
  })),
  players: names.flatMap((team_name, i) =>
    ['Ana', 'Ben'].map((name, k) => ({
      rank: 1,
      shared: false,
      name,
      team: i + 1,
      team_name,
      grade: '',
      tags: [],
      games: k ? 0.5 : 1,
      heard: k ? 10 : 20,
      counts: [1, 1, 1],
      points: 20,
      points_per_game: 20,
      per_regulation: 20,
      share: 0.5,
    })),
  ),
  games: [
    {
      id: 1,
      round: 1,
      tiebreaker: false,
      stage: 'Prelims',
      group: '',
      room: 'Room 1',
      packet: 'Packet 1',
      sides: [side(1, names[0], 70), side(2, names[1], 60)],
      winner: 0,
      forfeit: false,
      tossups: 20,
      overtime: false,
      notes: '',
      moderator: '',
      scorekeeper: '',
      detailed: true,
    },
  ],
  rounds: [],
  overall: null,
  packets: [],
  bests: [],
  swaps: [],
  typed: 0,
  finished: true,
  parts: [],
  tie_order: [],
  sections: [],
  awards: {
    settings: { teams: 3, players: 5, least_heard: 50, first_part: false },
    part: null,
    teams: [],
    players: [],
  },
};

describe('reports for another program', () => {
  it('writes an SQBS file that reads back the same', async () => {
    const read = parseSqbsTournamentFile(await sqbs(view));
    if (!read.ok) throw new Error(read.errors[0].message);
    const [game] = read.value.games;
    expect(read.value.teams.map((t) => t.name)).toEqual(names);
    expect([game.left.score, game.right.score]).toEqual([70, 60]);
    expect(game.left.players.map((p) => p.gamesPlayed)).toEqual([1, 0.5]);
    // And Director can take its own file back in.
    expect(readFile('out.sqbs', await sqbs(view)).teams.map((t) => t.players.length)).toEqual([2, 2]);
  });

  it('leaves a double forfeit out of SQBS, which has no such result, instead of giving somebody a win', async () => {
    const [game] = view.games;
    const none = { ...game, id: 2, winner: null, forfeit: true, detailed: false };
    const read = parseSqbsTournamentFile(await sqbs({ ...view, games: [game, none] }));
    if (!read.ok) throw new Error(read.errors[0].message);
    expect(read.value.games).toHaveLength(1);
  });

  it('writes web pages as a zip', async () => {
    const zip = await webPages([{ division: null, view }]);
    const bytes = new TextDecoder('latin1').decode(zip);
    expect(bytes.startsWith('PK')).toBe(true);
    for (const page of ['index.html', 'individuals.html', 'scoreboard.html']) expect(bytes).toContain(page);
  });

  it('gives each division a folder, and leads to them all from the first page', async () => {
    const both = ['Varsity', 'Middle School'].map((name, id) => ({
      division: { id, name },
      view: { ...view, name: `${view.name}, ${name}` },
    }));
    const files = unzipSync(await webPages(both));
    expect(Object.keys(files)).toEqual(
      expect.arrayContaining(['index.html', 'varsity/index.html', 'middle-school/scoreboard.html']),
    );
    const read = (name: string) => new TextDecoder().decode(files[name]);
    expect(read('index.html')).toContain('href="middle-school/index.html"');
    expect(read('index.html')).toContain(`<h1>${view.name}</h1>`);
    expect(read('varsity/index.html')).toContain('href="../middle-school/index.html"');
  });

  it('never gives two divisions the same folder', () => {
    expect(folders(['Varsity', 'Varsity!', 'Varsity 2', '???'])).toEqual([
      'varsity',
      'varsity-2',
      'varsity-2-2',
      'division-4',
    ]);
  });

  it('does not call the awards for every game awards for the prelims', async () => {
    const top = (name: string) => ({ ...view.awards, teams: [{ title: name, rows: [] }] });
    const prelims = {
      name: 'Prelims',
      stages: ['Prelims'],
      teams: view.teams,
      players: view.players,
      packets: [],
    };
    const day = { ...view, awards: top('Top teams'), sections: [prelims] } as unknown as ReportView;
    const files = unzipSync(await webPages([{ division: null, view: day }], 'Prelims'));
    const read = (name: string) => new TextDecoder().decode(files[name]);
    expect(read('individuals.html')).toContain('Prelims');
    expect(read('awards.html')).toContain('Top teams');
    expect(read('awards.html')).not.toContain('Prelims');
  });
});
