import { createContext, useContext, type ReactNode } from 'react';
import type { ReportView, Tag, TeamLine } from '@qbsheet/hub-types';

export type PageId =
  | 'standings'
  | 'individuals'
  | 'scoreboard'
  | 'teams'
  | 'players'
  | 'rounds'
  | 'head-to-head'
  | 'packets'
  | 'highlights'
  | 'awards';

/** How a link to another report behaves: a button in the app, a real link on a published page. */
export const Going = createContext<((page: PageId, id: string) => string | (() => void)) | null>(null);

export function To({ page, id, children }: { page: PageId; id: string; children: ReactNode }) {
  const going = useContext(Going)?.(page, id);
  if (typeof going === 'string') return <a href={going}>{children}</a>;
  return going ? (
    <button type="button" className="to" onClick={going}>
      {children}
    </button>
  ) : (
    <>{children}</>
  );
}

const real = (s: string) => s.replace('-', '−');
export const whole = (n: number) => real(String(n));
/** One or two decimals, or a dash when there is nothing to divide by. */
export const rate = (n: number | null, places = 1) => (n === null ? '–' : real(n.toFixed(places)));
export const percent = (n: number | null) => (n === null ? '–' : `${(n * 100).toFixed(1)}%`);
/** ".750", the way records are written in standings. */
export const pct = (n: number | null) => (n === null ? '–' : n.toFixed(3).replace(/^0/, ''));
export const half = (n: number) => String(Math.round(n * 100) / 100);

export const teamId = (team: number) => `team-${team}`;
export const gameId = (game: number) => `game-${game}`;
export const playerId = (team: number, name: string) =>
  `player-${team}-${name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-')}`;

const TAGS: Record<Tag, [string, string]> = {
  'small-school': ['SS', 'Small school'],
  'junior-varsity': ['JV', 'Junior varsity'],
  undergraduate: ['UG', 'Undergraduate'],
  'division-two': ['D2', 'Division II'],
};
export const Tags = ({ tags }: { tags: Tag[] }) => (
  <>
    {tags.map((t) => (
      <abbr key={t} className="tag" title={TAGS[t][1]}>
        {TAGS[t][0]}
      </abbr>
    ))}
  </>
);

/** A column of figures: its short name, what that stands for, and how to fill it in. */
/** What a part is called above a narrow column. Every name the app suggests fits whole. */
export const shortPart = (name: string) => (name.length > 10 ? `${name.slice(0, 9).trim()}…` : name);

/** A column for each part of the game that is not tossups, or one for lightning rounds. */
export function extras<T>(
  view: ReportView,
  how: string,
  all: (row: T) => ReactNode,
  one: (row: T, part: number) => ReactNode,
): Column<T>[] {
  if (view.parts.length) {
    return view.parts.map((name, i) => {
      return column<T>(shortPart(name), `${name} ${how}`, (row) => one(row, i));
    });
  }
  return view.rules.lightning ? [column<T>('Ltg', `Lightning ${how}`, all)] : [];
}

/** The same report over one part of the day, or over all of it. */
export function within(view: ReportView, name: string | null): ReportView {
  const section = view.sections.find((s) => s.name === name);
  if (!section) return view;
  const games = view.games.filter((g) => section.stages.includes(g.stage));
  const rounds = new Set(games.map((g) => g.round));
  return {
    ...view,
    ...section,
    name: view.name,
    stages: view.stages.filter((s) => section.stages.includes(s.name)),
    games,
    rounds: view.rounds.filter((r) => rounds.has(r.round)),
    // Places traded by the director are final places, which only the last part of the day has.
    swaps: section === view.sections[view.sections.length - 1] ? view.swaps : [],
    sections: [],
  };
}

export interface Column<T> {
  short: string;
  long: string;
  value: (row: T) => ReactNode;
}
export const column = <T,>(short: string, long: string, value: Column<T>['value']): Column<T> => ({
  short,
  long,
  value,
});

