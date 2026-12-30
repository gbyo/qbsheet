/**
 * Where everything is on a scoresheet that Director can scan. Printing and reading both use this, so a circle
 * is always looked for where it was printed. Everything is in millimetres from the top left of the sheet.
 */
import type { RoomRules } from '@qbsheet/hub-types';
import { answerValues } from '../setup/Scoring';
import { points } from '../ui/words';

/** Fits inside the margins of both Letter and A4. */
export const PAGE = { width: 194, height: 256 };
/** The most players with a column of their own. */
export const MOST_SEATS = 8;

const FEWEST_SEATS = 6;
export const EDGE = 6.5;
const MIDDLE = 8;
const GAP = 1.5;
const SCORE = 11.5;
/** Any closer together, and a filled circle runs into the next one. */
const SMALLEST = 4.1;
const SHORTEST_ROW = 5;

export type Mark = 'starter' | 'swap' | 'player' | 'points' | 'bonus' | 'protest';

export interface Bubble {
  id: string;
  kind: Mark;
  side: 0 | 1;
  /** Which tossup, or which of `Layout.subs`. */
  row: number;
  /** Which player, value or bonus, counted from the left. */
  at: number;
  x: number;
  y: number;
  /** Printed inside it, in grey. */
  label: string;
}
export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface Side {
  x: number;
  width: number;
  seats: { x: number; name: string }[];
  /** The left edge and the middle of each group of columns. */
  players: [number, number];
  points: [number, number];
  bonus: [number, number] | null;
  score: Box;
  /** Beside the names, where nothing has to be filled in. */
  help: Box;
  final: Box;
  lightning: Box | null;
}
export interface Row {
  y: number;
  label: string;
  overtime: boolean;
}
/** A line where a team fills in only who goes out and who comes in. */
export interface Subs {
  y: number;
  /** The first tossup the new players hear, counted from 0, or `null` if it is written in. */
  before: number | null;
  /** Between the teams, for a line that is among the tossups. */
  label: string;
  /** Beside the circles. */
  says: string;
}
export interface Layout {
  radius: number;
  rowHeight: number;
  bubbles: Bubble[];
  sides: [Side, Side];
  starters: number;
  subs: Subs[];
  rows: Row[];
  names: { top: number; bottom: number };
  headings: number;
  code: Box;
  /** Solid squares that say where the sheet is in a photo, and how it is bent. */
  squares: { x: number; y: number; size: number }[];
}

export interface Printed {
  rules: RoomRules;
  /** Each team's players, or none for a sheet with no game on it yet. */
  teams: [string[], string[]];
}

/** What a bonus can be worth: 0, 10, 20 or 30. */
export function bonusValues(rules: RoomRules): number[] {
  const most = rules.bonus_total ?? rules.bonus_parts * rules.bonus_part;
  const step = Math.max(rules.bonus_part, 1);
  return Array.from({ length: Math.floor(most / step) + 1 }, (_, i) => i * step);
}

