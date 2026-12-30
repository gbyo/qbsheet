/**
 * Where everything is on a scoresheet that Director can scan. Printing and reading both use this, so a circle
 * is always looked for where it was printed. Everything is in millimetres from the top left of the sheet.
 */
import type { RoomRules } from '@qbsheet/hub-types';
import { answerValues } from '../setup/Scoring';
import { points } from '../ui/words';

/** Fits inside the margins of both Letter and A4. */
export const PAGE = { width: 194, height: 256 };
export const EDGE = 6.5;
/** Between two teams, for the tossup numbers. */
const MIDDLE = 8;
const GAP = 1.5;
const SCORE = 11.5;
/** A bonus with more possible scores than this is written in. */
const MOST_BONUSES = 12;
const WRITTEN = 13;
/** Any closer together, and a filled circle runs into the next one. */
const SMALLEST = 4.1;
const SHORTEST_ROW = 5;
const STARTERS = 61.5;
const HEADINGS = 83.5;
const TOP = HEADINGS + 1.5;
const FOOT = PAGE.height - 18;
/** Between the last tossup and overtime. */
const BREAK = 3;
const MOST_LINES = Math.floor((FOOT - TOP - BREAK) / SHORTEST_ROW);

export type Mark = 'starter' | 'swap' | 'player' | 'points' | 'bonus' | 'absent' | 'protest';
type Team = 0 | 1;

