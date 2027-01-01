import type {
  GameReport,
  PacketReport,
  PlayerGame,
  QuestionReport,
  ReportView,
  RoundReport,
} from '@qbsheet/hub-types';
import { list } from '../ui/words';
import {
  answers,
  shortPart,
  byRound,
  column,
  Figures,
  gameId,
  Heads,
  Key,
  Missing,
  percent,
  playerId,
  rate,
  teamId,
  To,
  whole,
  Wide,
  type Column,
} from './parts';

export function Scoreboard({ view }: { view: ReportView }) {
  const columns = [
    column<PlayerGame>('TUH', 'Tossups heard', (p) => p.heard),
    ...answers<PlayerGame>(view, (p) => p.counts),
    column<PlayerGame>('Pts', 'Tossup points', (p) => whole(p.points)),
  ];
  return (
    <>
      {byRound(view.games).map(([round, games]) => (
        <section key={round}>
          <h2>
            Round {round}
            <small>
              {[...new Set(games.map((g) => g.stage)), games.find((g) => g.packet)?.packet]
                .filter(Boolean)
                .join(', ')}
            </small>
          </h2>
          <div className="games-report">
            {games.map((g) => (
              <Game key={g.id} game={g} columns={columns} view={view} />
            ))}
          </div>
        </section>
      ))}
      <Key columns={columns} />
    </>
  );
}

function Game({
  game: g,
  columns,
  view,
}: {
  game: GameReport;
  columns: Column<PlayerGame>[];
  view: ReportView;
}) {
  const line = [
    g.tiebreaker && 'tiebreaker',
    g.room,
    g.overtime && 'overtime',
    g.forfeit && 'forfeit',
    !g.detailed && !g.forfeit && 'score only',
  ];
  return (
    <article id={gameId(g.id)} className="game-report">
      <h3>
        {g.sides.map((s, i) => (
          <span key={s.team} className={g.winner === i ? 'won' : undefined}>
            <To page="teams" id={teamId(s.team)}>
              {s.name}
            </To>
            {!g.forfeit && <b>{whole(s.points)}</b>}
          </span>
        ))}
      </h3>
      <p className="note">
        {line.filter(Boolean).join(', ')}
        {g.moderator && `. Moderator: ${g.moderator}`}
        {g.scorekeeper && `. Scorekeeper: ${g.scorekeeper}`}
        {g.notes && `. ${g.notes}`}
      </p>
      {g.detailed &&
        g.sides.map((s) => (
          <table key={s.team} className="stat">
            <thead>
              <tr>
                <th scope="col" className="name">
                  {s.name}
                </th>
                <Heads columns={columns} />
              </tr>
            </thead>
            <tbody>
              {s.players.map((p) => (
                <tr key={p.name}>
                  <th scope="row">
                    <To page="players" id={playerId(s.team, p.name)}>
                      {p.name}
                    </To>
                  </th>
                  <Figures columns={columns} row={p} />
                </tr>
              ))}
              {(view.rules.bonuses || view.rules.lightning) && (
                <tr className="total">
                  <th scope="row" colSpan={columns.length + 1}>
                    {[
                      view.rules.bonuses &&
                        `Bonuses: ${s.bonuses_heard} heard, ${whole(s.bonus_points)} points, ${rate(s.per_bonus, 2)} each`,
                      view.rules.bouncebacks && `Bouncebacks: ${whole(s.bounceback_points)} points`,
                      ...(view.parts.length
                        ? view.parts.map((name, i) => `${name}: ${whole(s.parts[i] ?? 0)} points`)
                        : [view.rules.lightning && `Lightning: ${whole(s.lightning)} points`]),
                    ]
                      .filter(Boolean)
                      .join('. ')}
                  </th>
                </tr>
              )}
            </tbody>
          </table>
        ))}
    </article>
  );
}

