/** Rooms that asked for somebody, and where the buzzers are. */
import type { StaffState } from '@qbsheet/hub-types';
import ControlIcon from '../../scorer/ControlIcon';
import type { Act } from './StaffPage';

export default function HelpJob(props: {
  staff: StaffState;
  act: Act;
  sound: boolean;
  onSound: (on: boolean) => void;
}) {
  const { staff, act, sound, onSound } = props;
  const me = staff.people.find((p) => p.id === staff.me)?.name;
  const without = staff.rooms.filter((r) => r.no_buzzers && !staff.buzzers.some((b) => b.room === r.id));
  return (
    <>
      {staff.round && (
        <p className="staff-round">
          Round {staff.round.round}: {staff.round.done} of {staff.round.games} games finished
        </p>
      )}
      <label className="staff-sound">
        <input type="checkbox" checked={sound} onChange={(e) => onSound(e.target.checked)} />
        <ControlIcon name="message" />
        Sound when a room calls
      </label>
      {staff.calls.map((c) => (
        <section key={`${c.room} ${c.at}`} className="room-card room-task" aria-label={c.room_name}>
          <h3>{c.room_name}</h3>
          <p>{c.reason}</p>
          {c.coming && (
            <p>{c.who !== null && c.who === me ? 'You are' : `${c.who ?? 'The director'} is`} on the way.</p>
          )}
          {c.ruling && <p>The director settles this one.</p>}
          <div className="staff-pair">
            {!c.coming && (
              <button
                type="button"
                className="shell-button is-primary"
                onClick={() => void act({ do: 'call', room: c.room, at: c.at, coming: true })}
              >
                <ControlIcon name="next" />
                I’m going
              </button>
            )}
            {!c.ruling && (
              <button
                type="button"
                className={`shell-button${c.coming ? ' is-primary' : ''}`}
                onClick={() => void act({ do: 'call', room: c.room, at: c.at, coming: false })}
              >
                <ControlIcon name="check" />
                Done
              </button>
            )}
          </div>
        </section>
      ))}
      {!staff.calls.length && <p className="room-card">No room needs help. Calls appear here.</p>}
      {staff.buzzers.length > 0 && (
        <section className="room-card staff-buzzers" aria-label="Buzzers">
          <h3>Buzzers</h3>
          {without.length > 0 && (
            <p className="room-problem">Rooms without buzzers: {without.map((r) => r.name).join(', ')}</p>
          )}
          {staff.buzzers.map((b) => (
            <label key={b.id}>
              <span>{b.name}</span>
              <select
                className="shell-input"
                value={b.room ?? ''}
                onChange={(e) =>
                  void act({
                    do: 'buzzers',
                    thing: b.id,
                    room: e.target.value ? Number(e.target.value) : null,
                  })
                }
              >
                <option value="">Not in a room</option>
                {staff.rooms.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </section>
      )}
    </>
  );
}
