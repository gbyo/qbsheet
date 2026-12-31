/** Picking your name from the director's staff list, or adding it. */
import { useState, type FormEvent } from 'react';
import type { StaffAct, StaffState } from '@qbsheet/hub-types';
import ControlIcon from '../../scorer/ControlIcon';
import { myName, rememberName } from './myName';

const plain = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();

export default function WhoAreYou(props: {
  staff: StaffState;
  onDone: (act: StaffAct) => void;
  onCancel?: () => void;
}) {
  const { staff, onDone, onCancel } = props;
  const [name, setName] = useState(() => (onCancel ? '' : myName()));
  const typed = plain(name);
  const found = staff.people
    .filter((p) => plain(p.name).includes(typed))
    .sort((a, b) => a.name.localeCompare(b.name));
  const exact = found.find((p) => plain(p.name) === typed);
  const choose = (person: { id: number; name: string }) => {
    rememberName(person.name);
    onDone({ do: 'me', person: person.id });
  };
  const add = (e: FormEvent) => {
    e.preventDefault();
    if (exact) return choose(exact);
    rememberName(name);
    onDone({ do: 'new', name: name.trim() });
  };
  return (
    <form className="staff-form staff-who" onSubmit={add}>
      <h2>Who are you?</h2>
      <label className="shell-label" htmlFor="staff-name">
        Your name
      </label>
      <input
        id="staff-name"
        className="shell-input"
        value={name}
        autoComplete="off"
        autoCapitalize="words"
        maxLength={60}
        onChange={(e) => setName(e.target.value)}
      />
      {found.length > 0 && (
        <ul className="room-ways">
          {found.map((p) => (
            <li key={p.id}>
              <button type="button" onClick={() => choose(p)}>
                <ControlIcon name="players" />
                <span>{p.name}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {typed && !exact && (
        <button type="submit" className="shell-button room-button">
          <ControlIcon name="pencil" />
          Add {name.trim()} to the staff list
        </button>
      )}
      {!typed && !staff.people.length && <p>The director has no staff list yet. Type your name to add it.</p>}
      {onCancel && (
        <button type="button" className="shell-button room-button" onClick={onCancel}>
          Cancel
        </button>
      )}
    </form>
  );
}
