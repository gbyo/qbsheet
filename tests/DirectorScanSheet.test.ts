import { describe, expect, it } from 'vitest';
import type { RoomRules } from '@qbsheet/hub-types';
import { answerValues } from '../apps/director-v2/src/setup/Scoring';
import { bonusValues, EDGE, halfOf, layOut, PAGE, type Layout } from '../apps/director-v2/src/scan/layout';

const NAQT: RoomRules = {
  tossups: 20,
  tossup: 10,
  power: 15,
  super_power: null,
  neg: -5,
  bonuses: true,
  bouncebacks: false,
  bonus_parts: 3,
  bonus_part: 10,
  overtime: 3,
  overtime_bonuses: false,
  lightning: false,
  players: 4,
  timed: false,
};
const team = (n: number) => Array.from({ length: n }, (_, i) => `Player${i} Name${i}`);
const pages = (rules: Partial<RoomRules>, a = team(5), b = team(4)) =>
  layOut({ rules: { ...NAQT, ...rules }, teams: [a, b] });

/** What is wrong with a sheet, if anything: a circle that is missing, printed twice, off the page or touching. */
function problems(layouts: Layout[], rules: RoomRules): string[] {
  const out: string[] = [];
  const all = layouts.flatMap((l) => l.bubbles);
  const ids = new Set(all.map((b) => b.id));
  if (ids.size !== all.length) out.push('a circle is there twice');
  const values = answerValues(rules).length;
  const bonuses = rules.bonuses ? bonusValues(rules).length : 0;
  const written = layouts.some((l) => l.sides.some((s) => s.writtenBonus));
  const rows = layouts.filter((l) => l.sides[0].team === 0).flatMap((l) => l.rows);
  const overtime = rows.filter((r) => r.overtime).length;
  if (rows.length - overtime !== rules.tossups) out.push('wrong number of tossups');
  if (overtime <= rules.overtime) out.push('no room for sudden death');
  for (const t of [0, 1]) {
    for (let row = 0; row < rows.length; row++) {
      if (!ids.has(`player-${t}-${row}-${rules.players}`)) out.push(`no spare player on ${t}/${row}`);
      if (!ids.has(`points-${t}-${row}-${values - 1}`)) out.push(`no points on ${t}/${row}`);
      const hears = bonuses && !written && (row < rules.tossups || rules.overtime_bonuses);
      if (ids.has(`bonus-${t}-${row}-${bonuses - 1}`) !== Boolean(hears)) out.push(`bonus on ${t}/${row}`);
    }
    for (const kind of ['starter', 'absent', 'protest'])
      if (!ids.has(`${kind}-${t}-0-0`)) out.push(`no ${kind} for ${t}`);
  }
  for (const l of layouts) {
    if (l.radius < 1.65) out.push(`circles too small: ${l.radius}`);
    const low = Math.max(...l.rows.map((r) => r.y)) + l.rowHeight / 2;
    if (low + 12.5 > PAGE.height - 5) out.push('runs off the bottom');
    for (const s of l.sides) {
      if (s.x + s.width > PAGE.width - EDGE + 0.01) out.push('runs off the side');
      const mine = l.bubbles.filter(
        (b) => b.team === s.team && ['player', 'points', 'bonus'].includes(b.kind),
      );
      const right = Math.max(...mine.map((b) => b.x)) + l.radius;
      if (right > (s.writtenBonus ?? s.score).x) out.push('circles run into what is written');
      if (s.writtenBonus && s.writtenBonus.x + s.writtenBonus.width > s.score.x)
        out.push('bonus runs into score');
    }
    // Sorted by height, so only near neighbours have to be compared.
    const near = [...l.bubbles].sort((a, b) => a.y - b.y || a.x - b.x);
    near.forEach((a, i) => {
      for (let k = i + 1; k < near.length && near[k].y - a.y < 2 * l.radius + 0.4; k++)
        if (Math.hypot(near[k].x - a.x, near[k].y - a.y) < 2 * l.radius + 0.4)
          out.push(`${a.id} touches ${near[k].id}`);
    });
  }
  return [...new Set(out)];
}

describe('a scoresheet to scan', () => {
  it('fits both teams on one page for the usual rules', () => {
    for (const rules of [
      {},
      { tossups: 24, timed: true },
      { power: null, overtime: 1 },
      { overtime: 1 },
      { power: 20, neg: null, bouncebacks: true, overtime: 1 },
      { bonuses: false },
      { bonus_parts: 5, bonus_part: 4, power: null, neg: null, players: 5 },
      { tossups: 24, super_power: 20, bouncebacks: true, lightning: true, overtime_bonuses: true },
    ]) {
      const [only, ...more] = pages(rules, team(8), team(6));
      expect(more).toEqual([]);
      expect(only.sides).toHaveLength(2);
    }
  });

  it('can print any rules Director allows', () => {
    const wrong: string[] = [];
    let tried = 0;
    const answers: Partial<RoomRules>[] = [
      { power: null, neg: null },
      {},
      { super_power: 20 },
      { super_power: 20, more: [-10, 5, 25, 1, 2, 3] },
    ];
    const extras: Partial<RoomRules>[] = [
      { bonuses: false },
      {},
      { bonus_parts: 5, bonus_part: 5 },
      { bonus_parts: 10, overtime_bonuses: true },
      { bonus_part: 1, bonus_total: 100, bouncebacks: true, lightning: true },
    ];
    for (const tossups of [1, 4, 15, 20, 24, 28, 40, 59, 100])
      for (const overtime of [1, 3, 20])
        for (const players of [1, 4, 6, 12])
          for (const timed of [false, true])
            for (const a of answers)
              for (const b of extras) {
                const rules = { ...NAQT, ...a, ...b, tossups, overtime, players, timed };
                const found = problems(layOut({ rules, teams: [team(tried % 23), []] }), rules);
                if (found.length)
                  wrong.push(`${JSON.stringify({ tossups, overtime, players, ...a, ...b })}: ${found[0]}`);
                tried++;
              }
    expect(wrong.slice(0, 5)).toEqual([]);
    expect(tried).toBe(4320);
  }, 120_000);

  it('puts a long game on two pages, split at halftime', () => {
    const two = pages({ tossups: 40, overtime: 1 });
    expect(two.map((p) => p.rows.filter((r) => !r.overtime).length)).toEqual([20, 20]);
    expect(two[1].subs.find((s) => s.label === 'Half')?.y).toBeLessThan(two[1].rows[0].y);
    expect(two[0].sides[0].final).toBeNull();
  });

  it('only marks halftime when the sheet can know where it is', () => {
    expect([{}, { tossups: 15 }, { timed: true }].map((r) => halfOf({ ...NAQT, ...r }))).toEqual([
      10,
      null,
      null,
    ]);
  });

  it('tells teammates with the same initials apart', () => {
    const names = ['Amy Li', 'Ann Lee', 'Al Lo', 'Al Lu', 'Bo Xu', 'Zoë'];
    const labels = pages({}, names)[0]
      .bubbles.filter((b) => b.kind === 'starter' && b.team === 0)
      .map((b) => b.label);
    expect(labels).toEqual(['Am', 'An', '3', '4', 'BX', 'Z', '7']);
  });

  it('leaves blank columns when a list is too long to print', () => {
    const { seats } = pages({}, team(30))[0].sides[0];
    expect(seats.slice(-3).map((s) => Boolean(s.name))).toEqual([true, false, false]);
  });
});
