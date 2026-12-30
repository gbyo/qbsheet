/** A scoresheet while it is being typed. Everything is text until it is saved, so a field can be empty. */
import type { Scoresheet, SheetTeam, SheetView } from '@qbsheet/hub-types';

export interface BoxPlayer {
  name: string;
  /** On the team's list, so the name is not typed here. */
  listed: boolean;
  heard: string;
  /** In the order of `SheetView.values`. */
  counts: string[];
}
export interface BoxTeam {
  players: BoxPlayer[];
  bonus: string;
  bounceback: string;
  /** Points in each part that is not tossups, or one figure for them all. */
  lightning: string[];
  /** Bonuses heard, when the answers do not say. */
  bonuses: string;
  overtime: string[];
}
export interface Box {
  tossups: string;
  overtime: string;
  teams: BoxTeam[];
  moderator: string;
  scorekeeper: string;
  notes: string;
}

/** The figures to ask for besides tossups and bonuses. */
export const partNames = (view: SheetView) => {
  const named = view.rules.parts.flatMap((p) => (p.kind === 'turns' ? [p.name] : []));
  // Two parts with the same name are one figure, as they are in the reports. Capitals do not tell them apart.
  const key = (name: string) => name.replace(/[A-Z]/g, (c) => c.toLowerCase());
  const once = named.filter((name, i) => named.findIndex((other) => key(other) === key(name)) === i);
  return once.length ? once : view.rules.lightning ? ['Lightning'] : [];
};

export const number = (text: string) => {
  const n = Number(text.trim().replace('−', '-'));
  return Number.isInteger(n) ? n : 0;
};
const shown = (n: number) => (n ? String(n) : '');
const blank = (view: SheetView): BoxPlayer => ({
  name: '',
  listed: false,
  heard: '',
  counts: view.values.map(() => ''),
});

export function startBox(view: SheetView): Box {
  const { sheet, values, rules, filled } = view;
  const each = (counts: [number, number][]) =>
    values.map((v) => shown(counts.find(([value]) => value === v)?.[1] ?? 0));
  return {
    tossups: String(sheet.tossups),
    overtime: shown(sheet.overtime),
    moderator: sheet.moderator,
    scorekeeper: sheet.scorekeeper,
    notes: sheet.notes,
    teams: sheet.teams.map((team) => ({
      players: [
        ...team.players.map((p) => ({
          name: p.name,
          listed: true,
          // With nobody to sit out, everyone heard every tossup.
          heard: !filled && team.players.length <= rules.players ? String(sheet.tossups) : shown(p.heard),
          counts: each(p.counts),
        })),
        blank(view),
      ],
      bonus: filled ? String(team.bonus_points) : '',
      bounceback: shown(team.bounceback_points),
      lightning: view.rules.parts.length
        ? partNames(view).map((_, i) => shown(team.parts[i] ?? 0))
        : [shown(team.lightning)],
      bonuses: team.bonuses === null ? '' : String(team.bonuses),
      overtime: each(team.overtime),
    })),
  };
}

/** There is always an empty line for a player who is not on the list. */
export function withBlank(view: SheetView, players: BoxPlayer[]): BoxPlayer[] {
  return players[players.length - 1]?.name.trim() ? [...players, blank(view)] : players;
}

const answered = (p: BoxPlayer) => p.counts.some((c) => number(c) > 0);
/** Someone who answered was playing, and usually for the whole game. */
export const heardBy = (box: Box, p: BoxPlayer) => p.heard.trim() || (answered(p) ? box.tossups : '');
export const playerPoints = (view: SheetView, p: BoxPlayer) =>
  p.counts.reduce((sum, c, i) => sum + number(c) * view.values[i], 0);

/** Some tossups have no bonus, so nobody can count them from the answers. */
export const bonusesVary = ({ rules: r }: SheetView) =>
  r.bonuses && (r.bonus_limit !== null || r.parts.some((p) => p.kind === 'tossups' && !p.bonuses));

export function bonusesHeard(view: SheetView, team: BoxTeam) {
  const right = (counts: string[]) =>
    counts.reduce((sum, c, i) => sum + (view.values[i] > 0 ? number(c) : 0), 0);
  const all = team.players.reduce((sum, p) => sum + right(p.counts), 0);
  return Math.max(all - (view.rules.overtime_bonuses ? 0 : right(team.overtime)), 0);
}

export function total(view: SheetView, box: Box, i: number) {
  const { players, bonus, bounceback, lightning } = box.teams[i];
  const extra = number(bonus) + number(bounceback) + lightning.reduce((n, l) => n + number(l), 0);
  return players.reduce((sum, p) => sum + playerPoints(view, p), extra);
}

export function readBox(view: SheetView, box: Box): Scoresheet {
  const counts = (typed: string[]) =>
    view.values.map((v, i): [number, number] => [v, number(typed[i])]).filter(([, n]) => n > 0);
  const overtime = number(box.overtime);
  const team = (t: BoxTeam): SheetTeam => ({
    // A used line with no name is sent too, so that Director can ask for one.
    players: t.players
      .filter((p) => p.name.trim() || p.heard.trim() || answered(p))
      .map((p) => ({ name: p.name.trim(), heard: number(heardBy(box, p)), counts: counts(p.counts) })),
    bonus_points: number(t.bonus),
    bounceback_points: number(t.bounceback),
    lightning: t.lightning.reduce((n, l) => n + number(l), 0),
    parts: view.rules.parts.length ? t.lightning.map(number) : [],
    bonuses: bonusesVary(view) && t.bonuses.trim() ? number(t.bonuses) : null,
    overtime: overtime ? counts(t.overtime) : [],
  });
  return {
    tossups: number(box.tossups),
    overtime,
    teams: [team(box.teams[0]), team(box.teams[1])],
    moderator: box.moderator,
    scorekeeper: box.scorekeeper,
    notes: box.notes,
  };
}
