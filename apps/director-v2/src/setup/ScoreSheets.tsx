import { answerValues } from './rules';
import { Fragment, type CSSProperties } from 'react';
import type { RoomCard, RoomGame, RoomRules, RoomTeam, Rules } from '@qbsheet/hub-types';
import { points } from '../ui/words';

/** Room for a few players nobody told Director about. */
const COLUMNS = 6;
/** Tiebreakers and replacements, below the last tossup. */
const EXTRA_ROWS = 3;

/** One page for each game known so far, then a blank one for each room in case plans change. */
export function ScoreSheets({ rooms }: { rooms: RoomCard[] }) {
  return rooms.flatMap(({ id, name, paper }) => {
    if (!paper) return [];
    const left = paper.games.filter((g) => g.state === 'later' || g.state === 'ready');
    return [...left, null].map((game) => (
      <ScoreSheet key={`${id}-${game?.id ?? 'blank'}`} paper={paper} room={name} game={game} />
    ));
  });
}

interface Line {
  /** A row across the page, for a break or the start of a part. */
  title?: string;
  tossup?: number;
  turn?: number;
}

/** Every row of the page, in the order the game is played. */
function lines(rules: RoomRules | Rules): Line[] {
  const spare = Array.from({ length: EXTRA_ROWS }, (): Line => ({}));
  const numbered = (from: number, n: number) =>
    Array.from({ length: n }, (_, i): Line => ({ tossup: from + i }));
  if (!rules.parts?.length) {
    const half = rules.halves && !rules.timed ? Math.floor(rules.tossups / 2) : 0;
    return half
      ? [...numbered(1, half), { title: 'Halftime' }, ...numbered(half + 1, rules.tossups - half), ...spare]
      : [...numbered(1, rules.tossups), ...spare];
  }
  let next = 1;
  return [
    ...rules.parts.flatMap((p, i, all): Line[] => {
      const then = p.then && i < all.length - 1 ? [{ title: p.then }] : [];
      if (p.kind === 'tossups') {
        const from = next;
        next += p.count;
        const mixed = all.some((x) => x.kind === 'tossups' && x.bonuses !== p.bonuses);
        return [
          ...(mixed
            ? [{ title: p.bonuses ? 'Tossups with bonuses' : 'Tossups, no bonuses' }]
            : all[i - 1]?.kind === 'turns'
              ? [{ title: 'Tossups' }]
              : []),
          ...numbered(from, p.count),
          ...then,
        ];
      }
      const worth = [
        p.answers > 1 && `${p.answers} answers in a turn`,
        `${p.points} points each`,
        p.sweep > 0 && `${p.sweep} more for all of them`,
        p.rebound && 'the other team may answer what is missed',
      ].filter(Boolean);
      return [
        { title: `${p.name}: ${worth.join(', ')}` },
        ...Array.from({ length: p.each }, (_, k): Line => ({ turn: k + 1 })),
        ...then,
      ];
    }),
    ...spare,
  ];
}

function ScoreSheet({
  paper: { tournament, rules: current },
  room,
  game,
}: {
  paper: NonNullable<RoomCard['paper']>;
  room: string;
  game: RoomGame | null;
}) {
  // A game that began under earlier rules is finished under them, on paper too.
  const rules = game?.rules ?? current;
  const values = answerValues(rules);
  const teams: (RoomTeam | null)[] = game ? game.teams : [null, null];
  const rows = lines(rules);
  /** Long games get shorter rows, so that one game is always one page. */
  const height = Math.min(6.6, 182 / (rows.length + values.length));
  const each = (row: string, cell: (key: string, end: boolean) => React.ReactNode) =>
    teams.flatMap((_, t) =>
      Array.from({ length: COLUMNS + (rules.bonuses ? 2 : 1) }, (_, i) =>
        cell(`${row}-${t}-${i}`, i === 0 && t === 1),
      ),
    );
  return (
    <article className="score-sheet" style={{ '--row': `${height}mm` } as CSSProperties}>
      <header>
        <b>{tournament}</b>
        <span>
          {game ? `Round ${game.round}` : 'Round ______'}
          {game?.division && `, ${game.division}`}
        </span>
        <span>{room}</span>
        <span>Moderator {game?.moderator ?? '________________'}</span>
        <span>Scorekeeper {game?.scorekeeper ?? '________________'}</span>
      </header>
      <table>
        <thead>
          <tr>
            <th rowSpan={2}>#</th>
            {teams.map((team, t) => (
              <th
                key={t}
                colSpan={COLUMNS + (rules.bonuses ? 2 : 1)}
                className={t ? 'paper-team end' : 'paper-team'}
              >
                {team?.name ?? 'Team'}
              </th>
            ))}
          </tr>
          <tr className="paper-players">
            {teams.flatMap((team, t) => [
              ...Array.from({ length: COLUMNS }, (_, i) => (
                <th key={`${t}-${i}`} className={!i && t ? 'end' : undefined}>
                  <span>{team?.players[i]}</span>
                </th>
              )),
              rules.bonuses && (
                <th key={`${t}-bonus`}>
                  <span>Bonus</span>
                </th>
              ),
              <th key={`${t}-score`}>
                <span>Score</span>
              </th>,
            ])}
          </tr>
        </thead>
        <tbody>
          {rows.map((line, i) =>
            line.title ? (
              <tr key={i} className="paper-part">
                <th colSpan={1 + teams.length * (COLUMNS + (rules.bonuses ? 2 : 1))}>{line.title}</th>
              </tr>
            ) : line.turn ? (
              <tr key={i}>
                <th>{line.turn}</th>
                {teams.map((_, t) => (
                  <Fragment key={t}>
                    <td colSpan={COLUMNS + (rules.bonuses ? 1 : 0)} className={t ? 'end' : undefined} />
                    <td />
                  </Fragment>
                ))}
              </tr>
            ) : (
              <tr key={i} className={line.tossup && line.tossup % 5 === 0 ? 'fifth' : undefined}>
                <th>{line.tossup}</th>
                {each(`row${i}`, (key, end) => (
                  <td key={key} className={end ? 'end' : undefined} />
                ))}
              </tr>
            ),
          )}
        </tbody>
        <tfoot>
          {values.map((v) => (
            <tr key={v}>
              <th>{points(v)}s</th>
              {each(`total${v}`, (key, end) => (
                <td key={key} className={end ? 'end' : undefined} />
              ))}
            </tr>
          ))}
        </tfoot>
      </table>
      <footer>
        {teams.map((team, t) => (
          <span key={t}>{team?.name ?? 'Team'} final score ________</span>
        ))}
        {(rules.timeouts ?? 0) > 0 && (
          <span>Timeouts {'☐'.repeat(Math.min(rules.timeouts ?? 0, 5) * 2)}</span>
        )}
        <span>☐ Protest</span>
      </footer>
      <p>
        In a player’s column, write {values.map(points).join(', ')} for each tossup answered. Bring this sheet
        to the tournament director after the game.
      </p>
    </article>
  );
}