/** `null` when the rules need more circles than fit on a page. */
export function layOut({ rules, teams }: Printed): Layout | null {
  const values = answerValues(rules);
  const bonuses = rules.bonuses ? bonusValues(rules) : [];

  const width = (PAGE.width - 2 * EDGE - MIDDLE) / 2;
  const gaps = bonuses.length ? 3 : 2;
  const others = values.length + bonuses.length;
  const fits = Math.floor((width - SCORE - gaps * GAP) / SMALLEST) - others;
  // One spare, for somebody who was not on the list.
  const wanted = Math.max(FEWEST_SEATS, ...teams.map((t) => t.length + 1));
  const seats = Math.min(MOST_SEATS, fits, wanted);
  if (seats < FEWEST_SEATS) return null;
  const columns = others + seats;
  const pitch = Math.min(5.4, (width - SCORE - gaps * GAP) / columns);

  const names = { top: 33.5, bottom: 57.5 };
  const starters = 61.5;
  const headings = 83.5;
  const top = headings + 1.5;
  const foot = PAGE.height - 18;
  // With a clock, nobody knows beforehand which tossup starts the second half.
  const half = rules.timed || rules.tossups < 4 ? null : Math.floor(rules.tossups / 2);
  const among = half === null ? 1 : 2;
  // The first overtime, then sudden death for as long as there is room: at least one more tossup.
  const room = Math.floor((foot - top - 3) / SHORTEST_ROW) - rules.tossups - among;
  const overtime = Math.min(rules.overtime + 3, room);
  if (overtime < rules.overtime + 1) return null;
  const rowHeight = Math.min(8, (foot - top - 3) / (rules.tossups + overtime + among));
  const radius = Math.min(2.2, pitch / 2 - 0.35, rowHeight / 2 - 0.45);

  const rows: Row[] = Array.from({ length: rules.tossups + overtime }, (_, i) => {
    const extra = i >= rules.tossups;
    const above = i + (half !== null && i >= half ? 1 : 0) + (extra ? 1 : 0);
    return {
      y: top + (above + 0.5) * rowHeight + (extra ? 3 : 0),
      label: extra ? `OT ${i - rules.tossups + 1}` : String(i + 1),
      overtime: extra,
    };
  });
  const bottom = rows[rows.length - 1].y + rowHeight / 2;
  const written = (n: number, says: string): Subs => ({
    y: starters + n * 5.8,
    before: null,
    label: '',
    says,
  });
  const subs: Subs[] = [
    written(1, half === null ? 'Subs at halftime, before tossup' : 'Subs, before tossup'),
    written(2, 'Subs, before tossup'),
    ...(half === null
      ? []
      : [{ y: rows[half].y - rowHeight, before: half, label: 'Half', says: 'Subs at halftime' }]),
    {
      y: rows[rules.tossups].y - rowHeight,
      before: rules.tossups,
      label: 'OT',
      says: 'Subs before overtime',
    },
  ];

  const bubbles: Bubble[] = [];
  const side = (n: 0 | 1): Side => {
    const x = EDGE + n * (width + MIDDLE);
    // What the circles do not need goes between the groups.
    const gap = (width - SCORE - columns * pitch) / gaps;
    const group = (from: number, count: number): [number, number] => [from, from + (count * pitch) / 2];
    const players = group(x, seats);
    const worth = group(players[0] + seats * pitch + gap, values.length);
    const after = worth[0] + values.length * pitch + gap;
    const bonus = bonuses.length ? group(after, bonuses.length) : null;
    const list = teams[n].length > seats ? teams[n].slice(0, seats - 1) : teams[n];
    const across = (from: number, i: number) => from + (i + 0.5) * pitch;
    const put = (kind: Mark, row: number, at: number, bx: number, y: number, label: string) =>
      bubbles.push({ id: `${kind}-${n}-${row}-${at}`, kind, side: n, row, at, x: bx, y, label });

    for (let i = 0; i < seats; i++) {
      const label = initials(list[i]) || String(i + 1);
      put('starter', 0, i, across(players[0], i), starters, label);
      subs.forEach((s, row) => put('swap', row, i, across(players[0], i), s.y, label));
      rows.forEach((r, row) => put('player', row, i, across(players[0], i), r.y, label));
    }
    rows.forEach((r, row) => {
      values.forEach((v, i) => put('points', row, i, across(worth[0], i), r.y, points(v)));
      if (bonus && (!r.overtime || rules.overtime_bonuses))
        bonuses.forEach((v, i) => put('bonus', row, i, across(bonus[0], i), r.y, String(v)));
    });
    put('protest', 0, 0, x + width - 2.6, bottom + 8, 'P');

    const right = x + width;
    return {
      x,
      width,
      seats: Array.from({ length: seats }, (_, i) => ({ x: across(players[0], i), name: list[i] ?? '' })),
      players,
      points: worth,
      bonus,
      score: { x: right - SCORE + 1.5, y: top, width: SCORE - 1.5, height: bottom - top },
      help: { x: worth[0], y: names.top, width: right - worth[0], height: headings - 6 - names.top },
      final: { x, y: bottom + 3.5, width: 34, height: 9 },
      lightning: rules.lightning ? { x: x + 37, y: bottom + 3.5, width: 26, height: 9 } : null,
    };
  };

  const between = 7;
  const squares = [0, 1].flatMap((right) => [
    ...[0, 1].map((low) => ({
      x: right ? PAGE.width - 2.5 : 2.5,
      y: low ? PAGE.height - 2.5 : 2.5,
      size: 5,
    })),
    ...Array.from({ length: between - 1 }, (_, i) => ({
      x: right ? PAGE.width - 2.5 : 2.5,
      y: 2.5 + ((i + 1) * (PAGE.height - 5)) / between,
      size: 3,
    })),
  ]);
  squares.push({ x: PAGE.width / 2, y: PAGE.height - 2.5, size: 3 });

  return {
    radius,
    rowHeight,
    bubbles,
    sides: [side(0), side(1)],
    starters,
    subs,
    rows,
    names,
    headings,
    code: { x: PAGE.width / 2 - 11, y: 0, width: 22, height: 22 },
    squares,
  };
}

/** So a circle near the bottom of the page still says whose it is. */
function initials(name = ''): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const first = (word = '') => [...word].find((c) => /[\p{L}\p{N}]/u.test(c)) ?? '';
  return (first(words[0]) + (words.length > 1 ? first(words[words.length - 1]) : '')).toUpperCase();
}
