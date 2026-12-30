import type { GameReport, PlayerReport, ReportView, SideReport } from '@qbsheet/hub-types';
import { Against } from './Individuals';
import {
  answers,
  column,
  extras,
  Figures,
  half,
  Heads,
  Key,
  Missing,
  pct,
  playerId,
  rate,
  Tags,
  teamColumns,
  teamId,
  To,
  whole,
  Wide,
} from './parts';

interface Line {
  game: GameReport;
  me: 0 | 1;
  side: SideReport;
}

export function TeamDetail({ view }: { view: ReportView }) {
  const { rules } = view;
  const games = [
    ...answers<Line>(view, (l) => l.side.counts),
    column<Line>('TUH', 'Tossups heard', (l) => l.game.tossups ?? '–'),
    ...(rules.bonuses
      ? [
          column<Line>('BHrd', 'Bonuses heard', (l) => l.side.bonuses_heard),
          column<Line>('BPts', 'Bonus points', (l) => whole(l.side.bonus_points)),
          column<Line>('PPB', 'Points per bonus', (l) => rate(l.side.per_bonus, 2)),
        ]
      : []),
    ...(rules.bouncebacks
      ? [column<Line>('BBPts', 'Bounceback points', (l) => whole(l.side.bounceback_points))]
      : []),
    ...extras<Line>(
      view,
      'points',
      (l) => whole(l.side.lightning),
      (l, i) => whole(l.side.parts[i] ?? 0),
    ),
  ];
  const n = rules.tossups;
  const people = [
    column<PlayerReport>('GP', 'Games played, counting part of a game as part', (p) => half(p.games)),
    ...answers<PlayerReport>(view, (p) => p.counts),
    column<PlayerReport>('TUH', 'Tossups heard', (p) => p.heard),
    column<PlayerReport>('Pts', 'Tossup points', (p) => whole(p.points)),
    column<PlayerReport>('PPG', 'Points per game', (p) => rate(p.points_per_game, 2)),
    column<PlayerReport>(`PP${n}TUH`, `Points per ${n} tossups heard`, (p) => rate(p.per_regulation, 2)),
  ];
  const totals = teamColumns(
    view,
    view.teams.some((t) => t.line.ties > 0),
  );
  return (
    <>
      <nav className="jump" aria-label="Teams">
        {view.teams.map((t) => (
          <To key={t.line.team} page="teams" id={teamId(t.line.team)}>
            {t.line.name}
          </To>
        ))}
      </nav>
      {view.teams.map((t) => {
        const id = t.line.team;
        const lines = view.games.flatMap((game): Line[] => {
          const me = game.sides[0].team === id ? 0 : game.sides[1].team === id ? 1 : null;
          return me === null ? [] : [{ game, me, side: game.sides[me] }];
        });
        const mine = view.players.filter((p) => p.team === id);
        return (
          <section key={id} id={teamId(id)} className="team-report">
            <h2>
              {t.line.name}
              <Tags tags={t.line.tags} />
            </h2>
            <p className="note">
              {[
                ...t.path,
                t.opponents_win_rate !== null &&
                  `Opponents won ${pct(t.opponents_win_rate)} of their other games`,
              ]
                .filter(Boolean)
                .join('. ')}
            </p>
            {lines.length > 0 && (
              <Wide>
                <table className="stat">
                  <caption>Games</caption>
                  <thead>
                    <tr>
                      <th scope="col">Rd</th>
                      <th scope="col" className="name">
                        Opponent
                      </th>
                      <th scope="col" className="name">
                        Result
                      </th>
                      <Heads columns={games} />
                    </tr>
                  </thead>
                  <tbody>
                    {lines.map((l) => (
                      <tr key={l.game.id}>
                        <td>{l.game.round}</td>
                        <Against game={l.game} me={l.me} />
                        {l.game.detailed ? (
                          <Figures columns={games} row={l} />
                        ) : (
                          <td className="note name" colSpan={games.length}>
                            {l.game.forfeit ? '' : 'Score only'}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Wide>
            )}
            <Wide>
              <table className="stat">
                <caption>Total</caption>
                <thead>
                  <tr>
                    <Heads columns={totals} />
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <Figures columns={totals} row={t.line} />
                  </tr>
                </tbody>
              </table>
            </Wide>
            {mine.length > 0 && (
              <Wide>
                <table className="stat">
                  <caption>Players</caption>
                  <thead>
                    <tr>
                      <th scope="col" className="name">
                        Player
                      </th>
                      <Heads columns={people} />
                    </tr>
                  </thead>
                  <tbody>
                    {mine.map((p) => (
                      <tr key={p.name}>
                        <th scope="row">
                          <To page="players" id={playerId(id, p.name)}>
                            {p.name}
                          </To>
                          {p.grade && <small>{p.grade}</small>}
                          <Tags tags={p.tags} />
                        </th>
                        <Figures columns={people} row={p} />
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Wide>
            )}
          </section>
        );
      })}
      <Missing view={view} />
      <Key columns={[{ short: 'Rd', long: 'Round' }, ...games, ...people, ...totals]} />
    </>
  );
}
