import { useState, type FormEvent } from 'react';
import type { Can, DeskChange, DeskPage, DeskView, Job, Person } from '@qbsheet/hub-types';
import { Button } from '@qbsheet/ui';
import { useGo } from '../Answers';
import { StaffPaper } from '../print/DeskPaper';
import { Icon } from '../ui/Icon';
import { PageHead } from '../ui/PageHead';
import { Sheet } from '../ui/Sheet';
import { useFocus } from '../ui/useFocus';
import { count } from '../ui/words';
import { CAN, inRoom, JOB, placeOf, roundWords } from './duty';
import { DirectorsButton } from './Directors';
import { PickPerson } from './PickPerson';
import { Schools } from './Schools';
import { StaffCodeButton } from './StaffCode';

const DIALS = '+0123456789';

/** A link that dials a typed number. It is spelled out from our own characters, so nothing else gets in. */
function dial(phone: string): string {
  let number = '';
  for (const c of phone) number += DIALS[DIALS.indexOf(c)] ?? '';
  return `tel:${number}`;
}

/** Who is in each room, and everyone who is helping. Two lists, one at a time. */
export function Staff({ view }: { view: DeskPage }) {
  const { go } = useGo();
  const [list, setList] = useState<'rooms' | 'people'>('rooms');
  const [adding, setAdding] = useState(false);
  if (!view.staff.length)
    return (
      <>
        <PageHead
          title="Who is helping?"
          actions={
            <>
              <StaffCodeButton view={view}>Let staff add themselves</StaffCodeButton>
              <DirectorsButton view={view} />
            </>
          }
        >
          Type or paste one person per line. A phone number, their school and “moderator” or “scorekeeper” can
          follow, after commas.
        </PageHead>
        <AddStaff rows={10} />
      </>
    );
  const send = (change: DeskChange) => void go({ do: 'desk', change });
  const lacking = view.rounds.some((r) => !r.done && r.rooms.some((x) => x.moderator === null));
  const shown = view.rounds.length ? list : 'people';
  // One next step at a time: somebody for every room, then nobody reading for their own school.
  const next = lacking ? (
    <Button variant="primary" onPress={() => send({ set: 'fill-posts', round: view.open })}>
      Fill empty rooms
    </Button>
  ) : (
    view.clashes.some((c) => c.fix) && (
      <Button variant="primary" onPress={() => send({ set: 'keep-apart' })}>
        Fix own-school rounds
      </Button>
    )
  );
  return (
    <>
      <StaffPaper view={view} />
      <PageHead
        title="Staff"
        actions={
          <>
            <StaffCodeButton view={view}>Staff code</StaffCodeButton>
            <DirectorsButton view={view} />
            <Button onPress={() => window.print()}>
              <Icon name="print" /> Print
            </Button>
            <Button onPress={() => setAdding(true)}>
              <Icon name="add" /> Add staff
            </Button>
            {next}
          </>
        }
      />
      <div className="desk-list">
        {view.rounds.length > 0 && (
          <div className="report-scope" role="group" aria-label="Show">
            {(['rooms', 'people'] as const).map((x) => (
              <button key={x} type="button" aria-pressed={shown === x} onClick={() => setList(x)}>
                {x === 'rooms' ? 'Rooms' : 'People'}
              </button>
            ))}
          </div>
        )}
        {shown === 'rooms' ? <ByRoom view={view} /> : <ByPerson view={view} />}
      </div>
      {adding && (
        <Sheet title="Add staff" onClose={() => setAdding(false)}>
          <AddStaff rows={6} onAdded={() => setAdding(false)} />
        </Sheet>
      )}
    </>
  );
}

