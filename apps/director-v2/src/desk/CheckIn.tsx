import { useState, type FormEvent } from 'react';
import type { DeskPage, Fees, SchoolLine } from '@qbsheet/hub-types';
import { Button } from '@qbsheet/ui';
import { useGo } from '../Answers';
import { Bills } from '../print/DeskPaper';
import { Icon } from '../ui/Icon';
import { PageHead } from '../ui/PageHead';
import { Sheet } from '../ui/Sheet';
import { cents, count, money } from '../ui/words';
import { StaffCodeButton } from './StaffCode';

/** Which teams have arrived, who to phone about the others, and what each school still owes. */
export function CheckIn({ view }: { view: DeskPage }) {
  const { go } = useGo();
  const [fees, setFees] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const teams = view.schools.flatMap((s) => s.teams).filter((t) => !t.left);
  if (!teams.length) return <PageHead title="Check-in and fees">Add your teams first, under Teams.</PageHead>;
  const charged = view.schools.some((s) => s.bill.length > 0 || s.about.paid !== 0);
  const due = view.schools.reduce((n, s) => n + Math.max(0, s.total - s.about.paid), 0);
  const school = view.schools.find((s) => s.name === open);
  return (
    <>
      <Bills view={view} />
      <PageHead
        title="Check-in and fees"
        aside={`${teams.filter((t) => t.here).length} of ${count(teams.length, 'team')} here`}
        actions={
          <>
            <StaffCodeButton view={view}>Check in on phones</StaffCodeButton>
            <Button onPress={() => setFees(true)}>{charged ? 'Change fees' : 'Set fees'}</Button>
            {charged && (
              <Button onPress={() => window.print()}>
                <Icon name="print" /> Bills
              </Button>
            )}
          </>
        }
      >
        {charged && (due ? `${money(due)} still to pay.` : 'Everyone has paid.')}
      </PageHead>
      <table className="desk-table arrivals">
        <thead>
          <tr>
            <th scope="col">Here</th>
            <th scope="col">Contact</th>
            {charged && <th scope="col">Fees</th>}
          </tr>
        </thead>
        <tbody>
          {view.schools.map((s) => (
            <tr key={s.name}>
              <td>
                {s.teams.map((t) => (
                  <label key={t.team} className={t.left ? 'check gone' : 'check'}>
                    <input
                      type="checkbox"
                      checked={t.here}
                      onChange={(e) =>
                        void go({
                          do: 'desk',
                          change: { set: 'arrived', teams: [t.team], here: e.target.checked },
                        })
                      }
                    />
                    {t.name}
                  </label>
                ))}
              </td>
              <td>
                <button
                  type="button"
                  className="who"
                  aria-label={`Contact for ${s.name}`}
                  onClick={() => setOpen(s.name)}
                >
                  <span className={s.about.contact || s.about.phone ? undefined : 'muted'}>
                    {s.about.contact || s.about.phone || 'Add contact'}
                  </span>
                  {s.about.contact && s.about.phone && <small>{s.about.phone}</small>}
                </button>
              </td>
              {charged && (
                <td>
                  <Owing school={s} onOpen={() => setOpen(s.name)} />
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      {fees && <SetFees fees={view.fees} onClose={() => setFees(false)} />}
      {school && <EditSchool key={school.name} school={school} onClose={() => setOpen(null)} />}
    </>
  );
}

function Owing({ school: { name, about, total }, onOpen }: { school: SchoolLine; onOpen: () => void }) {
  const { go } = useGo();
  const due = total - about.paid;
  const pay = () => void go({ do: 'desk', change: { set: 'paid', school: name, paid: total } });
  return (
    <span className="owing">
      <button type="button" className="who" aria-label={`Fees for ${name}`} onClick={onOpen}>
        <span className={due === 0 && about.paid ? 'good' : due === 0 ? 'muted' : undefined}>
          {due > 0
            ? `Owes ${money(due)}`
            : due < 0
              ? `Paid ${money(-due)} too much`
              : about.paid
                ? `Paid ${money(about.paid)}`
                : 'Nothing to pay'}
        </span>
        {due > 0 && about.paid > 0 && <small>Paid {money(about.paid)}</small>}
      </button>
      {due > 0 && (
        <Button aria-label={`Mark ${name} paid`} onPress={pay}>
          Mark paid
        </Button>
      )}
    </span>
  );
}

/** An amount of money as it is typed. */
const typed = (amount: number | null) => (amount ? money(amount).replace('−', '-') : '');

function Amount({
  label,
  value,
  onChange,
  hint = '$0',
}: {
  label: string;
  value: string;
  onChange: (text: string) => void;
  hint?: string;
}) {
  return (
    <label>
      {label}
      <input
        className="input"
        inputMode="decimal"
        placeholder={hint}
        aria-invalid={cents(value) === null}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}

function SetFees({ fees, onClose }: { fees: Fees; onClose: () => void }) {
  const { go } = useGo(true);
  const [team, setTeam] = useState(typed(fees.team));
  const [more, setMore] = useState(fees.more === 0 ? '$0' : typed(fees.more));
  const [buzzers, setBuzzers] = useState(typed(fees.buzzers));
  const [staff, setStaff] = useState(typed(fees.staff));
  const all = [team, more, buzzers, staff].map(cents);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    const [a, b, c, d] = all;
    if (a === null || b === null || c === null || d === null) return;
    const next = { team: a, more: more.trim() ? b : null, buzzers: c, staff: d };
    if (await go({ do: 'desk', change: { set: 'fees', fees: next } })) onClose();
  };
  return (
    <Sheet title="Fees" onClose={onClose}>
      <form className="fields" onSubmit={(e) => void save(e)}>
        <div className="pair">
          <Amount label="Each team" value={team} onChange={setTeam} />
          <Amount
            label="A school’s other teams"
            value={more}
            onChange={setMore}
            hint={team ? `Also ${team}` : 'The same'}
          />
        </div>
        <div className="pair">
          <Amount label="Off for each buzzer set" value={buzzers} onChange={setBuzzers} />
          <Amount label="Off for each staff member" value={staff} onChange={setStaff} />
        </div>
        <p className="muted">
          Discounts come from the school beside each buzzer set and person. A broken set does not count.
        </p>
        <footer>
          <Button type="submit" variant="primary" isDisabled={all.includes(null)}>
            Save
          </Button>
        </footer>
      </form>
    </Sheet>
  );
}

function EditSchool({ school, onClose }: { school: SchoolLine; onClose: () => void }) {
  const { go } = useGo(true);
  const [about, setAbout] = useState(school.about);
  const [paid, setPaid] = useState(typed(about.paid));
  const [change, setChange] = useState(typed(about.change));
  const save = async (e: FormEvent) => {
    e.preventDefault();
    const [p, c] = [cents(paid), cents(change)];
    if (p === null || c === null) return;
    const next = { ...about, paid: p, change: c };
    if (await go({ do: 'desk', change: { set: 'school', school: school.name, about: next } })) onClose();
  };
  return (
    <Sheet title={school.name} onClose={onClose}>
      <form className="fields" onSubmit={(e) => void save(e)}>
        <div className="pair">
          <label>
            Contact
            <input
              className="input"
              value={about.contact}
              onChange={(e) => setAbout({ ...about, contact: e.target.value })}
            />
          </label>
          <label>
            Phone
            <input
              className="input"
              type="tel"
              value={about.phone}
              onChange={(e) => setAbout({ ...about, phone: e.target.value })}
            />
          </label>
        </div>
        {school.bill.length > 0 && (
          <table className="bill">
            <tbody>
              {school.bill.map((b) => (
                <tr key={b.what}>
                  <td>{b.what}</td>
                  <td>{money(b.cents)}</td>
                </tr>
              ))}
              <tr>
                <th scope="row">Total</th>
                <td>
                  <b>{money(school.total)}</b>
                </td>
              </tr>
            </tbody>
          </table>
        )}
        <div className="pair">
          <Amount label="Add, or take off with −" value={change} onChange={setChange} />
          <label>
            Reason
            <input
              className="input"
              placeholder="Long drive"
              value={about.why}
              onChange={(e) => setAbout({ ...about, why: e.target.value })}
            />
          </label>
        </div>
        <Amount label="Paid so far" value={paid} onChange={setPaid} />
        <footer>
          <Button type="submit" variant="primary" isDisabled={cents(paid) === null || cents(change) === null}>
            Save
          </Button>
        </footer>
      </form>
    </Sheet>
  );
}
