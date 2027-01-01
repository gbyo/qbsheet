import { useState, type FormEvent } from 'react';
import type { Condition, DeskChange, DeskView, Kind, Thing } from '@qbsheet/hub-types';
import { Button } from '@qbsheet/ui';
import { useGo } from '../Answers';
import { EquipmentPaper } from '../print/DeskPaper';
import { usePrint } from '../print/Paper';
import { Icon } from '../ui/Icon';
import { PageHead } from '../ui/PageHead';
import { Sheet } from '../ui/Sheet';
import { list } from '../ui/words';
import { KINDS } from './kinds';
import { Schools } from './Schools';

/** Whose each thing is, which room has it, and whether it went home again. */
export function Equipment({ view }: { view: DeskView }) {
  const { go } = useGo();
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  const [printing, print] = usePrint<'list' | 'labels'>('list');
  const send = (change: DeskChange) => void go({ do: 'desk', change });
  const lacking = view.rooms.filter((r) => view.no_buzzers.includes(r.id)).map((r) => r.name);
  const spare = view.things.some(
    (x) => x.kind === 'buzzers' && x.room === null && (x.state === 'works' || x.state === 'coming'),
  );
  const thing = view.things.find((x) => x.id === open);
  const add = (
    <Button variant={view.things.length ? 'secondary' : 'primary'} onPress={() => setAdding(true)}>
      <Icon name="add" /> Add equipment
    </Button>
  );
  return (
    <>
      <EquipmentPaper view={view} what={printing} />
      <PageHead
        title="Equipment"
        actions={
          view.things.length === 0 ? (
            add
          ) : (
            <>
              {add}
              <Button onPress={() => print('list')}>
                <Icon name="print" /> List
              </Button>
              <Button onPress={() => print('labels')}>
                <Icon name="print" /> Labels
              </Button>
              {lacking.length > 0 && spare && (
                <Button variant="primary" onPress={() => send({ set: 'place-buzzers' })}>
                  Give rooms buzzers
                </Button>
              )}
            </>
          )
        }
      >
        {view.things.length === 0 &&
          'List the buzzer sets, laptops and timers, and who each one goes back to. Then give each room its own.'}
      </PageHead>
      {lacking.length > 0 && (
        <p className="desk-note warn">
          <Icon name="alert" />
          No buzzers in {list(lacking)}
          {spare ? '.' : ', and no spare set.'}
        </p>
      )}
      {view.things.length > 0 && (
        <table className="desk-table people">
          <thead>
            <tr>
              <th scope="col" className="tick">
                Here
              </th>
              <th scope="col">Name</th>
              <th scope="col">Where</th>
              <th scope="col">Give back to</th>
            </tr>
          </thead>
          <tbody>
            {KINDS.flatMap(([kind]) => view.things.filter((x) => x.kind === kind)).map((x) => (
              <tr key={x.id} className={x.state === 'returned' ? 'gone' : undefined}>
                <td className="tick">
                  <input
                    type="checkbox"
                    aria-label={`${x.name} is here`}
                    checked={x.state === 'works' || x.state === 'broken'}
                    onChange={(e) =>
                      send({
                        set: 'condition',
                        things: [x.id],
                        state: e.target.checked ? 'works' : 'coming',
                      })
                    }
                  />
                </td>
                <th scope="row">
                  <button
                    type="button"
                    className="who"
                    aria-label={`Edit ${x.name}`}
                    onClick={() => setOpen(x.id)}
                  >
                    <span>{x.name}</span>
                  </button>
                </th>
                <td>{whereIs(x, view)}</td>
                <td>{x.from || <span className="muted">Ours</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {adding && <AddThings view={view} onClose={() => setAdding(false)} />}
      {thing && <EditThing key={thing.id} thing={thing} view={view} onClose={() => setOpen(null)} />}
    </>
  );
}

function whereIs(x: Thing, view: DeskView) {
  if (x.state === 'broken') return <span className="needed">Broken</span>;
  if (x.state === 'returned') return 'Given back';
  return view.rooms.find((r) => r.id === x.room)?.name ?? <span className="muted">Spare</span>;
}

function AddThings({ view, onClose }: { view: DeskView; onClose: () => void }) {
  const { go } = useGo();
  const [kind, setKind] = useState<Kind>('buzzers');
  const [name, setName] = useState('');
  const [n, setN] = useState('1');
  const [from, setFrom] = useState('');
  const many = Number(n);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (await go({ do: 'desk', change: { set: 'add-things', kind, count: many, name, from } })) onClose();
  };
  return (
    <Sheet title="Add equipment" onClose={onClose}>
      <form className="fields" onSubmit={(e) => void save(e)}>
        <div className="pair">
          <label>
            What
            <select className="input" value={kind} onChange={(e) => setKind(e.target.value as Kind)}>
              {KINDS.map(([k, words]) => (
                <option key={k} value={k}>
                  {words}
                </option>
              ))}
            </select>
          </label>
          <label>
            How many
            <input
              className="input"
              type="number"
              min={1}
              max={100}
              required
              value={n}
              onChange={(e) => setN(e.target.value)}
            />
          </label>
        </div>
        {kind === 'other' && (
          <label>
            Name
            <input
              className="input"
              required
              placeholder="Extension cord"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
        )}
        <label>
          From
          <input
            className="input"
            list="schools"
            placeholder="A school or person. Leave empty if it is yours."
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          />
          <Schools view={view} />
        </label>
        <footer>
          <Button type="submit" variant="primary" isDisabled={!(many >= 1 && many <= 100)}>
            Add
          </Button>
        </footer>
      </form>
    </Sheet>
  );
}

function EditThing({ thing, view, onClose }: { thing: Thing; view: DeskView; onClose: () => void }) {
  const { go } = useGo(true);
  const [name, setName] = useState(thing.name);
  const [from, setFrom] = useState(thing.from);
  const [room, setRoom] = useState(thing.room);
  const send = async (change: DeskChange) => (await go({ do: 'desk', change })) && onClose();
  const mark = (state: Condition) => void send({ set: 'condition', things: [thing.id], state });
  const save = async () => {
    if (!(await go({ do: 'desk', change: { set: 'thing', thing: thing.id, name, from } }))) return;
    if (room === thing.room) onClose();
    else await send({ set: 'place', thing: thing.id, room });
  };
  return (
    <Sheet title={thing.name} onClose={onClose}>
      <form
        className="fields"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <label>
          Room
          <select
            className="input"
            value={room ?? ''}
            onChange={(e) => setRoom(e.target.value ? Number(e.target.value) : null)}
          >
            <option value="">None. It is a spare.</option>
            {view.rooms.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        </label>
        <div className="pair">
          <label>
            Name
            <input className="input" required value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label>
            Give back to
            <input
              className="input"
              list="schools"
              placeholder="Ours"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
            />
            <Schools view={view} />
          </label>
        </div>
        <footer className="spread">
          <span className="actions">
            {thing.state === 'broken' || thing.state === 'returned' ? (
              <Button onPress={() => mark('works')}>It works</Button>
            ) : (
              <Button onPress={() => mark('broken')}>Broken</Button>
            )}
            {thing.state !== 'returned' && <Button onPress={() => mark('returned')}>Given back</Button>}
            <Button onPress={() => void send({ set: 'remove-thing', thing: thing.id })}>Remove</Button>
          </span>
          <Button type="submit" variant="primary" isDisabled={!name.trim()}>
            Save
          </Button>
        </footer>
      </form>
    </Sheet>
  );
}
