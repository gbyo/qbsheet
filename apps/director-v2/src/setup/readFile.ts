/**
 * Teams, players and rules from another program's file. YellowFruit files and QBJ files are the same
 * tree: one keeps everything nested, the other points at records by id. SQBS files start with the teams.
 */
import type { Details, NewDay, NewTeam, Player, Rules, Tag } from '@qbsheet/hub-types';
import { many, node, text, type Node } from './nodes';
import { readDay } from './readDay';
import { PLAIN } from './rules';

export interface Found {
  /** "YellowFruit file", for telling the director what this was. */
  kind: string;
  /** What the file calls the tournament. */
  name: string;
  teams: NewTeam[];
  rules: Rules | null;
  details: Details | null;
  /** Finished games in the file. */
  games: number;
  /** The schedule and results, if they can be used. */
  day: NewDay | null;
  /** What the file calls its divisions, which each team says it is in. Often these are only its pools. */
  divisions: string[];
}

export function readFile(name: string, contents: string): Found {
  const source = contents.replace(/^\uFEFF/, '');
  if (/^\s*[{[]/.test(source)) return readTree(parse(source));
  if (/^\s*\d+\s*\r?\n/.test(source)) return readSqbs(source);
  throw new Error(
    `${name} is not a YellowFruit, SQBS or QBJ file. If it is a list, open it and paste the teams instead.`,
  );
}

function parse(source: string): unknown {
  try {
    return JSON.parse(source);
  } catch {
    throw new Error('This file is damaged or incomplete, so it could not be read.');
  }
}

export function readTree(root: unknown): Found {
  const objects = (Array.isArray(root) ? root : many(node(root).objects)).map(node);
  const byId = new Map<string, Node>();
  // YellowFruit points at records inside other records, so every one with an id can be found.
  const index = (x: unknown) => {
    if (Array.isArray(x)) return x.forEach(index);
    if (typeof x !== 'object' || x === null) return;
    const id = text(node(x).id);
    if (id && !byId.has(id)) byId.set(id, node(x));
    Object.values(x).forEach(index);
  };
  index(objects);
  /** The record itself, whether it is here or somewhere else in the file. */
  const at = (x: unknown): Node => {
    const ref = text(node(x).$ref);
    return ref ? (byId.get(ref) ?? {}) : node(x);
  };
  const of = (type: string) => objects.filter((o) => o.type === type);
  const tournament = of('Tournament')[0] ?? {};
  const extra = node(tournament.YfData);

  const grouped = many(tournament.registrations).map(at);
  const schools = grouped.length ? grouped : of('Registration');
  const listed = schools.flatMap((school) =>
    many(school.teams).map((t) => ({ team: at(t), id: text(node(t).$ref) || text(node(t).id), school })),
  );
  const all = listed.length
    ? listed
    : of('Team').map((team) => ({ team, id: text(team.id), school: {} as Node }));
  const seeds = many(extra.seeds).map((s) => text(node(s).$ref));
  const place = (id: string) => (seeds.includes(id) ? seeds.indexOf(id) : seeds.length);
  const named = [...all].sort((a, b) => place(a.id) - place(b.id)).filter((x) => text(x.team.name));
  const teams = named.map(({ team, school }): NewTeam => ({
    name: text(team.name),
    school: text(school.name),
    division: null,
    tags: tags(node(school.YfData), node(team.YfData)),
    players: many(team.players)
      .map(at)
      .map((p): Player => ({
        name: text(p.name),
        grade: text(node(p.YfData).yearString) || (p.year == null ? text(p.grade) : year(Number(p.year))),
        tags: tags(node(p.YfData)),
      }))
      .filter((p) => p.name),
  }));
  if (!teams.length) throw new Error('There are no teams in this file.');

  const day = readDay(tournament, named, at);
  const details = {
    date: text(tournament.start_date).slice(0, 10),
    place: text(node(tournament.tournament_site).name),
    question_set: text(tournament.question_set),
  };
  return {
    divisions: [],
    kind: tournament.YfData ? 'YellowFruit file' : 'QBJ file',
    name: text(tournament.name),
    teams,
    rules: rules(at(tournament.scoring_rules), at),
    details: Object.values(details).some(Boolean) ? details : null,
    games: day?.games.filter((g) => g.points).length ?? 0,
    day,
  };
}

/** QBJ counts college years on from 12th grade. */
const COLLEGE = ['Freshman', 'Sophomore', 'Junior', 'Senior', 'Graduate student'];
const year = (n: number) => (n > 12 ? (COLLEGE[n - 13] ?? '') : n >= 0 ? String(n) : '');

function tags(...sources: Node[]): Tag[] {
  const has = (key: string) => sources.some((s) => s[key] === true);
  const found: [string, Tag][] = [
    ['isSmallSchool', 'small-school'],
    ['isJV', 'junior-varsity'],
    ['isUG', 'undergraduate'],
    ['isD2', 'division-two'],
  ];
  return found.filter(([key]) => has(key)).map(([, tag]) => tag);
}

function rules(r: Node, at: (x: unknown) => Node): Rules | null {
  const values = many(r.answer_types)
    .map((a) => Number(at(a).value))
    .filter(Number.isFinite)
    .sort((a, b) => b - a);
  const up = values.filter((v) => v > 0);
  const down = values.filter((v) => v < 0);
  if (!up.length || values.length > 10 || new Set(values).size < values.length) return null;
  const n = (key: string, otherwise: number) => (typeof r[key] === 'number' ? r[key] : otherwise);
  const most = n('maximum_bonus_score', 0);
  const even = most === 0 || typeof r.points_per_bonus_part === 'number';
  const part = n('points_per_bonus_part', n('bonus_divisor', 10));
  /** The usual three, and then whatever is left. */
  const [tossup, power, superPower, ...others] = [...up].reverse();
  return {
    ...PLAIN,
    tossups: n('maximum_regulation_tossup_count', n('regulation_tossup_count', 20)),
    tossup,
    power: power ?? null,
    super_power: superPower ?? null,
    neg: down[0] ?? null,
    more: [...others, ...down.slice(1), ...values.filter((v) => v === 0)],
    bonuses: most > 0,
    bouncebacks: r.bonuses_bounce_back === true,
    bonus_parts: !even ? n('maximum_parts_per_bonus', 3) : most > 0 && part > 0 ? Math.round(most / part) : 3,
    bonus_part: part || 10,
    bonus_total: even ? null : most,
    overtime: n('minimum_overtime_question_count', 3),
    overtime_bonuses: r.overtime_includes_bonuses === true,
    lightning: n('lightning_count_per_team', 0) > 0,
    players: n('maximum_players_per_team', 4),
    timed: node(r.YfData).timed === true,
  };
}

/** Put each team in the division an SQBS file says. They come after every game, so it is a second look at the file. */
export async function withDivisions(found: Found, source: string): Promise<Found> {
  if (found.kind !== 'SQBS file') return found;
  const { parseSqbsTournamentFile } = await import('@qbsheet/tournament-formats');
  const read = parseSqbsTournamentFile(source.replace(/^\uFEFF/, ''));
  if (!read.ok) return found;
  const { divisions, teams } = read.value;
  const of = (i: number) => divisions[teams[i]?.divisionIndex ?? -1]?.trim() ?? '';
  if (new Set(divisions).size < 2 || !found.teams.every((_, i) => of(i))) return found;
  return { ...found, divisions, teams: found.teams.map((t, i) => ({ ...t, division: of(i) })) };
}

function readSqbs(source: string): Found {
  const lines = source.split(/\r?\n/);
  const damaged = (line: number) =>
    new Error(`This SQBS file is not laid out as expected at line ${line + 1}.`);
  let at = 0;
  const number = () => {
    const n = Number(lines[at]);
    if (!lines[at]?.trim() || !Number.isInteger(n) || n < 0) throw damaged(at);
    at += 1;
    return n;
  };
  const teams: NewTeam[] = [];
  for (let left = number(); left > 0; left--) {
    // Each team's count includes the line with its name.
    const size = number();
    const [name, ...players] = lines.slice(at, at + size).map((l) => l.trim());
    if (!name) throw damaged(at);
    at += size;
    teams.push({ name, school: '', division: null, tags: [], players: players.filter(Boolean).map(player) });
  }
  if (!teams.length) throw new Error('There are no teams in this file.');
  return {
    divisions: [],
    kind: 'SQBS file',
    name: '',
    teams,
    rules: null,
    details: null,
    games: Number(lines[at]) || 0,
    day: null,
  };
}

/** "Ana Ruiz (11)" is Ana Ruiz in grade 11. */
export function player(line: string): Player {
  const [, name, grade] = /^(.+?)\s*\(([^()]{1,20})\)$/.exec(line.trim()) ?? [null, line.trim(), ''];
  return { name, grade, tags: [] };
}
