/** The sums behind the tournament-day screens: when rounds will start, and what a set of rules is. */
import type { DayItem, ReportView, Rules, SheetView } from '@qbsheet/hub-types';
import { describe, expect, it } from 'vitest';
import { extras, within } from '../apps/director-v2/src/reports/parts';
import { partNames } from '../apps/director-v2/src/run/box';
import { expected } from '../apps/director-v2/src/run/times';
import { KNOWN, most, nameOf, sameRules, settled, summary } from '../apps/director-v2/src/setup/rules';
import { putRight, type Line } from '../apps/director-v2/src/setup/renames';
import { lasting } from '../apps/director-v2/src/ui/words';

const at = (h: number, m = 0) => new Date(2026, 0, 10, h, m).getTime();
type Round = Extract<DayItem, { kind: 'round' }>;
const round = (n: number, planned: number | null, began: number | null = null): Round =>
  ({ kind: 'round', round: n, state: began ? 'done' : 'later', planned, began }) as Round;
const lunch = { kind: 'break', name: 'Lunch', minutes: 45 } as DayItem;

describe('when rounds will start', () => {
  // 9:00, 9:40, lunch, 11:05, 11:45
  const day = (...began: number[]) => {
    const plan = [540, 580, 665, 705].map((p, i) => round(i + 1, p, began[i] ?? null));
    return [plan[0], plan[1], lunch, plan[2], plan[3]];
  };

  it('is the plan until something starts late', () => {
    expect([...expected(day(), 40, at(8)).values()].map((x) => x.late)).toEqual([0, 0, 0, 0]);
    expect([...expected(day(at(9)), 40, at(9, 20)).values()].map((x) => x.at)).toEqual([580, 665, 705]);
  });

  it('pushes every later round back by the same amount', () => {
    const times = expected(day(at(9, 15)), 40, at(9, 30));
    expect([...times.values()]).toEqual([
      { at: 595, late: 15 },
      { at: 680, late: 15 },
      { at: 720, late: 15 },
    ]);
  });

  it('keeps moving while a round has not started', () => {
    expect(expected(day(at(9)), 40, at(10, 10)).get(2)).toEqual({ at: 610, late: 30 });
  });

  it('catches up where the plan leaves a gap', () => {
    const items = [round(1, 540, at(9, 30)), round(2, 580), round(3, 800)];
    expect(expected(items, 40, at(9, 31)).get(3)?.late).toBe(0);
  });

  it('does not take a shorter wait for one fixed time to be how long rounds are', () => {
    // 9:00, then round 2 fixed at 9:30 and round 3 at 10:10, with 40-minute rounds.
    const items = [round(1, 540, at(9, 15)), round(2, 570), round(3, 610)];
    expect([...expected(items, 40, at(9, 20)).values()].map((x) => x.at)).toEqual([595, 635]);
  });

  it('says nothing without a plan', () => {
    expect(expected([round(1, null), round(2, null)], 40, at(9)).size).toBe(0);
  });

  it('writes long waits in hours', () => {
    expect([5, 60, 131].map(lasting)).toEqual(['5 minutes', '1 hour', '2 hours 11 minutes']);
  });
});

describe('sets of rules', () => {
  const all = KNOWN.flatMap((g) => g.sets);

  it('knows every set by its own name', () => {
    for (const [name, rules] of all) expect(nameOf(rules)).toBe(name);
    expect(all.every(([, r]) => sameRules(r, settled(r)))).toBe(true);
  });

  it('does not mind the order Director writes the fields in', () => {
    const masonic = all.find(([n]) => n === 'Masonic Bowl')?.[1] as Rules;
    const back = masonic.parts.map((p) => Object.fromEntries(Object.entries(p).reverse()));
    expect(nameOf({ ...masonic, parts: back as unknown as Rules['parts'] })).toBe('Masonic Bowl');
    expect(summary(masonic)).toContain('5 parts with teamwork rounds');
  });

  it('counts what the other team can take', () => {
    const vhsl = all.find(([n]) => n.includes('VHSL'))?.[1] as Rules;
    expect(vhsl.parts.map((p) => most(p, vhsl))).toEqual([150, 200, 150]);
  });
});

describe('a box score for a game in parts', () => {
  it('asks once for parts whose names differ only in capitals, as the engine counts them', () => {
    const names = ['Directed', 'directed', 'Worksheet'];
    const view = { rules: { parts: names.map((name) => ({ kind: 'turns', name })) } } as unknown as SheetView;
    expect(partNames(view)).toEqual(['Directed', 'Worksheet']);
  });
});

describe('reports for one part of the day', () => {
  const view = {
    name: 'Day',
    parts: ['Directed', 'Around the world'],
    stages: [{ name: 'Prelims' }, { name: 'Playoffs' }],
    games: [
      { stage: 'Prelims', round: 1 },
      { stage: 'Playoffs', round: 2 },
    ],
    rounds: [{ round: 1 }, { round: 2 }],
    packets: [{ round: 1 }, { round: 2 }],
    swaps: [{}],
    teams: ['everyone'],
    sections: [
      { name: 'Prelims', stages: ['Prelims'], teams: ['prelim teams'], packets: [{ round: 1 }] },
      { name: 'Playoffs', stages: ['Playoffs'], teams: ['playoff teams'], packets: [] },
    ],
  } as unknown as ReportView;

  it('has only its own games', () => {
    const prelims = within(view, 'Prelims');
    expect([prelims.name, prelims.teams, prelims.swaps]).toEqual(['Day', ['prelim teams'], []]);
    for (const list of [prelims.games, prelims.rounds, prelims.packets, prelims.stages])
      expect(list).toHaveLength(1);
    expect(within(view, null)).toBe(view);
  });

  it('keeps traded places for the part that ends the day', () => {
    expect(within(view, 'Playoffs').swaps).toHaveLength(1);
  });

  it('has a column for each part of the game', () => {
    const columns = extras<number>(view, 'points', String, String);
    expect(columns).toHaveLength(2);
    expect(JSON.stringify(columns)).toContain('Directed');
  });
});

describe('putting a name right', () => {
  const line = (name: string, was = name): Line => ({ name, was, grade: '', tags: [] });
  const right = (...all: Line[]) => {
    const { players, fixed } = putRight(
      all,
      all.filter((p) => p.name !== p.was),
    );
    return [players.map((p) => p.name), fixed];
  };

  it('changes the one name', () => {
    expect(right(line('Jon'), line('Bo', 'Boo'))).toEqual([['Jon', 'Bo'], [['Boo', 'Bo']]]);
  });

  it('makes one player of two, whichever line was changed', () => {
    expect(right(line('Bo'), line('bo ', 'Boo'))).toEqual([['Bo'], [['Boo', 'Bo']]]);
    expect(right(line('Bo', 'Boo'), line('Bo'))).toEqual([['Bo'], [['Boo', 'Bo']]]);
    expect(right(line('Robert', 'Bo'), line('Robert', 'Bob'))).toEqual([
      ['Robert'],
      [
        ['Bo', 'Robert'],
        ['Bob', 'Robert'],
      ],
    ]);
  });
});