/** "Powers (15)" and so on, for the counts every table has. */
export function answers<T>(view: ReportView, counts: (row: T) => number[]): Column<T>[] {
  const { power, super_power, tossup, neg } = view.rules;
  const names = new Map([
    [super_power, 'Superpowers'],
    [power, 'Powers'],
    [tossup, 'Tossups answered for the usual points'],
    [neg, 'Negs'],
  ]);
  return view.values.map((v, i) =>
    column(whole(v), `${names.get(v) ?? 'Tossups'} (${whole(v)} points)`, (row) => counts(row)[i] || 0),
  );
}

/** A team's whole line, leaving out whatever this tournament does not have. */
export function teamColumns(view: ReportView, ties: boolean): Column<TeamLine>[] {
  const { rules } = view;
  const all: (Column<TeamLine> | false)[] = [
    column('W', 'Wins', (l) => l.wins),
    column('L', 'Losses', (l) => l.losses),
    ties && column('T', 'Ties', (l) => l.ties),
    column('Pct', 'Share of games won', (l) => pct(l.win_rate)),
    column('PPG', 'Points per game', (l) => rate(l.points_per_game)),
    column('PAPG', 'Points against per game', (l) => rate(l.against_per_game)),
    column('Mrg', 'Average margin', (l) =>
      l.points_per_game === null || l.against_per_game === null
        ? '–'
        : rate(l.points_per_game - l.against_per_game),
    ),
    ...answers<TeamLine>(view, (l) => l.counts),
    column('TUH', 'Tossups heard', (l) => l.heard),
    column(`PP${rules.tossups}TUH`, `Points per ${rules.tossups} tossups heard, without overtime`, (l) =>
      rate(l.per_regulation),
    ),
    rules.bonuses && column('BHrd', 'Bonuses heard', (l) => l.bonuses_heard),
    rules.bonuses && column('BPts', 'Bonus points', (l) => whole(l.bonus_points)),
    rules.bonuses && column('PPB', 'Points per bonus', (l) => rate(l.per_bonus, 2)),
    rules.bouncebacks &&
      column('BB%', 'Share of the other team’s missed bonus parts answered', (l) =>
        percent(l.bounceback_rate),
      ),
    ...extras<TeamLine>(
      view,
      'points per game',
      (l) => rate(l.lightning_per_game),
      (l, i) => rate(l.parts[i] ?? null),
    ),
  ];
  return all.filter((c) => c !== false);
}

export function Figures<T>({ columns, row }: { columns: Column<T>[]; row: T }) {
  return columns.map((c, i) => <td key={i}>{c.value(row)}</td>);
}
export function Heads<T>({ columns }: { columns: Column<T>[] }) {
  return columns.map((c, i) => (
    <th key={i} scope="col">
      <abbr title={c.long}>{c.short}</abbr>
    </th>
  ));
}

/** What the short names stand for. A pointer that rests on one says it too, but paper has no pointer. */
export function Key({ columns }: { columns: { short: string; long: string }[] }) {
  const seen = new Set<string>();
  return (
    <dl className="key">
      {columns
        .filter((c) => !seen.has(c.short) && seen.add(c.short))
        .map((c) => (
          <div key={c.short}>
            <dt>{c.short}</dt>
            <dd>{c.long}</dd>
          </div>
        ))}
    </dl>
  );
}

/** Tables with this many columns scroll sideways by themselves on a narrow screen. */
export const Wide = ({ children }: { children: ReactNode }) => <div className="stat-wide">{children}</div>;

export function Missing({ view }: { view: ReportView }) {
  if (!view.typed) return null;
  return (
    <p className="note">
      {view.typed === 1 ? '1 game was' : `${view.typed} games were`} typed in as a score only. Wins, losses
      and points count {view.typed === 1 ? 'it' : 'them'}, but tossup, bonus and player figures cannot.
    </p>
  );
}

export const byRound = <T extends { round: number }>(all: T[]) =>
  [...new Set(all.map((g) => g.round))]
    .sort((a, b) => a - b)
    .map((r) => [r, all.filter((g) => g.round === r)] as const);