function ByRoom({ view }: { view: DeskView }) {
  const [open, setOpen] = useState<{ room: number; job: Job } | null>(null);
  const used = view.rooms.filter((r) => view.rounds.some((x) => x.rooms.some((g) => g.room === r.id)));
  const over = view.rounds.every((r) => r.done);
  const name = (id: number | null) => view.staff.find((p) => p.id === id)?.name ?? 'Nobody';
  return (
    <>
      <table className="desk-table by-room">
        <thead>
          <tr>
            <th scope="col">Room</th>
            <th scope="col">Moderator</th>
            <th scope="col">Scorekeeper</th>
          </tr>
        </thead>
        <tbody>
          {used.map((r) => (
            <tr key={r.id}>
              <th scope="row">{r.name}</th>
              {(['moderator', 'scorekeeper'] as const).map((job) => {
                const { what, rounds, others } = inRoom(view, r.id, job);
                const own = view.clashes.filter((c) => c.room === r.id && job === 'moderator');
                const empty = what === null && (job === 'moderator' ? 'needed' : 'muted');
                return (
                  <td key={job} data-label={JOB[job]}>
                    <button
                      type="button"
                      className="who"
                      disabled={over}
                      aria-label={`${JOB[job]} in ${r.name}: ${name(what)}`}
                      onClick={() => setOpen({ room: r.id, job })}
                    >
                      <span className={empty || undefined}>
                        {what === null && job === 'moderator' ? 'Choose' : name(what)}
                      </span>
                      {rounds && <small>In {roundWords(rounds)}</small>}
                      {others.map(([id, rounds]) => (
                        <small
                          key={id ?? 'nobody'}
                          className={id === null && job === 'moderator' ? 'needed' : undefined}
                        >
                          {name(id)} in {roundWords(rounds)}
                        </small>
                      ))}
                      {own.length > 0 && (
                        <small className="warn">Own school in {roundWords(own.map((c) => c.round))}</small>
                      )}
                    </button>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {open && <PickPerson view={view} {...open} onClose={() => setOpen(null)} />}
    </>
  );
}

function ByPerson({ view }: { view: DeskPage }) {
  const { go } = useGo();
  const [open, setOpen] = useState<number | null>(null);
  const person = view.staff.find((p) => p.id === open);
  return (
    <>
      <table className="desk-table people">
        <thead>
          <tr>
            <th scope="col" className="tick">
              Here
            </th>
            <th scope="col">Name</th>
            <th scope="col">Where</th>
            <th scope="col">Phone</th>
          </tr>
        </thead>
        <tbody>
          {view.staff.map((p) => (
            <tr key={p.id} className={p.state === 'gone' ? 'gone' : undefined}>
              <td className="tick">
                <input
                  type="checkbox"
                  aria-label={`${p.name} is here`}
                  checked={p.state === 'here'}
                  onChange={(e) =>
                    void go({
                      do: 'desk',
                      change: {
                        set: 'presence',
                        person: p.id,
                        state: e.target.checked ? 'here' : 'coming',
                      },
                    })
                  }
                />
              </td>
              <th scope="row">
                <button
                  type="button"
                  className="who"
                  aria-label={`Edit ${p.name}`}
                  onClick={() => setOpen(p.id)}
                >
                  <span>{p.name}</span>
                  {p.school && <small>{p.school}</small>}
                  {signedIn(view, p.id) && <small>{signedIn(view, p.id)}</small>}
                </button>
              </th>
              <td>
                <Where view={view} person={p} />
              </td>
              <td>{p.phone && <a href={dial(p.phone)}>{p.phone}</a>}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {person && <EditPerson key={person.id} person={person} view={view} onClose={() => setOpen(null)} />}
    </>
  );
}

/** What somebody is doing on their own phone. */
function signedIn(view: DeskPage, person: number) {
  const mine = view.sign_in.devices.filter((d) => d.person === person);
  const d = mine.find((x) => x.connected) ?? mine[0];
  if (!d) return null;
  return d.room ? `Scoring in ${d.room}` : `Signed in on ${d.name}${d.connected ? '' : ', not connected'}`;
}

/** One room, and the rounds somewhere else under it. Printed too. */
export function Where({ view, person }: { view: DeskView; person: Person }) {
  if (person.state === 'gone') return 'Left, or not coming';
  const place = placeOf(view, person.id);
  if (!place && person.can === 'other' && person.job) return person.job;
  if (!place) return <span className="muted">Spare</span>;
  return (
    <span>
      {place.room}, {place.job}
      {place.rounds && <small>In {roundWords(place.rounds)}</small>}
      {place.others.map((o) => (
        <small key={`${o.room}${o.job}`}>
          {o.room} in {roundWords(o.rounds)}
          {o.job !== place.job && `, ${o.job}`}
        </small>
      ))}
    </span>
  );
}

function AddStaff({ rows, onAdded }: { rows: number; onAdded?: () => void }) {
  const { go } = useGo();
  const [text, setText] = useState('');
  const first = useFocus<HTMLTextAreaElement>();
  const n = text.split('\n').filter((l) => l.trim()).length;
  const add = async (e: FormEvent) => {
    e.preventDefault();
    if (n && (await go({ do: 'desk', change: { set: 'add-staff', text } }))) {
      setText('');
      onAdded?.();
    }
  };
  return (
    <form className="add-teams" onSubmit={(e) => void add(e)}>
      <textarea
        ref={first}
        className="input"
        aria-label="Staff, one per line"
        rows={rows}
        spellCheck={false}
        placeholder={'Jordan Hill, 555-0101, Greenwood, moderator\nSam Ortiz, scorekeeper\nPat Lee'}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <Button type="submit" variant="primary" isDisabled={!n}>
        {n ? `Add ${count(n, 'person', 'people')}` : 'Add staff'}
      </Button>
    </form>
  );
}

function EditPerson({ person, view, onClose }: { person: Person; view: DeskView; onClose: () => void }) {
  const { go } = useGo(true);
  const [p, setP] = useState(person);
  const gone = person.state === 'gone';
  const send = async (change: DeskChange) => (await go({ do: 'desk', change })) && onClose();
  const save = (e: FormEvent) => {
    e.preventDefault();
    const { id, name, phone, school, can, job } = p;
    void send({ set: 'person', person: id, name, phone, school, can, job });
  };
  return (
    <Sheet title={person.name} onClose={onClose}>
      <form className="fields" onSubmit={save}>
        <label>
          Name
          <input
            className="input"
            required
            value={p.name}
            onChange={(e) => setP({ ...p, name: e.target.value })}
          />
        </label>
        <div className="pair">
          <label>
            Phone
            <input
              className="input"
              type="tel"
              value={p.phone}
              onChange={(e) => setP({ ...p, phone: e.target.value })}
            />
          </label>
          <label>
            School
            <input
              className="input"
              list="schools"
              value={p.school}
              onChange={(e) => setP({ ...p, school: e.target.value })}
            />
            <Schools view={view} />
          </label>
        </div>
        <label>
          What they can do
          <select
            className="input"
            value={p.can}
            onChange={(e) => setP({ ...p, can: e.target.value as Can })}
          >
            {Object.entries(CAN).map(([can, words]) => (
              <option key={can} value={can}>
                {words}
              </option>
            ))}
          </select>
        </label>
        {p.can === 'other' && (
          <label>
            Their job
            <input
              className="input"
              placeholder="Check-in"
              value={p.job}
              onChange={(e) => setP({ ...p, job: e.target.value })}
            />
          </label>
        )}
        <footer className="spread">
          <span className="actions">
            <Button
              onPress={() => void send({ set: 'presence', person: p.id, state: gone ? 'here' : 'gone' })}
            >
              {gone ? 'They are here' : 'Left or not coming'}
            </Button>
            <Button onPress={() => void send({ set: 'remove-person', person: p.id })}>Remove</Button>
          </span>
          <Button type="submit" variant="primary" isDisabled={!p.name.trim()}>
            Save
          </Button>
        </footer>
      </form>
    </Sheet>
  );
}
