import { Fragment } from 'react';
import type { SetupView } from '@qbsheet/hub-types';
import { clock, longDate } from '../ui/words';
import { byesOf, packetsOf, stageOf } from '../setup/rounds';
import { Letterhead, Paper } from './Paper';

/** The whole schedule: a table while every room fits across a page, and a block for each round after that. */
export function SchedulePaper({ view }: { view: SetupView }) {
  const { schedule, details } = view;
  const used = view.rooms.filter((r) => schedule.some((s) => s.games.some((g) => g.room === r.id)));
  const byes = schedule.some((s) => s.byes.length > 0);
  const divided = view.divisions.length > 0;
  const stages = new Set(schedule.map(stageOf)).size > 1;
  const across = 1 + used.length + Number(byes);
  const title = `${view.name} - Schedule`;
  const head = (
    <Letterhead name={view.name} details={[longDate(details.date), details.place]}>
      Schedule
    </Letterhead>
  );
  const starts = (i: number) => stages && stageOf(schedule[i]) !== (i ? stageOf(schedule[i - 1]) : undefined);

  if (used.length > 7) {
    return (
      <Paper title={title}>
        {head}
        {schedule.map((s, i) => (
          <Fragment key={s.round}>
            {starts(i) && <h2 className="paper-stage">{stageOf(s)}</h2>}
            <section className="round-block">
              <h3>
                Round {s.round}
                {s.planned !== null && <small>{clock(s.planned)}</small>}
                {packetsOf(s).map((p) => (
                  <small key={p}>{p}</small>
                ))}
              </h3>
              <ul>
                {s.games.map((g) => (
                  <li key={g.id}>
                    <b>{g.room_name}</b>
                    <span>{g.names[0]}</span>
                    <span>{g.names[1]}</span>
                    {g.division && <small>{g.division.name}</small>}
                  </li>
                ))}
              </ul>
              {s.byes.length > 0 && <p>Bye: {byesOf(s).join(', ')}</p>}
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
      <table className={divided ? 'paper-table schedule-paper divided' : 'paper-table schedule-paper'}>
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
                  <th colSpan={across}>{stageOf(s)}</th>
                </tr>
              )}
              <tr>
                <th scope="row">
                  {s.round}
                  {s.planned !== null && <small>{clock(s.planned)}</small>}
                  {packetsOf(s).map((p) => (
                    <small key={p}>{p}</small>
                  ))}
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
                    {divided && <small>{s.games.find((g) => g.room === r.id)?.division?.name}</small>}
                  </td>
                ))}
                {byes && (
                  <td>
                    {byesOf(s).map((b) => (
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