export interface Bubble {
  /** The same mark has the same id whichever page it is on. */
  id: string;
  kind: Mark;
  team: Team;
  /** Which tossup, counted through the whole game, or which line of subs. */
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
  team: Team;
  x: number;
  width: number;
  seats: { x: number; name: string }[];
  /** The left edge and the middle of each group of columns. */
  players: [number, number];
  points: [number, number];
  bonus: [number, number] | null;
  /** Where bonuses are written, when they have too many possible scores for circles. */
  writtenBonus: Box | null;
  score: Box;
  /** Beside the names, where nothing has to be filled in. */
  help: Box;
  /** On the last page. */
  final: Box | null;
  lightning: Box | null;
}
export interface Row {
  y: number;
  label: string;
  overtime: boolean;
  fifth: boolean;
}
/** A line where a team fills in only who goes out and who comes in. */
export interface Subs {
  y: number;
  /** The first tossup the new players hear, counted from 0, or `null` if it is written in. */
  before: number | null;
  /** Beside the tossup numbers, for a line that is among the tossups. */
  label: string;
  /** Beside the circles. */
  says: string;
}
export interface Layout {
  page: number;
  pages: number;
  radius: number;
  rowHeight: number;
  bubbles: Bubble[];
  /** Both teams, or one when the rules need the whole width for each. */
  sides: Side[];
  /** The middle of the column of tossup numbers. */
  numbers: number;
  /** On a team's first page. */
  starters: number | null;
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

/** The tossup that starts the second half, unless only the room can tell. */
export const halfOf = (rules: RoomRules) =>
  rules.timed || rules.tossups < 4 || rules.tossups % 2 ? null : rules.tossups / 2;

/** Which tossups go on each page, and how many rows of overtime follow the last of them. */
function share(rules: RoomRules, half: number | null): { parts: [number, number][]; overtime: number } {
  const { tossups } = rules;
  const line = half === null ? 0 : 1;
  // The first overtime, then sudden death for as long as there is room.
  const after = (onPage: number, withHalf: number) =>
    Math.min(rules.overtime + 3, MOST_LINES - onPage - withHalf - 1);
  if (after(tossups, line) > rules.overtime) return { parts: [[0, tossups]], overtime: after(tossups, line) };

  const fullPage = MOST_LINES - line;
  const lastPage = MOST_LINES - line - 1 - (rules.overtime + 1);
  const pages = 1 + Math.max(1, Math.ceil((tossups - lastPage) / fullPage));
  const last = Math.min(lastPage, Math.floor(tossups / pages));
  const parts: [number, number][] = [];
  for (let from = 0, left = pages - 1; left > 0; left--) {
    const to = from + Math.ceil((tossups - last - from) / left);
    parts.push([from, to]);
    from = to;
  }
  parts.push([tossups - last, tossups]);
  return { parts, overtime: after(last, half !== null && half >= tossups - last ? 1 : 0) };
}

/** Every page of a scoresheet. Nearly always one, but any rules Director allows can be printed. */
export function layOut({ rules, teams }: Printed): Layout[] {
  const values = answerValues(rules);
  const all = rules.bonuses ? bonusValues(rules) : [];
  const written = all.length > MOST_BONUSES;
  const bonuses = written ? [] : all;
  const gaps = rules.bonuses ? 3 : 2;
  const others = values.length + bonuses.length;
  const beside = SCORE + (written ? WRITTEN : 0);
  const fits = (width: number) => Math.floor((width - beside - gaps * GAP) / SMALLEST) - others;

  // One spare, for somebody who was not on the list.
  const needed = Math.max(6, rules.players + 1);
  const halfWidth = (PAGE.width - 2 * EDGE - MIDDLE) / 2;
  const together = fits(halfWidth) >= needed;
  const width = together ? halfWidth : PAGE.width - 2 * EDGE - MIDDLE;
  const wanted = Math.max(needed, ...teams.map((t) => (t.length ? t.length + 1 : 8)));
  const seats = Math.min(fits(width), wanted);
  const columns = others + seats;
  const pitch = Math.min(together ? 5.4 : 6, (width - beside - gaps * GAP) / columns);
  // What the circles do not need goes between the groups.
  const gap = Math.min(9, (width - beside - columns * pitch) / gaps);

  const half = halfOf(rules);
  const { parts, overtime } = share(rules, half);
  const among = ([from, to]: [number, number]) => half !== null && half >= from && half < to;
  const longest = Math.max(
    ...parts.map(
      (part, i) => part[1] - part[0] + (among(part) ? 1 : 0) + (i === parts.length - 1 ? overtime + 1 : 0),
    ),
  );
  const rowHeight = Math.min(8, (FOOT - TOP - BREAK) / longest);
  const radius = Math.min(2.2, pitch / 2 - 0.35, rowHeight / 2 - 0.45);
  const names = { top: 33.5, bottom: 57.5 };
  const labels = teams.map((t) => {
    const list = t.length > seats ? t.slice(0, seats - 2) : t;
    return { list, short: shorten(list) };
  });

  let lines = 0;
  const pages = parts.flatMap((part, n): Omit<Layout, 'page' | 'pages'>[] => {
    const last = n === parts.length - 1;
    const rows: Row[] = [];
    const subs: Subs[] = [];
    const write = (y: number, says: string) => subs.push({ y, before: null, label: '', says });
    if (n) write(STARTERS, 'Subs, before tossup');
    // Only the first page can say halftime for certain, so any later one just has room for more subs.
    write(STARTERS + 5.8, half === null && !n ? 'Subs at halftime, before tossup' : 'Subs, before tossup');
    write(STARTERS + 11.6, 'Subs, before tossup');
    let y = TOP + rowHeight / 2;
    const next = () => (y += rowHeight) - rowHeight;
    for (let i = part[0]; i < part[1]; i++) {
      if (i === half) subs.push({ y: next(), before: half, label: 'Half', says: 'Subs at halftime' });
      rows.push({ y: next(), label: String(i + 1), overtime: false, fifth: (i + 1) % 5 === 0 });
    }
    if (last) {
      y += BREAK;
      subs.push({ y: next(), before: rules.tossups, label: 'OT', says: 'Subs before overtime' });
      for (let i = 1; i <= overtime; i++)
        rows.push({ y: next(), label: `OT ${i}${i === overtime ? '+' : ''}`, overtime: true, fifth: false });
    }
    const bottom = rows[rows.length - 1].y + rowHeight / 2;
    const firstLine = lines;
    lines += subs.length;

    const draw = (team: Team, x: number, bubbles: Bubble[]): Side => {
      const group = (from: number, count: number): [number, number] => [from, from + (count * pitch) / 2];
      const players = group(x, seats);
      const worth = group(x + seats * pitch + gap, values.length);
      const after = worth[0] + values.length * pitch + gap;
      const nextToNames = x + seats * pitch + Math.min(gap, 2);
      const across = (from: number, i: number) => from + (i + 0.5) * pitch;
      const put = (kind: Mark, row: number, at: number, bx: number, by: number, label: string) =>
        bubbles.push({ id: `${kind}-${team}-${row}-${at}`, kind, team, row, at, x: bx, y: by, label });
      const { list, short } = labels[team];
      const right = x + width;

      for (let i = 0; i < seats; i++) {
        const label = short[i] ?? String(i + 1);
        const bx = across(players[0], i);
        if (!n) put('starter', 0, i, bx, STARTERS, label);
        subs.forEach((s, k) => put('swap', firstLine + k, i, bx, s.y, label));
        rows.forEach((r, k) => put('player', part[0] + k, i, bx, r.y, label));
      }
      const withBonus = rows.filter((r) => !r.overtime || rules.overtime_bonuses).length;
      rows.forEach((r, k) => {
        values.forEach((v, i) => put('points', part[0] + k, i, across(worth[0], i), r.y, points(v)));
        if (k < withBonus)
          bonuses.forEach((v, i) => put('bonus', part[0] + k, i, across(after, i), r.y, String(v)));
      });
      if (!n) put('absent', 0, 0, right - 2.6, STARTERS, '');
      if (last) put('protest', 0, 0, right - 2.6, bottom + 8, 'P');

      const foot = (from: number, wide: number) => ({
        x: x + from,
        y: bottom + 3.5,
        width: wide,
        height: 9,
      });
      return {
        team,
        x,
        width,
        seats: Array.from({ length: seats }, (_, i) => ({ x: across(players[0], i), name: list[i] ?? '' })),
        players,
        points: worth,
        bonus: written ? [after, after + WRITTEN / 2] : bonuses.length ? group(after, bonuses.length) : null,
        writtenBonus: written
          ? { x: after, y: TOP, width: WRITTEN, height: rows[withBonus - 1].y + rowHeight / 2 - TOP }
          : null,
        score: { x: right - SCORE + 1.5, y: TOP, width: SCORE - 1.5, height: bottom - TOP },
        help: { x: nextToNames, y: names.top, width: right - nextToNames, height: STARTERS - 3 - names.top },
        final: last ? foot(0, 34) : null,
        lightning: last && rules.lightning ? foot(36.5, 25) : null,
      };
    };

    const one = (list: Team[]): Omit<Layout, 'page' | 'pages'> => {
      const bubbles: Bubble[] = [];
      return {
        radius,
        rowHeight,
        bubbles,
        sides: list.map((team, i) => draw(team, EDGE + (together ? i * (width + MIDDLE) : MIDDLE), bubbles)),
        numbers: together ? PAGE.width / 2 : EDGE + MIDDLE / 2 - 0.5,
        starters: n ? null : STARTERS,
        subs,
        rows,
        names,
        headings: HEADINGS,
        code: { x: PAGE.width / 2 - 11, y: 0, width: 22, height: 22 },
        squares: SQUARES,
      };
    };
    return together ? [one([0, 1])] : [one([0]), one([1])];
  });
  return pages.map((p, i) => ({ ...p, page: i + 1, pages: pages.length }));
}

const SPACES = 7;
const SQUARES = [0, 1].flatMap((right) =>
  Array.from({ length: SPACES + 1 }, (_, i) => ({
    x: right ? PAGE.width - 2.5 : 2.5,
    y: 2.5 + (i * (PAGE.height - 5)) / SPACES,
    size: i % SPACES ? 3 : 5,
  })),
);
SQUARES.push({ x: PAGE.width / 2, y: PAGE.height - 2.5, size: 3 });

/** Initials, or something longer when two teammates share them. A number if even that is the same. */
function shorten(list: string[]): string[] {
  const only = (tries: string[]) =>
    tries.map((t) => (t && tries.filter((o) => o === t).length === 1 ? t : ''));
  const first = only(list.map((n) => initials(n)));
  const longer = only(list.map((n) => [...n.replace(/[^\p{L}\p{N}]/gu, '')].slice(0, 2).join('')));
  return list.map((_, i) => {
    const clash = !first[i] && first.includes(longer[i]);
    return first[i] || (clash ? '' : longer[i]) || String(i + 1);
  });
}

/** So a circle near the bottom of the page still says whose it is. */
function initials(name = ''): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const first = (word = '') => [...word].find((c) => /[\p{L}\p{N}]/u.test(c)) ?? '';
  return (first(words[0]) + (words.length > 1 ? first(words[words.length - 1]) : '')).toUpperCase();
}
