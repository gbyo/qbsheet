/**
 * The schedule and results in another program's file, for a tournament that starts with them.
 * YellowFruit and QBJ files share this shape. Teams are given by their place in the list.
 */
import type { NewDay, NewGame, NewGroup, NewStage, Outcome } from '@qbsheet/hub-types';
import { many, node, text, type Node } from './nodes';

interface Phase {
  record: Node;
  id: string;
  kind: string;
  rounds: { record: Node; number: number; matches: Node[] }[];
}

/** Ways to look things up in the file. */
interface Look {
  /** A team's place in the list, or -1. */
  team: (x: unknown) => number;
  /** The record itself, wherever it is in the file. */
  at: (x: unknown) => Node;
  overtimeBonuses: boolean;
}

const whole = (x: unknown) => (typeof x === 'number' && Number.isInteger(x) ? x : 0);

export function readDay(
  tournament: Node,
  teams: { id: string; team: Node }[],
  at: (x: unknown) => Node,
): NewDay | null {
  const ids = teams.map((t) => t.id);
  const overtimeBonuses = at(tournament.scoring_rules).overtime_includes_bonuses === true;
  const look: Look = {
    team: (x) => ids.indexOf(text(node(x).$ref) || text(node(x).id)),
    at,
    overtimeBonuses,
  };
  const phases = many(tournament.phases).map((p): Phase => {
    const record = at(p);
    const extra = node(record.YfData);
    return {
      record,
      id: text(record.id) || text(node(p).$ref),
      kind: text(extra.phaseType),
      rounds: many(record.rounds)
        .map(at)
        .map((r) => ({
          record: r,
          number:
            whole(node(r.YfData).number) || whole(r.number) || Number(/\d+$/.exec(text(r.name))?.[0] ?? 0),
          matches: many(r.matches).map(at),
        })),
    };
  });
  // Tiebreakers have a phase of their own in YellowFruit. Here they belong to the round before them.
  const extra = (p: Phase) => p.kind === 'Tiebreaker';
  const main = phases.filter(
    (p) =>
      !extra(p) &&
      (p.rounds.some((r) => r.matches.length) || (p.kind !== 'Finals' && many(p.record.pools).length)),
  );
  if (!main.length) return null;
  const numbers = main.flatMap((p) => p.rounds.map((r) => r.number));
  const usable = numbers.every((n, i) => n > (numbers[i - 1] ?? 0));
  let next = 1;
  const stages: NewStage[] = [];
  const games: NewGame[] = [];
  const packets: string[] = [];
  let last: Phase | null = null;
  for (const p of phases) {
    if (extra(p) && stages.length) {
      const stage = stages.length - 1;
      const found = p.rounds.flatMap((r) => r.matches);
      games.push(...found.flatMap((m) => readGame(m, stage, stages[stage].rounds[1], true, look)));
      continue;
    }
    if (!main.includes(p)) continue;
    const first = usable && p.rounds.length ? p.rounds[0].number : next;
    let round = first;
    const stage = stages.length;
    const here: NewGame[] = [];
    p.rounds.forEach((r, i) => {
      round = usable ? r.number : first + i;
      packets[round - 1] = text(at(many(r.record.packets)[0]).name);
      here.push(...r.matches.flatMap((m) => readGame(m, stage, round, m.tiebreaker === true, look)));
    });
    next = round + 1;
    stages.push({
      name: text(p.record.name) || `Stage ${stage + 1}`,
      rounds: [first, round],
      groups: groups(p, last, here, look),
      wild: many(node(p.record.YfData).wildCardAdvancementRules)
        .map(node)
        .map((w): [number, number] => [whole(w.tier) - 1, whole(w.numberOfTeams)])
        .filter(([tier, n]) => tier >= 0 && n > 0),
    });
    games.push(...here);
    last = p;
  }
  return {
    stages,
    games,
    left: [],
    packets: packets.some(Boolean) ? Array.from({ length: packets.length }, (_, i) => packets[i] ?? '') : [],
    order: order(
      tournament,
      teams.map((t) => t.team),
    ),
  };
}

/** Final places, if the file gives every team one of its own. */
function order(tournament: Node, teams: Node[]) {
  const extra = node(tournament.YfData);
  if (extra.finalRankingsReady === false) return [];
  const places = teams.map((t) => Math.max(0, ...many(t.ranks).map((r) => whole(node(r).position))));
  if (places.includes(0) || new Set(places).size < places.length) return [];
  return places.map((_, i) => i).sort((a, b) => places[a] - places[b]);
}