export function Rounds({ view }: { view: ReportView }) {
  const { rules } = view;
  const n = rules.tossups;
  const packets = view.rounds.some((r) => r.packet);
  const columns = [
    column<RoundReport>('Games', 'Games finished', (r) => r.games),
    column<RoundReport>('PPG', 'Points per team in each game', (r) => rate(r.points_per_team)),
    ...(rules.power !== null
      ? [column<RoundReport>('Pwr%', 'Share of tossups powered', (r) => percent(r.power_rate))]
      : []),
    column<RoundReport>('Conv%', 'Share of tossups answered correctly', (r) => percent(r.conversion)),
    ...(rules.neg !== null
      ? [
          column<RoundReport>(`Neg/${n}`, `Negs by each team per ${n} tossups`, (r) =>
            rate(r.negs_per_regulation, 2),
          ),
        ]
      : []),
    ...(rules.bonuses
      ? [
          column<RoundReport>('PPB', 'Points per bonus', (r) => rate(r.per_bonus, 2)),
          column<RoundReport>('B%', 'Share of bonus points scored', (r) => percent(r.bonus_rate)),
        ]
      : []),
    ...(rules.bouncebacks
      ? [
          column<RoundReport>('BB%', 'Share of missed bonus parts bounced back', (r) =>
            percent(r.bounceback_rate),
          ),
        ]
      : []),
    ...(rules.lightning
      ? [
          column<RoundReport>(
            view.parts.length === 1 ? shortPart(view.parts[0]) : view.parts.length ? 'Other' : 'Ltg',
            `${view.parts.length ? list(view.parts) : 'Lightning'} points per team`,
            (r) => rate(r.lightning_per_team),
          ),
        ]
      : []),
  ];
  return (
    <>
      <Wide>
        <table className="stat snug">
          <thead>
            <tr>
              <th scope="col" className="name">
                Round
              </th>
              <th scope="col" className="name">
                Stage
              </th>
              {packets && (
                <th scope="col" className="name">
                  Packet
                </th>
              )}
              <Heads columns={columns} />
            </tr>
          </thead>
          <tbody>
            {view.rounds.map((r) => (
              <tr key={r.round}>
                <th scope="row">{r.round}</th>
                <td className="name">{r.stage}</td>
                {packets && <td className="name">{r.packet}</td>}
                <Figures columns={columns} row={r} />
              </tr>
            ))}
            {view.overall && (
              <tr className="total">
                <th scope="row" colSpan={packets ? 3 : 2}>
                  All of these rounds
                </th>
                <Figures columns={columns} row={view.overall} />
              </tr>
            )}
          </tbody>
        </table>
      </Wide>
      <Missing view={view} />
      <Key columns={columns} />
    </>
  );
}

/** How every question played: useful to the editors of the set, and for finding a bad one. */
export function Packets({ view }: { view: ReportView }) {
  const columns = [
    column<QuestionReport>('Rooms', 'Rooms that heard it', (q) => q.rooms),
    ...answers<QuestionReport>(view, (q) => q.counts),
    column<QuestionReport>('Dead', 'Rooms where nobody answered it', (q) => q.dead),
    column<QuestionReport>('Conv%', 'Share of rooms that answered it', (q) =>
      percent(q.rooms ? (q.rooms - q.dead) / q.rooms : null),
    ),
    ...(view.rules.bonuses
      ? [
          column<QuestionReport>('BHrd', 'Rooms that heard a bonus after it', (q) => q.bonuses),
          column<QuestionReport>('PPB', 'Points per bonus after it', (q) => rate(q.per_bonus, 2)),
        ]
      : []),
  ];
  const title = (p: PacketReport) => p.name || `Round ${p.round}`;
  return (
    <>
      {view.packets.map((p) => (
        <section key={p.round}>
          <h2>
            {title(p)}
            {p.name && <small>Round {p.round}</small>}
          </h2>
          <Wide>
            <table className="stat snug">
              <thead>
                <tr>
                  <th scope="col" className="name">
                    Tossup
                  </th>
                  <Heads columns={columns} />
                </tr>
              </thead>
              <tbody>
                {p.questions.map((q) => (
                  <tr key={q.number}>
                    <th scope="row">{q.number}</th>
                    <Figures columns={columns} row={q} />
                  </tr>
                ))}
              </tbody>
            </table>
          </Wide>
        </section>
      ))}
      <Key columns={columns} />
    </>
  );
}

export function Highlights({ view }: { view: ReportView }) {
  return (
    <div className="highlights">
      {view.bests.map((b) => (
        <section key={b.title}>
          <h2>{b.title}</h2>
          <ol>
            {b.rows.map((r, i) => (
              <li key={i}>
                <b>{r.value}</b>
                <span>
                  {r.who}
                  <small>
                    <To page="scoreboard" id={gameId(r.game)}>
                      {r.detail}
                    </To>
                  </small>
                </span>
              </li>
            ))}
          </ol>
        </section>
      ))}
    </div>
  );
}
