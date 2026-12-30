import { useState } from 'react';
import type { DeskView, Job, Person } from '@qbsheet/hub-types';
import { useGo } from '../Answers';
import { Icon } from '../ui/Icon';
import { Sheet } from '../ui/Sheet';
import { inRoom, JOB, ownSchool, placeOf, roundWords } from './duty';

/** Choose who reads or keeps score in one room. The day is what is asked about, unless a round is chosen. */
export function PickPerson({
  view,
  room,
  job,
  onClose,
}: {
  view: DeskView;
  room: number;
  job: Job;
  onClose: () => void;
}) {
  const { go } = useGo();
  const open = view.rounds.filter((r) => !r.done);
  const [first] = open;
  const [chosen, setWhen] = useState('');
  // A round can finish while this is open, and then it is not a choice any more.
  const when = open.some((r) => chosen.endsWith(` ${r.round}`)) ? chosen : `on ${first?.round ?? 1}`;
  const [how, round] = when.split(' ');
  const only = how === 'only';
  const name = view.rooms.find((r) => r.id === room)?.name ?? '';
  const now = only
    ? (view.rounds.find((r) => r.round === Number(round))?.rooms.find((x) => x.room === room)?.[job] ?? null)
    : inRoom(view, room, job, Number(round)).what;
  const pick = async (person: number | null) => {
    const change = { set: 'post' as const, person, room, job, round: Number(round), only };
    if (await go({ do: 'desk', change })) onClose();
  };
  const able = (p: Person) => p.can === 'both' || p.can === (job === 'moderator' ? 'moderate' : 'score');
  const about = (p: Person) => {
    const place = placeOf(view, p.id);
    const own = job === 'moderator' ? ownSchool(view, p.school, room) : [];
    const rounds = only ? own.filter((r) => r === Number(round)) : own;
    return {
      place: place
        ? place.room
        : p.can === 'other'
          ? p.job
          : able(p)
            ? 'Free'
            : 'Free, but does the other job',
      own: rounds.length > 0 && `${p.school} plays here in ${roundWords(rounds)}`,
    };
  };
  const rank = (p: Person) =>
    Number(placeOf(view, p.id) !== null) * 4 + Number(!able(p)) * 2 + Number(Boolean(about(p).own));
  const people = view.staff.filter((p) => p.state !== 'gone').sort((a, b) => rank(a) - rank(b));
  return (
    <Sheet title={`${JOB[job]} in ${name}`} onClose={onClose}>
      <div className="fields">
        {open.length > 1 && (
          <label className="when">
            For
            <select className="input" value={when} onChange={(e) => setWhen(e.target.value)}>
              <option value={`on ${first.round}`}>
                {first.round === 1 ? 'The whole day' : 'The rest of the day'}
              </option>
              <optgroup label="From a later round">
                {open.slice(1).map((r) => (
                  <option key={r.round} value={`on ${r.round}`}>
                    Round {r.round} and later
                  </option>
                ))}
              </optgroup>
              <optgroup label="One round">
                {open.map((r) => (
                  <option key={r.round} value={`only ${r.round}`}>
                    Round {r.round} only
                  </option>
                ))}
              </optgroup>
            </select>
          </label>
        )}
        <ul className="pick">
          {people.map((p) => {
            const { place, own } = about(p);
            return (
              <li key={p.id}>
                <button type="button" aria-pressed={p.id === now} onClick={() => void pick(p.id)}>
                  <span className="pick-mark">{p.id === now && <Icon name="check" />}</span>
                  <span>
                    {p.name}
                    {own && <small className="warn">{own}</small>}
                  </span>
                  <small>{p.id === now ? '' : place}</small>
                </button>
              </li>
            );
          })}
          <li>
            <button type="button" aria-pressed={now === null} onClick={() => void pick(null)}>
              <span className="pick-mark">{now === null && <Icon name="check" />}</span>
              <span className="muted">Nobody</span>
            </button>
          </li>
        </ul>
      </div>
    </Sheet>
  );
}
