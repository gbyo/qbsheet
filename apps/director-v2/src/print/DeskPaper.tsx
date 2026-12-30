/** Lists for the director's own desk. A list for the wall leaves out phone numbers. */
import type { DeskView } from '@qbsheet/hub-types';
import { WHEN } from '../desk/kinds';
import { KINDS } from '../desk/kinds';
import { Where } from '../desk/Staff';
import { longDate, money } from '../ui/words';
import { Letterhead, Paper } from './Paper';

const about = (view: DeskView) => [longDate(view.details.date), view.details.place];

export function StaffPaper({ view }: { view: DeskView }) {
  return (
    <Paper title={`${view.name} - Staff`}>
      <Letterhead name={view.name} details={about(view)}>
        Staff
      </Letterhead>
      <table className="paper-table">
        <thead>
          <tr>
            <th scope="col">Name</th>
            <th scope="col">Where</th>
          </tr>
        </thead>
        <tbody>
          {view.staff
            .filter((p) => p.state !== 'gone')
            .map((p) => (
              <tr key={p.id}>
                <th scope="row">{p.name}</th>
                <td>
                  <Where view={view} person={p} />
                </td>
              </tr>
            ))}
        </tbody>
      </table>
    </Paper>
  );
}

export function EquipmentPaper({ view, what }: { view: DeskView; what: 'list' | 'labels' }) {
  if (what === 'labels')
    return (
      <Paper title={`${view.name} - Labels`}>
        <div className="paper-labels">
          {view.things.map((x) => (
            <article key={x.id}>
              <h2>{x.name}</h2>
              <p>{x.from ? `Give back to ${x.from}` : 'Give back to the director'}</p>
              <small>{view.name}</small>
            </article>
          ))}
        </div>
      </Paper>
    );
  return (
    <Paper title={`${view.name} - Equipment`}>
      <Letterhead name={view.name} details={about(view)}>
        Equipment
      </Letterhead>
      <table className="paper-table">
        <thead>
          <tr>
            <th scope="col">Name</th>
            <th scope="col">From</th>
            <th scope="col">Room</th>
            <th scope="col">Given back</th>
          </tr>
        </thead>
        <tbody>
          {KINDS.flatMap(([kind]) => view.things.filter((x) => x.kind === kind)).map((x) => (
            <tr key={x.id}>
              <th scope="row">{x.name}</th>
              <td>{x.from || 'Ours'}</td>
              <td>
                {view.rooms.find((r) => r.id === x.room)?.name ?? (x.state === 'broken' ? 'Broken' : '')}
              </td>
              <td>{x.state === 'returned' && 'Yes'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Paper>
  );
}

/** One page for each school that has something to pay, or has paid. */
export function Bills({ view }: { view: DeskView }) {
  return (
    <Paper title={`${view.name} - Bills`}>
      {view.schools
        .filter((s) => s.bill.length > 0 || s.about.paid)
        .map((s) => (
          <article key={s.name} className="paper-bill">
            <Letterhead name={view.name} details={about(view)}>
              Bill
            </Letterhead>
            <p>
              <b>{s.name}</b>
              {s.about.contact && <span>{s.about.contact}</span>}
            </p>
            <table className="paper-table">
              <tbody>
                {s.bill.map((b) => (
                  <tr key={b.what}>
                    <td>{b.what}</td>
                    <td>{money(b.cents)}</td>
                  </tr>
                ))}
                <tr>
                  <th scope="row">Total</th>
                  <td>{money(s.total)}</td>
                </tr>
                {s.about.paid !== 0 && (
                  <tr>
                    <td>Paid</td>
                    <td>{money(s.about.paid)}</td>
                  </tr>
                )}
                <tr>
                  <th scope="row">Left to pay</th>
                  <td>
                    <b>{money(Math.max(0, s.total - s.about.paid))}</b>
                  </td>
                </tr>
              </tbody>
            </table>
          </article>
        ))}
    </Paper>
  );
}

export function ChecklistPaper({ view }: { view: DeskView }) {
  return (
    <Paper title={`${view.name} - Checklist`}>
      <Letterhead name={view.name} details={about(view)}>
        Checklist
      </Letterhead>
      {WHEN.map(([when, title]) => (
        <section key={when} className="paper-tasks">
          <h2>{title}</h2>
          <ul>
            {view.tasks
              .filter((t) => t.when === when)
              .map((t) => (
                <li key={t.text}>
                  <i>{t.done && '✓'}</i>
                  {t.text}
                </li>
              ))}
          </ul>
        </section>
      ))}
    </Paper>
  );
}
