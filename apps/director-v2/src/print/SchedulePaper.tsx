import { Fragment } from 'react';
import type { SetupView } from '@qbsheet/hub-types';
import { clock, longDate } from '../ui/words';
import { Letterhead, Paper } from './Paper';

/** The whole schedule: a table while every room fits across a page, and a block for each round after that. */
export function SchedulePaper({ view }: { view: SetupView }) {
  const { schedule, details } = view;
  const used = view.rooms.filter((r) => schedule.some((s) => s.games.some((g) => g.room === r.id)));
  const byes = schedule.some((s) => s.byes.length > 0);
  const packets = schedule.some((s) => s.packet);
  const stages = new Set(schedule.map((s) => s.stage)).size > 1;
  const across = 1 + used.length + Number(byes);
  const title = `${view.name} - Schedule`;
  const head = (
    <Letterhead name={view.name} details={[longDate(details.date), details.place]}>
      Schedule
    </Letterhead>
  );
  const starts = (i: number) => stages && schedule[i].stage !== schedule[i - 1]?.stage;

  if (used.length > 7) {
    return (
      <Paper title={title}>
        {head}
        {schedule.map((s, i) => (
          <Fragment key={s.round}>
            {starts(i) && <h2 className="paper-stage">{s.stage}</h2>}
            <section className="round-block">
              <h3>
                Round {s.round}
                {s.planned !== null && <small>{clock(s.planned)}</small>}
                {s.packet && <small>{s.packet}</small>}
              </h3>
              <ul>
                {s.games.map((g) => (
                  <li key={g.id}>
                    <b>{g.room_name}</b>
                    <span>{g.names[0]}</span>
                    <span>{g.names[1]}</span>
                  </li>
                ))}
              </ul>
              {s.byes.length > 0 && <p>Bye: {s.byes.join(', ')}</p>}
            </section>
            {s.then && <p className="paper-break">{s.then}</p>}
          </Fragment>
        ))}
      </Paper>
    );
  }
  return (
    <Paper title={title} wide>
      {head}
      <table className="paper-table schedule-paper">
        <thead>
          <tr>
            <th scope="col" className="round">
              Round
            </th>
            {used.map((r) => (
              <th key={r.id} scope="col">
                {r.name}
              </th>
            ))}
            {byes && <th scope="col">Bye</th>}
          </tr>
        </thead>
        <tbody>
          {schedule.map((s, i) => (
            <Fragment key={s.round}>
              {starts(i) && (
                <tr className="paper-stage">
                  <th colSpan={across}>{s.stage}</th>
                </tr>
              )}
              <tr>
                <th scope="row">
                  {s.round}
                  {s.planned !== null && <small>{clock(s.planned)}</small>}
                  {packets && s.packet && <small>{s.packet}</small>}
                </th>
                {used.map((r) => (
                  <td key={r.id}>
                    {s.games
                      .filter((g) => g.room === r.id)
                      .flatMap((g) => [
                        ...(g.tiebreaker ? ['Tiebreaker:'] : g.if_needed ? ['If needed:'] : []),
                        ...g.names,
                      ])
                      .map((n, k) => (
                        <span key={k}>{n}</span>
                      ))}
                  </td>
                ))}
                {byes && (
                  <td>
                    {s.byes.map((b) => (
                      <span key={b}>{b}</span>
                    ))}
                  </td>
                )}
              </tr>
              {s.then && (
                <tr className="paper-break">
                  <th colSpan={across}>{s.then}</th>
                </tr>
              )}
            </Fragment>
          ))}
        </tbody>
      </table>
    </Paper>
  );
}
