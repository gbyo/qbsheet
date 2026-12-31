/** Ticking off teams and staff. Several devices can do this at once, because each tick is about one team. */
import { useState } from 'react';
import type { StaffSchool, StaffState } from '@qbsheet/hub-types';
import NativeDialog from '../../app/NativeDialog';
import ControlIcon from '../../scorer/ControlIcon';
import { count, type Act } from './StaffPage';

export default function CheckInJob({ staff, act }: { staff: StaffState; act: Act }) {
  const [search, setSearch] = useState('');
  const [list, setList] = useState<'teams' | 'staff'>('teams');
  const [paying, setPaying] = useState<StaffSchool | null>(null);
  const wanted = search.trim().toLowerCase();
  const has = (text: string) => text.toLowerCase().includes(wanted);
  const teams = staff.schools.flatMap((s) => s.teams);
  const here = teams.filter((t) => t.here).length;
  const staffHere = staff.people.filter((p) => p.here).length;
  const schools = staff.schools.filter((s) => has(s.name) || s.teams.some((t) => has(t.name)));
  const people = staff.people.filter((p) => has(p.name)).sort((a, b) => a.name.localeCompare(b.name));
  return (
    <>
      <div className="staff-tabs" role="group" aria-label="List">
        <button type="button" aria-pressed={list === 'teams'} onClick={() => setList('teams')}>
          Teams
          <small>
            {here} of {teams.length} here
          </small>
        </button>
        <button type="button" aria-pressed={list === 'staff'} onClick={() => setList('staff')}>
          Staff
          <small>
            {staffHere} of {staff.people.length} here
          </small>
        </button>
      </div>
      <input
        type="search"
        className="shell-input staff-search"
        aria-label={list === 'teams' ? 'Find a school or team' : 'Find a person'}
        placeholder={list === 'teams' ? 'Find a school or team' : 'Find a person'}
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
      {list === 'teams' &&
        schools.map((s) => {
          const missing = s.teams.filter((t) => !t.here);
          return (
            <section key={s.name} className="room-card staff-school">
              {/* Most schools bring one team, which is called what the school is. */}
              {(s.teams.length > 1 || s.teams[0].name !== s.name) && (
                <div className="staff-job-head">
                  <h3>{s.name}</h3>
                  {s.teams.length > 1 && missing.length > 0 && (
                    <button
                      type="button"
                      className="room-link"
                      onClick={async () => {
                        for (const t of missing) await act({ do: 'team', team: t.id, here: true });
                      }}
                    >
                      All {s.teams.length} are here
                    </button>
                  )}
                </div>
              )}
              {s.teams.map((t) => (
                <Tick
                  key={t.id}
                  label={t.name}
                  on={t.here}
                  onChange={(on) => void act({ do: 'team', team: t.id, here: on })}
                />
              ))}
              {s.contact && <p className="staff-more">{s.contact}</p>}
              {s.owes !== undefined && (
                <p className="staff-more room-line">
                  <span>{s.owes > 0 ? `Owes ${money(s.owes)}` : 'Paid'}</span>
                  {s.owes > 0 && (
                    <button type="button" className="room-link" onClick={() => setPaying(s)}>
                      Mark paid
                    </button>
                  )}
                </p>
              )}
            </section>
          );
        })}
      {list === 'staff' && people.length > 0 && (
        <section className="room-card staff-school" aria-label="Staff">
          {people.map((p) => (
            <Tick
              key={p.id}
              label={p.name}
              on={p.here}
              onChange={(on) => void act({ do: 'person', person: p.id, here: on })}
            />
          ))}
        </section>
      )}
      {(list === 'teams' ? schools : people).length === 0 && (
        <p className="room-card">
          {wanted ? `Nothing matches “${search.trim()}”.` : 'Nobody is listed yet.'}
        </p>
      )}
      {paying && (
        <NativeDialog
          title={`Did ${paying.name} pay ${money(paying.owes ?? 0)}?`}
          onClose={() => setPaying(null)}
          className="room-dialog"
        >
          <p>
            That is for {count(paying.teams.length, 'team', 'teams')}. Only the director can change it back.
          </p>
          <div className="room-buttons">
            <button
              type="button"
              className="shell-button room-button is-primary"
              onClick={() => {
                void act({ do: 'paid', school: paying.name, owed: paying.owes ?? 0 });
                setPaying(null);
              }}
            >
              <ControlIcon name="check" />
              Mark paid
            </button>
            <button
              type="button"
              className="shell-button room-button"
              data-dialog-autofocus
              onClick={() => setPaying(null)}
            >
              Cancel
            </button>
          </div>
        </NativeDialog>
      )}
    </>
  );
}

function Tick(props: { label: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="staff-tick">
      <input type="checkbox" checked={props.on} onChange={(e) => props.onChange(e.target.checked)} />
      <span>{props.label}</span>
    </label>
  );
}

const money = (cents: number) =>
  (cents / 100).toLocaleString(undefined, {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: cents % 100 ? 2 : 0,
  });