function groups(p: Phase, before: Phase | null, games: NewGame[], { team, at }: Look) {
  // A QBJ file says which later phases a game counts in, not which ones keep earlier games.
  const kept =
    before?.rounds.some((r) =>
      r.matches.some((m) => many(m.carryover_phases).some((c) => p.id !== '' && text(node(c).$ref) === p.id)),
    ) ?? false;
  const pools = many(p.record.pools)
    .map(at)
    .map((pool): NewGroup => {
      const extra = node(pool.YfData);
      const teams = many(pool.pool_teams)
        .map((x) => team(node(x).team))
        .filter((i) => i >= 0);
      return {
        name: text(pool.name),
        tier: Math.max(whole(pool.position) - 1, 0),
        teams,
        size: teams.length || whole(extra.size),
        legs: whole(extra.roundRobins),
        carry: extra.hasCarryover === true || (extra.hasCarryover == null && kept),
        advance: many(extra.autoAdvanceRules)
          .map(node)
          .map((r): [number, number[]] => [
            whole(r.tier) - 1,
            many(r.ranksThatAdvance).map(whole).filter(Boolean),
          ])
          .filter(([tier]) => tier >= 0),
      };
    });
  const filled = pools.filter((g) => g.teams.length > 0);
  if (filled.length) return filled;
  if (!games.length) return pools;
  // Only the games say who was together, as in finals. The first game listed is for the highest places.
  const sets: number[][] = [];
  for (const g of games) {
    const joined = sets.filter((s) => g.teams.some((t) => s.includes(t)));
    const set = [...new Set([...joined.flat(), ...g.teams])];
    const place = joined.length ? sets.indexOf(joined[0]) : sets.length;
    sets[place] = set;
    for (const s of joined.slice(1)) sets.splice(sets.indexOf(s), 1);
  }
  return sets.map((teams, i): NewGroup => ({
    name: sets.length === 1 ? 'Everyone' : `Group ${i + 1}`,
    tier: i,
    teams,
    size: teams.length,
    legs: 0,
    carry: kept,
    advance: [],
  }));
}

function readGame(m: Node, stage: number, round: number, tiebreaker: boolean, look: Look): NewGame[] {
  const { team } = look;
  const sides = many(m.match_teams).map(look.at);
  const teams = sides.map((s) => team(s.team));
  if (teams.length !== 2 || teams.some((t) => t < 0)) return [];
  const lost = sides.map((s) => s.forfeit_loss === true);
  // Nobody won a game both teams forfeited, and Director has no such result.
  if (lost[0] && lost[1]) return [];
  const outcome: Outcome = lost[0] ? 'first-forfeits' : lost[1] ? 'second-forfeits' : 'played';
  const forfeit = outcome !== 'played';
  const points = sides.map((s) => (typeof s.points === 'number' ? s.points : null));
  const [a, b] = points;
  const done = forfeit || (a !== null && b !== null);
  return [
    {
      stage,
      round,
      teams: [teams[0], teams[1]],
      tiebreaker,
      room: text(m.location),
      points: done ? [a ?? 0, b ?? 0] : null,
      outcome,
      qbj: done && !forfeit ? box(m, sides, look) : null,
    },
  ];
}

/** Records elsewhere in the file are written out in full, by name and by value. */
function box(m: Node, sides: Node[], { at, overtimeBonuses }: Look) {
  const plain = (x: unknown): unknown => {
    if (Array.isArray(x)) return x.map(plain);
    if (typeof x !== 'object' || x === null) return x;
    return Object.fromEntries(
      Object.entries(x).map(([key, value]) => {
        if (key === 'player' || key === 'team') return [key, { name: text(at(value).name) }];
        if (key === 'answer' || key === 'answer_type' || key === 'result')
          return [key === 'answer_type' ? 'answer' : key, { value: at(value).value }];
        return [key, plain(value)];
      }),
    );
  };
  const number = (x: unknown) => (typeof x === 'number' ? x : 0);
  const right = (counts: Node[]) =>
    counts
      .filter((c) => number(at(c.answer ?? c.answer_type).value) > 0)
      .reduce((n, c) => n + number(c.number), 0);
  const teams = sides.map((side) => {
    const counts = many(side.match_players)
      .map(at)
      .flatMap((p) => many(p.answer_counts).map(node));
    const tossups = counts.reduce(
      (n, c) => n + number(c.number) * number(at(c.answer ?? c.answer_type).value),
      0,
    );
    const overtime = many(node(side.YfData).overTimeBuzzes).map(node);
    const rest =
      number(side.points) - tossups - number(side.bonus_bounceback_points) - number(side.lightning_points);
    const without = number(side.correct_tossups_without_bonuses);
    return {
      ...(plain(side) as Node),
      bonuses_heard:
        side.bonuses_heard ??
        Math.max(right(counts) - Math.max(without, overtimeBonuses ? 0 : right(overtime)), 0),
      bonus_points: side.bonus_points ?? rest,
      YfData: { overTimeBuzzes: plain(overtime) },
    };
  });
  const keep = [
    'tossups_read',
    'overtime_tossups_read',
    'moderator',
    'scorekeeper',
    'notes',
    'match_questions',
  ];
  return {
    ...Object.fromEntries(keep.filter((k) => m[k] != null).map((k) => [k, plain(m[k])])),
    match_teams: teams,
  };
}
