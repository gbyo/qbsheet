import type { RoomCard, RoomGame, RoomTeam } from '@qbsheet/hub-types';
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
  const values = [rules.super_power, rules.power, rules.tossup, rules.neg].filter((v) => v !== null);
  const teams: (RoomTeam | null)[] = game ? game.teams : [null, null];
  const each = (row: string, cell: (key: string, end: boolean) => React.ReactNode) =>
    teams.flatMap((_, t) =>
      Array.from({ length: COLUMNS + (rules.bonuses ? 2 : 1) }, (_, i) =>
        cell(`${row}-${t}-${i}`, i === 0 && t === 1),
      ),
    );
  return (
    <article className="score-sheet">
      <header>
        <b>{tournament}</b>
        <span>{game ? `Round ${game.round}` : 'Round ______'}</span>
        <span>{room}</span>
        <span>Scorekeeper ____________________</span>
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
          {Array.from({ length: rules.tossups + EXTRA_ROWS }, (_, i) => (
            <tr key={i}>
              <th>{i < rules.tossups ? i + 1 : ''}</th>
              {each(`row${i}`, (key, end) => (
                <td key={key} className={end ? 'end' : undefined} />
              ))}
            </tr>
          ))}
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
        <span>☐ Protest</span>
      </footer>
      <p>
        In a player’s column, write {values.map(points).join(', ')} for each tossup answered. Bring this sheet
        to the tournament director after the game.
      </p>
    </article>
  );
}
