import type { GameReport, PlayerGame, PlayerReport, ReportView } from '@qbsheet/hub-types';
import {
  answers,
  column,
  Figures,
  half,
  Heads,
  Key,
  Missing,
  percent,
  playerId,
  rate,
  Tags,
  teamId,
  To,
  whole,
  Wide,
} from './parts';

export function Individuals({ view }: { view: ReportView }) {
  const grades = view.players.some((p) => p.grade);
  const n = view.rules.tossups;
  const columns = [
    column<PlayerReport>('GP', 'Games played, counting part of a game as part', (p) => half(p.games)),
    ...answers<PlayerReport>(view, (p) => p.counts),
    column<PlayerReport>('TUH', 'Tossups heard', (p) => p.heard),
    column<PlayerReport>('Pts', 'Tossup points', (p) => whole(p.points)),
    column<PlayerReport>('PPG', 'Points per game', (p) => rate(p.points_per_game, 2)),
    column<PlayerReport>(`PP${n}TUH`, `Points per ${n} tossups heard`, (p) => rate(p.per_regulation, 2)),
    column<PlayerReport>('Team%', 'Share of the team’s tossup points', (p) => percent(p.share)),
  ];
  return (
    <>
      <Wide>
        <table className="stat">
          <thead>
            <tr>
              <th scope="col">
                <span className="sr">Rank</span>
              </th>
              <th scope="col" className="name">
                Player
              </th>
              {grades && (
                <th scope="col" className="name">
                  Grade
                </th>
              )}
              <th scope="col" className="name">
                Team
              </th>
              <Heads columns={columns} />
            </tr>
          </thead>
          <tbody>
            {view.players.map((p) => (
              <tr key={`${p.team}/${p.name}`}>
                <td>{p.shared ? `${p.rank}=` : p.rank}</td>
                <th scope="row">
                  <To page="players" id={playerId(p.team, p.name)}>
                    {p.name}
                  </To>
                  <Tags tags={p.tags} />
                </th>
                {grades && <td className="name">{p.grade}</td>}
                <td className="name">
                  <To page="teams" id={teamId(p.team)}>
                    {p.team_name}
                  </To>
                </td>
                <Figures columns={columns} row={p} />
              </tr>
            ))}
          </tbody>
        </table>
      </Wide>
      <Missing view={view} />
      <Key columns={columns} />
    </>
  );
}

interface Line {
  game: GameReport;
  me: 0 | 1;
  line: PlayerGame;
}

export function PlayerDetail({ view }: { view: ReportView }) {
  const columns = [
    column<Line>('TUH', 'Tossups heard', (l) => l.line.heard),
    ...answers<Line>(view, (l) => l.line.counts),
    column<Line>('Pts', 'Tossup points', (l) => whole(l.line.points)),
  ];
  const teams = view.teams.map((t) => t.line);
  return (
    <>
      <nav className="jump" aria-label="Teams">
        {teams.map((t) => (
          <To key={t.team} page="players" id={`players-${t.team}`}>
            {t.name}
          </To>
        ))}
      </nav>
      {teams.map((t) => (
        <section key={t.team} id={`players-${t.team}`}>
          <h2>{t.name}</h2>
          {view.players
            .filter((p) => p.team === t.team)
            .map((p) => {
              const lines = view.games.flatMap((game): Line[] => {
                const me = game.sides[0].team === t.team ? 0 : game.sides[1].team === t.team ? 1 : null;
                const line =
                  me !== null &&
                  game.sides[me].players.find((x) => x.name.toLowerCase() === p.name.toLowerCase());
                return line && me !== null ? [{ game, me, line }] : [];
              });
              return (
                <div className="group" key={p.name} id={playerId(p.team, p.name)}>
                  <Wide>
                    <table className="stat">
                      <caption>
                        {p.name}
                        <small>
                          {[p.grade, `${rate(p.points_per_game, 2)} points per game`]
                            .filter(Boolean)
                            .join(', ')}
                        </small>
                      </caption>
                      <thead>
                        <tr>
                          <th scope="col">Rd</th>
                          <th scope="col" className="name">
                            Opponent
                          </th>
                          <th scope="col" className="name">
                            Result
                          </th>
                          <Heads columns={columns} />
                        </tr>
                      </thead>
                      <tbody>
                        {lines.map((l) => (
                          <tr key={l.game.id}>
                            <td>{l.game.round}</td>
                            <Against game={l.game} me={l.me} />
                            <Figures columns={columns} row={l} />
                          </tr>
                        ))}
                        <tr className="total">
                          <td />
                          <th scope="row">Total</th>
                          <td />
                          <td>{p.heard}</td>
                          {p.counts.map((c, i) => (
                            <td key={i}>{c}</td>
                          ))}
                          <td>{whole(p.points)}</td>
                        </tr>
                      </tbody>
                    </table>
                  </Wide>
                </div>
              );
            })}
        </section>
      ))}
      <Missing view={view} />
      <Key columns={[{ short: 'Rd', long: 'Round' }, ...columns]} />
    </>
  );
}

/** Two cells: who it was against, and how it ended. */
export function Against({ game, me }: { game: GameReport; me: 0 | 1 }) {
  const them = game.sides[1 - me];
  const how = game.winner === me ? 'W' : game.winner === null && !game.forfeit ? 'T' : 'L';
  return (
    <>
      <th scope="row">
        <To page="teams" id={teamId(them.team)}>
          {them.name}
        </To>
      </th>
      <td className="name">
        <To page="scoreboard" id={`game-${game.id}`}>
          {how} {game.forfeit ? 'by forfeit' : `${whole(game.sides[me].points)}–${whole(them.points)}`}
          {game.overtime && ' OT'}
        </To>
      </td>
    </>
  );
}
