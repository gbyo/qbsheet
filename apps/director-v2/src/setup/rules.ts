/** Scoring rules: the usual sets of them, and how to say what one set is. */
import type { Part, RoomRules, Rules, Template, TieStep } from '@qbsheet/hub-types';
import { count } from '../ui/words';

const minus = (n: number) => String(n).replace('-', '−');

/** No halftime, no timeouts, one part, and only the usual ending. */
export const PLAIN = {
  halves: false,
  half_minutes: null,
  timeouts: 0,
  timeout_seconds: null,
  subs_at_breaks: false,
  parts: [] as Part[],
  overtime_first_to: null,
  ends_above: null,
  bonus_limit: null,
} satisfies Partial<Rules>;

const BASE: Rules = {
  ...PLAIN,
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
  overtime: 3,
  overtime_bonuses: false,
  lightning: false,
  players: 4,
  timed: false,
};
/** Ten points for each answer, nothing for being early, and missed bonus parts go to the other team. */
const SCHOOL: Rules = { ...BASE, power: null, neg: null, bouncebacks: true, players: 5, overtime: 1 };

type Turns = Extract<Part, { kind: 'turns' }>;
export const tossups = (n: number, bonuses: boolean, then = ''): Part => ({
  kind: 'tossups',
  count: n,
  bonuses,
  then,
});
const turns = (name: string, more: Partial<Turns>): Part => ({
  kind: 'turns',
  name,
  each: 1,
  answers: 1,
  points: 10,
  rebound: false,
  sweep: 0,
  seconds: null,
  then: '',
  ...more,
});
/** What a part starts as. */
export const KINDS: { name: string; about: string; make: (r: Rules) => Part }[] = [
  { name: 'Tossups', about: 'With or without bonuses', make: (r) => tossups(10, r.bonuses) },
  {
    name: 'Directed',
    about: 'Teams take turns, one question each',
    make: () => turns('Directed', { each: 10, rebound: true }),
  },
  {
    name: 'Teamwork',
    about: 'Teams take turns, a few answers each',
    make: () => turns('Teamwork', { each: 4, answers: 3, rebound: true }),
  },
  {
    name: 'Lightning',
    about: 'Each team gets one list and a time limit',
    make: () => turns('Lightning', { answers: 10, seconds: 60 }),
  },
  {
    name: 'Worksheet',
    about: 'Both teams write answers at the same time',
    make: () => turns('Worksheet', { answers: 20 }),
  },
];

/** Totals that come from the parts, the way Director fills them in when they are saved. */
export function settled(r: Rules): Rules {
  if (!r.parts.length) return r;
  const read = r.parts.filter((p) => p.kind === 'tossups');
  return {
    ...r,
    tossups: read.reduce((n, p) => n + p.count, 0),
    bonuses: read.some((p) => p.bonuses),
    lightning: read.length < r.parts.length,
    halves: false,
  };
}

const teamwork = turns('Teamwork', { each: 4, answers: 3, rebound: true, then: 'Break' });
const acf = { halves: true, timeouts: 1, timeout_seconds: 30, subs_at_breaks: true };
/** The usual sets of rules, so most directors never look further. */
export const KNOWN: { group: string; sets: [string, Rules][] }[] = [
  {
    group: 'National',
    sets: [
      // What a new tournament starts with.
      ['Standard', { ...BASE, overtime: 1 }],
      ['NAQT, untimed', BASE],
      ['NAQT, timed', { ...BASE, tossups: 24, timed: true, halves: true, half_minutes: 9 }],
      ['ACF', { ...BASE, ...acf, power: null, overtime: 1 }],
      ['ACF with powers', { ...BASE, ...acf, overtime: 1 }],
      ['PACE', { ...BASE, power: 20, neg: null, bouncebacks: true, overtime: 1 }],
    ],
  },
  {
    group: 'State',
    sets: [
      ['Illinois high school (IHSA)', { ...SCHOOL, tossups: 24 }],
      [
        'Illinois middle school (IESA)',
        { ...SCHOOL, tossups: 24, bonus_limit: 20, ends_above: 500, overtime_first_to: 2 },
      ],
      [
        'Illinois, IHSSBCA',
        {
          ...SCHOOL,
          power: 15,
          halves: true,
          timeouts: 1,
          timeout_seconds: 60,
          subs_at_breaks: true,
          overtime_bonuses: true,
        },
      ],
      [
        'Masonic Bowl',
        settled({
          ...SCHOOL,
          bouncebacks: false,
          parts: [
            tossups(6, false, 'Break'),
            teamwork,
            tossups(6, false, 'Break'),
            teamwork,
            tossups(4, false),
          ],
          // One in each part.
          timeouts: 5,
          timeout_seconds: 45,
          subs_at_breaks: true,
        }),
      ],
      ['Missouri (MSHSAA)', { ...SCHOOL, tossups: 22 }],
      [
        'Virginia (VHSL)',
        settled({
          ...SCHOOL,
          bouncebacks: false,
          players: 4,
          parts: [tossups(15, false), turns('Directed', { each: 10, rebound: true }), tossups(15, false)],
        }),
      ],
    ],
  },
];
const FIELDS = Object.keys(BASE) as (keyof Rules)[];
/** Director may send the same part back with its fields in another order. */
const written = (value: Rules[keyof Rules]) =>
  JSON.stringify(value, (_, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([x], [y]) => x.localeCompare(y)))
      : v,
  );
