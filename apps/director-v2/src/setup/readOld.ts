/**
 * A tournament saved by the first Director: a zip with everything in it. It is written out in the shape
 * YellowFruit and QBJ files have, and then read like one of those. The file itself is not changed.
 */
import type { DirectorTournament, GameRecord } from '@qbsheet/tournament-formats';
import type { Node } from './nodes';
import { readFile, readTree, withDivisions, type Found } from './readFile';

/** The newer Director's own files have the same extension, but they are databases and not zips. */
export const isOld = (bytes: Uint8Array) => bytes[0] === 0x50 && bytes[1] === 0x4b;

/** Whatever file was chosen, from another program or from the first Director. */
export async function readAny(file: File): Promise<Found> {
  const start = new Uint8Array(await file.slice(0, 2).arrayBuffer());
  if (isOld(start)) return readOld(new Uint8Array(await file.arrayBuffer()));
  if (/\.qbst$/i.test(file.name)) throw new Error('Open this file from the list of tournaments.');
  const source = await file.text();
  return withDivisions(readFile(file.name, source), source);
}

export async function readOld(bytes: Uint8Array): Promise<Found> {
  const { importDirectorArchive } = await import('@qbsheet/tournament-formats');
  const report = importDirectorArchive(bytes);
  if (!report.ok) throw new Error('This file is damaged or incomplete, so it could not be read.');
  const { tournament: data } = report.value;
  const found = readTree({ objects: [tree(data)] });
  const left = new Set(data.teams.filter((t) => t.status === 'dropped').map((t) => t.name));
  return {
    ...found,
    kind: 'QBSheet Director file',
    day: found.day && {
      ...found.day,
      left: found.teams.flatMap((t, i) => (left.has(t.name) ? [i] : [])),
    },
  };
}

/** What superpowers, powers, other answers and negs are worth. It could count powers its rules left out. */
function worth(data: DirectorTournament): number[] {
  const types = Array.isArray(data.rules?.answer_types) ? (data.rules.answer_types as Node[]) : [];
  const value = (label: string) => types.find((t) => t.label === label)?.value as number | undefined;
  const power = value('Power') ?? 15;
  return [value('Superpower') ?? power, power, value('Correct') ?? 10, value('Neg') ?? -5];
}

/** The scoring, with every kind of answer that was counted in a game. */
function rules(data: DirectorTournament): Node {
  const values = worth(data);
  const players = data.games.filter(counted).flatMap((g) => g.result?.players ?? []);
  const used = [
    players.some((p) => p.superpowers),
    players.some((p) => p.powers),
    true,
    players.some((p) => p.negs),
  ];
  const listed = Array.isArray(data.rules?.answer_types) ? (data.rules.answer_types as Node[]) : [];
  const all = new Set([...listed.map((t) => number(t.value)), ...values.filter((_, i) => used[i])]);
  return {
    ...data.rules,
    answer_types: [...all].map((value) => ({ value })),
    YfData: { timed: data.tournament.extensions?.timed === true },
  };
}

const ref = (id: string) => ({ $ref: id });
const number = (x: unknown) => (typeof x === 'number' ? x : 0);

function tree(data: DirectorTournament): Node {
  const { tournament } = data;
  const playing = new Set(data.scheduledGames.flatMap((g) => g.teamIds));
  // A team on the waiting list is not in the tournament yet.
  const teams = data.teams
    .filter((t) => t.status !== 'late' || playing.has(t.id))
    .sort((a, b) => (a.seed ?? Infinity) - (b.seed ?? Infinity));
  const school = new Map(data.organizations.map((o) => [o.id, o.name]));
  const place = tournament.extensions?.finalPlacement as { order?: string[] } | undefined;
  const has = (list: unknown, mark: string) => Array.isArray(list) && list.includes(mark);
  return {
    type: 'Tournament',
    name: tournament.name,
    start_date: tournament.date ?? '',
    tournament_site: { name: tournament.location ?? '' },
    question_set: tournament.questionSet ?? '',
    scoring_rules: rules(data),
    YfData: { seeds: teams.map((t) => ref(t.id)) },
    registrations: teams.map((t) => {
      const marks = t.extensions?.classifications;
      const listed = place?.order?.indexOf(t.id) ?? -1;
      return {
        name: (t.organizationId && school.get(t.organizationId)) || t.name,
        teams: [
          {
            id: t.id,
            name: t.name,
            YfData: {
              isSmallSchool: has(marks, 'small-school'),
              isJV: has(marks, 'junior-varsity'),
              isUG: has(marks, 'undergraduate'),
              isD2: has(marks, 'division-2'),
            },
            ranks: listed < 0 ? [] : [{ position: listed + 1 }],
            players: (t.players ?? data.players.filter((p) => t.playerIds?.includes(p.id))).map((p) => ({
              id: p.id,
              name: p.name,
              grade: p.grade ?? '',
              YfData: {
                isUG: p.extensions?.undergraduateEligible === true,
                isD2: p.extensions?.divisionTwoEligible === true,
              },
            })),
          },
        ],
      };
    }),
    phases: [...data.phases]
      .filter((p) => p.extensions?.archived !== true)
      .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
      .map((phase) => stage(phase, data)),
  };
}

