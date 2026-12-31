import { useState, type FormEvent } from 'react';
import type { SetupView } from '@qbsheet/hub-types';
import { Button } from '@qbsheet/ui';
import { useGo } from '../Answers';
import { Sheet } from '../ui/Sheet';
import { count, longDate } from '../ui/words';

interface Read {
  /** `null` in a tournament without divisions. */
  division: number | null;
  name: string;
  /** Each of its rounds, with the packet it reads. */
  rounds: { round: number; packet: string }[];
}

function readBy(view: SetupView): Read[] {
  if (!view.divisions.length) return [{ division: null, name: '', rounds: view.schedule }];
  return view.divisions.map((d) => ({
    division: d.id,
    name: d.name,
    rounds: view.schedule.flatMap((s) => {
      const part = s.parts.find((p) => p.division.id === d.id);
      return part ? [{ round: s.round, packet: part.packet }] : [];
    }),
  }));
}

/** Which packet each round reads. Scorekeepers see it before every game. */
export function Packets({ view }: { view: SetupView }) {
  const [open, setOpen] = useState<Read | null>(null);
  const spares = view.spare_packets.length;
  return (
    <div className="setting">
      <span>Packets</span>
      {readBy(view).map((r, i) => {
        const named = r.rounds.map((x) => x.packet).filter(Boolean);
        return (
          <p key={r.division}>
            {r.name && `${r.name}: `}
            {!named.length
              ? 'Not chosen'
              : named.length === r.rounds.length
                ? named.length > 1
                  ? `${named[0]} to ${named[named.length - 1]}`
                  : named[0]
                : `${named.length} of ${r.rounds.length} rounds`}
            {spares > 0 && i === 0 && !r.name && `, ${count(spares, 'backup')}`}{' '}
            <button
              type="button"
              className="link"
              aria-label={r.name ? `Change ${r.name} packets` : 'Change packets'}
              onClick={() => setOpen(r)}
            >
              {named.length || (spares && !r.name) ? 'Change' : 'Choose'}
            </button>
          </p>
        );
      })}
      {open && <PacketSheet view={view} read={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

function PacketSheet({ view, read, onClose }: { view: SetupView; read: Read; onClose: () => void }) {
  const { go } = useGo(true);
  const last = Math.max(0, ...read.rounds.map((r) => r.round));
  /** By round, so a round this division sits out keeps its place. */
  const [names, setNames] = useState(() =>
    Array.from({ length: last }, (_, i) => read.rounds.find((r) => r.round === i + 1)?.packet ?? ''),
  );
  const [spare, setSpare] = useState(view.spare_packets.join('\n'));
  const save = async (e: FormEvent) => {
    e.preventDefault();
    const command = {
      do: 'set-packets',
      division: read.division,
      names,
      spare: spare.split('\n'),
    } as const;
    if (await go(command)) onClose();
  };
  return (
    <Sheet title={read.name ? `Packets for ${read.name}` : 'Packets'} onClose={onClose}>
      <form className="fields" onSubmit={(e) => void save(e)}>
        <p className="muted">
          {read.name
            ? `Every ${read.name} game reads the same packet in a round. Scorekeepers are told which one before each game.`
            : 'Every room reads the same packet in a round. Scorekeepers are told which one before each game.'}
        </p>
        <div className="actions">
          <Button
            onPress={() => {
              let n = 0;
              setNames(
                names.map((_, i) => (read.rounds.some((r) => r.round === i + 1) ? `Packet ${++n}` : '')),
              );
            }}
          >
            Number them 1 to {read.rounds.length}
          </Button>
          {names.some(Boolean) && (
            <Button variant="quiet" onPress={() => setNames(names.map(() => ''))}>
              Clear
            </Button>
          )}
        </div>
        <div className="packet-list">
          {read.rounds.map(({ round }) => (
            <label key={round}>
              Round {round}
              <input
                className="input"
                value={names[round - 1] ?? ''}
                onChange={(e) => setNames(names.map((n, k) => (k === round - 1 ? e.target.value : n)))}
              />
            </label>
          ))}
        </div>
        <label>
          Backup packets{read.name && ' for every division'}, one per line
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