export const sameRules = (a: Rules, b: Rules) => FIELDS.every((f) => written(a[f]) === written(b[f]));
/** What these rules are called, if they are one of the usual sets or one the director saved. */
export const nameOf = (r: Rules, own: Template[] = []) =>
  own.find((t) => sameRules(t.rules, settled(r)))?.name ??
  KNOWN.flatMap((g) => g.sets).find(([, k]) => sameRules(k, settled(r)))?.[0];

/** Every value a tossup answer can have, highest first. */
export const answerValues = (r: Rules | RoomRules) =>
  [r.super_power, r.power, r.tossup, r.neg, ...(r.more ?? [])]
    .filter((v) => v !== null)
    .sort((a, b) => b - a);
const bonusMost = (r: Rules) => r.bonus_total ?? r.bonus_parts * r.bonus_part;

/** "20 tossups, 15/10/−5, with bonuses" */
export function summary(rules: Rules) {
  const r = settled(rules);
  const values = answerValues(r).map(minus);
  const named = [...new Set(r.parts.flatMap((p) => (p.kind === 'turns' ? [p.name] : [])))];
  const extras = [
    r.bouncebacks && 'bouncebacks',
    r.lightning && !named.length && 'lightning rounds',
    r.bonuses && bonusMost(r) !== 30 && `bonuses worth ${r.bonus_total ? 'up to ' : ''}${bonusMost(r)}`,
  ].filter(Boolean);
  return [
    `${r.tossups} tossups${r.timed ? ' against the clock' : ''}`,
    ...(named.length ? [`${r.parts.length} parts with ${named.join(' and ').toLowerCase()} rounds`] : []),
    values.length > 1 ? values.join('/') : `${values[0]} points each`,
    (r.bonuses ? 'with bonuses' : 'no bonuses') + extras.map((x) => ` and ${x}`).join(''),
    ...(r.halves ? ['a halftime'] : []),
    ...(r.timeouts ? [`${count(r.timeouts, 'timeout')} each`] : []),
  ].join(', ');
}

/** The most one part can be worth to one team, so that nobody has to work it out. */
export function most(p: Part, r: Rules): number {
  if (p.kind === 'turns') {
    const own = p.answers * p.points;
    return p.each * (own + p.sweep + (p.rebound ? own : 0));
  }
  const best = Math.max(...answerValues(r));
  return p.count * (best + (p.bonuses ? bonusMost(r) : 0));
}

export const TIES: { step: TieStep; name: string; short: string }[] = [
  { step: 'head-to-head', name: 'Head to head', short: 'head to head' },
  { step: 'play-off', name: 'Play a tiebreaker game', short: 'a tiebreaker game' },
  { step: 'points-per-game', name: 'Points per game', short: 'points per game' },
  { step: 'points-per-bonus', name: 'Points per bonus', short: 'points per bonus' },
  {
    step: 'points-among-tied',
    name: 'Points in games between the tied teams',
    short: 'points against each other',
  },
  { step: 'correct-tossups', name: 'Most tossups answered', short: 'tossups answered' },
  { step: 'points-allowed', name: 'Fewest points allowed', short: 'fewest points allowed' },
];
export const tieWords = (order: TieStep[]) => {
  const said = order.map((s) => TIES.find((t) => t.step === s)?.short ?? s);
  if (!said.length) return 'You decide each one';
  const all = said.join(', then ');
  return `${all[0].toUpperCase()}${all.slice(1)}`;
};
export const TIE_SETS: { name: string; order: TieStep[] }[] = [
  { name: 'Head to head, then points per game', order: ['head-to-head', 'points-per-game'] },
  { name: 'Tiebreaker games', order: ['play-off', 'points-per-game'] },
  { name: 'Points per game', order: ['points-per-game'] },
  {
    name: 'Illinois high school (IHSA)',
    order: ['head-to-head', 'points-among-tied', 'correct-tossups'],
  },
  {
    name: 'Masonic Bowl',
    order: ['head-to-head', 'points-among-tied', 'points-per-game', 'points-allowed'],
  },
];