function stage(phase: DirectorTournament['phases'][number], data: DirectorTournament): Node {
  const names = new Map([...data.rooms, ...data.packets].map((x) => [x.id, x.name]));
  const rounds = data.rounds
    .filter((r) => r.phaseId === phase.id && r.status !== 'cancelled')
    .sort((a, b) => (a.number ?? 0) - (b.number ?? 0));
  const carry = phase.carryovers?.enabled === true;
  return {
    id: phase.id,
    name: phase.name,
    YfData: { phaseType: phase.kind === 'final' ? 'Finals' : phase.kind },
    pools: data.pools
      .filter((p) => p.phaseId === phase.id && p.extensions?.archived !== true)
      .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
      .map((pool, i) => ({
        name: pool.name,
        // Playoff brackets are listed from the top down. Preliminary pools are all equal.
        position: phase.kind === 'preliminary' ? 1 : i + 1,
        pool_teams: (pool.teamIds ?? []).map((id) => ({ team: ref(id) })),
        YfData: { size: pool.teamIds?.length ?? 0, hasCarryover: carry },
      })),
    rounds: rounds.map((r) => ({
      name: r.name,
      number: r.number ?? 0,
      packets: (r.packetIds ?? []).map((id) => ({ name: names.get(id) ?? '' })),
      matches: data.scheduledGames
        .filter((g) => g.roundId === r.id && !g.bye && g.status !== 'cancelled')
        .filter((g) => g.teamIds.every(Boolean))
        .map((g) => {
          const scored = data.games.find((x) => x.scheduledGameId === g.id && counted(x));
          return {
            location: (g.roomId && names.get(g.roomId)) || '',
            match_teams: g.teamIds.map((id) => side(id ?? '', scored, data)),
            ...details(scored),
          };
        }),
    })),
  };
}

/** A score the director never accepted is left for them to enter. */
const counted = (g: GameRecord) => g.status === 'accepted' || g.status === 'forfeit';

function details(game: GameRecord | undefined): Node {
  const r = game?.result;
  return {
    tossups_read: r?.tossupsRead,
    overtime_tossups_read: r?.overtimeTossupsRead,
    moderator: r?.moderator,
    scorekeeper: r?.scorekeeper,
    notes: r?.notes,
  };
}

function side(team: string, game: GameRecord | undefined, data: DirectorTournament): Node {
  const mine = game?.result?.teams.find((t) => t.teamId === team);
  if (!mine) return { team: ref(team) };
  const values = worth(data);
  return {
    team: ref(team),
    points: number(mine.points),
    forfeit_loss: mine.forfeitLoss === true,
    bonus_points: mine.bonusPoints,
    // It wrote 0 when it did not know.
    bonuses_heard: mine.bonusesHeard || undefined,
    bonus_bounceback_points: mine.bonusBouncebackPoints ?? 0,
    lightning_points: mine.lightningPoints ?? 0,
    match_players: (game?.result?.players ?? [])
      .filter((p) => p.teamId === team)
      .map((p) => ({
        player: ref(p.playerId),
        tossups_heard: p.tossupsHeard ?? game?.result?.tossupsRead ?? 0,
        answer_counts: [p.superpowers, p.powers, p.gets, p.negs]
          .map((n, i) => ({ number: n ?? 0, answer_type: { value: values[i] } }))
          .filter((c) => c.number > 0),
      })),
  };
}
