import { useState, type FormEvent } from 'react';
import type { SetupView } from '@qbsheet/hub-types';
import { Button } from '@qbsheet/ui';
import { useGo } from '../Answers';
import { Sheet } from '../ui/Sheet';
import { count, longDate } from '../ui/words';

/** Which packet each round reads. Scorekeepers see it before every game. */
export function Packets({ view }: { view: SetupView }) {
  const [open, setOpen] = useState(false);
  const named = view.schedule.map((s) => s.packet);
  const first = named.filter(Boolean);
  const spares = view.spare_packets.length;
  return (
    <div className="setting">
      <span>Packets</span>
      <p>
        {!first.length
          ? 'Not chosen'
          : first.length === named.length
            ? first.length > 1
              ? `${first[0]} to ${first[first.length - 1]}`
              : first[0]
            : `${first.length} of ${named.length} rounds`}
        {spares > 0 && `, ${count(spares, 'backup')}`}{' '}
        <button type="button" className="link" aria-label="Change packets" onClick={() => setOpen(true)}>
          {first.length || spares ? 'Change' : 'Choose'}
        </button>
      </p>
      {open && <PacketSheet view={view} onClose={() => setOpen(false)} />}
    </div>
  );
}

function PacketSheet({ view, onClose }: { view: SetupView; onClose: () => void }) {
  const { go } = useGo(true);
  const [names, setNames] = useState(() => view.schedule.map((s) => s.packet));
  const [spare, setSpare] = useState(view.spare_packets.join('\n'));
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (await go({ do: 'set-packets', division: null, names, spare: spare.split('\n') })) onClose();
  };
  return (
    <Sheet title="Packets" onClose={onClose}>
      <form className="fields" onSubmit={(e) => void save(e)}>
        <p className="muted">
          Every room reads the same packet in a round. Scorekeepers are told which one before each game.
        </p>
        <div className="actions">
          <Button onPress={() => setNames(names.map((_, i) => `Packet ${i + 1}`))}>
            Number them 1 to {names.length}
          </Button>
          {names.some(Boolean) && (
            <Button variant="quiet" onPress={() => setNames(names.map(() => ''))}>
              Clear
            </Button>
          )}
        </div>
        <div className="packet-list">
          {view.schedule.map((s, i) => (
            <label key={s.round}>
              Round {s.round}
              <input
                className="input"
                value={names[i] ?? ''}
                onChange={(e) => setNames(names.map((n, k) => (k === i ? e.target.value : n)))}
              />
            </label>
          ))}
        </div>
        <label>
          Backup packets, one per line
          <textarea
            className="input"
            rows={2}
            spellCheck={false}
            placeholder="Packet 13"
            value={spare}
            onChange={(e) => setSpare(e.target.value)}
          />
          <small>For tiebreakers, and for rooms that read the wrong packet.</small>
        </label>
        <footer>
          <Button type="submit" variant="primary">
            Save
          </Button>
        </footer>
      </form>
    </Sheet>
  );
}

/** What goes at the top of everything printed or published. */
export function About({ view }: { view: SetupView }) {
  const [open, setOpen] = useState(false);
  const { date, place, question_set } = view.details;
  const said = [longDate(date), place, question_set].filter(Boolean);
  return (
    <div className="setting">
      <span>Date, place and question set</span>
      <p>
        {said.join(', ') || 'Not filled in'}{' '}
        <button type="button" className="link" aria-label="Change details" onClick={() => setOpen(true)}>
          {said.length ? 'Change' : 'Fill in'}
        </button>
      </p>
      {open && <AboutSheet view={view} onClose={() => setOpen(false)} />}
    </div>
  );
}

function AboutSheet({ view, onClose }: { view: SetupView; onClose: () => void }) {
  const { go } = useGo(true);
  const [name, setName] = useState(view.name);
  const [details, setDetails] = useState(view.details);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (name.trim() && name.trim() !== view.name && !(await go({ do: 'rename', name: name.trim() }))) return;
    if (await go({ do: 'set-details', details })) onClose();
  };
  return (
    <Sheet title="Tournament details" onClose={onClose}>
      <form className="fields" onSubmit={(e) => void save(e)}>
        <p className="muted">These go at the top of everything you print or publish.</p>
        <label>
          Name
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label>
          Date
          <input
            className="input"
            type="date"
            value={details.date}
            onChange={(e) => setDetails({ ...details, date: e.target.value })}
          />
        </label>
        <label>
          Place
          <input
            className="input"
            value={details.place}
            onChange={(e) => setDetails({ ...details, place: e.target.value })}
          />
        </label>
        <label>
          Question set
          <input
            className="input"
            value={details.question_set}
            onChange={(e) => setDetails({ ...details, question_set: e.target.value })}
          />
        </label>
        <footer>
          <Button type="submit" variant="primary" isDisabled={!name.trim()}>
            Save
          </Button>
        </footer>
      </form>
    </Sheet>
  );
}
