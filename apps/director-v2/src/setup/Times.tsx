/** When each round starts. Rooms, printed schedules and the Run screen all use these. */
import { useState, type FormEvent } from 'react';
import type { SetupView, Times as Plan } from '@qbsheet/hub-types';
import { Button } from '@qbsheet/ui';
import { useGo } from '../Answers';
import { Sheet } from '../ui/Sheet';
import { clock } from '../ui/words';

const toField = (n: number | null | undefined) =>
  n === null || n === undefined
    ? ''
    : `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
const fromField = (text: string) => {
  const [h, m] = text.split(':').map(Number);
  return text ? h * 60 + m : null;
};

export function Times({ view }: { view: SetupView }) {
  const [open, setOpen] = useState(false);
  const { start, each } = view.times;
  const last = view.schedule.at(-1);
  return (
    <div className="setting">
      <span>Start times</span>
      <p>
        {start === null
          ? 'Not planned'
          : `${clock(start)}, then every ${each} minutes. Round ${last?.round} at ${clock(last?.planned ?? start)}`}{' '}
        <button type="button" className="link" aria-label="Change times" onClick={() => setOpen(true)}>
          {start === null ? 'Plan' : 'Change'}
        </button>
      </p>
      {open && <TimesSheet view={view} onClose={() => setOpen(false)} />}
    </div>
  );
}

function TimesSheet({ view, onClose }: { view: SetupView; onClose: () => void }) {
  const { go } = useGo(true);
  const breaks = view.schedule.filter((s) => s.then);
  const [start, setStart] = useState<number | null>(view.times.start ?? 9 * 60);
  const [each, setEach] = useState(view.times.each || 40);
  const [fixed, setFixed] = useState<Plan['fixed']>(view.times.fixed);
  const [pauses, setPauses] = useState(() => new Map(breaks.map((s) => [s.round, s.then_minutes])));
  /** The same sum the hub does, so a change shows before it is saved. */
  const at = new Map<number, number>();
  let last = fixed[1] ?? start ?? 0;
  for (const s of view.schedule) {
    if (s.round > 1) last = fixed[s.round] ?? last + each + (pauses.get(s.round - 1) ?? 0);
    at.set(s.round, last);
  }
  const save = async (e: FormEvent) => {
    e.preventDefault();
    for (const s of breaks) {
      const minutes = pauses.get(s.round) ?? 0;
      if (minutes === s.then_minutes) continue;
      if (!(await go({ do: 'set-break', after_round: s.round, name: s.then, minutes }))) return;
    }
    if (await go({ do: 'set-times', times: { start, each, fixed } })) onClose();
  };
  return (
    <Sheet title="Start times" onClose={onClose}>
      <form className="fields" onSubmit={(e) => void save(e)}>
        <div className="pair">
          <label>
            Round 1 starts
            <input
              className="input"
              type="time"
              required
              value={toField(start)}
              onChange={(e) => setStart(fromField(e.target.value))}
            />
          </label>
          <label>
            Minutes for each round
            <input
              className="input"
              type="number"
              min={1}
              max={600}
              value={each}
              onChange={(e) => setEach(Number(e.target.value))}
            />
          </label>
          {breaks.map((s) => (
            <label key={s.round}>
              Minutes for {s.then?.toLowerCase()}
              <input
                className="input"
                type="number"
                min={0}
                max={600}
                value={pauses.get(s.round) ?? 0}
                onChange={(e) => setPauses(new Map(pauses).set(s.round, Number(e.target.value)))}
              />
            </label>
          ))}
        </div>
        <div>
          <p className="muted">Change one here if it starts at a time of its own.</p>
          <div className="packet-list times-list">
            {view.schedule.slice(1).map((s) => (
              <label key={s.round}>
                <span>Round {s.round}</span>
                <input
                  className={fixed[s.round] === undefined ? 'input' : 'input set'}
                  type="time"
                  value={toField(at.get(s.round))}
                  onChange={(e) => {
                    const next = { ...fixed };
                    const typed = fromField(e.target.value);
                    if (typed === null) delete next[s.round];
                    else next[s.round] = typed;
                    setFixed(next);
                  }}
                />
                {fixed[s.round] !== undefined && (
                  <button
                    type="button"
                    className="link"
                    onClick={(e) => {
                      e.preventDefault();
                      const next = { ...fixed };
                      delete next[s.round];
                      setFixed(next);
                    }}
                  >
                    Follow on
                  </button>
                )}
              </label>
            ))}
          </div>
        </div>
        <footer>
          {view.times.start !== null && (
            <Button
              variant="quiet"
              onPress={() =>
                void go({ do: 'set-times', times: { start: null, each, fixed: {} } }).then(
                  (ok) => ok && onClose(),
                )
              }
            >
              Do not plan times
            </Button>
          )}
          <Button type="submit" variant="primary">
            Save
          </Button>
        </footer>
      </form>
    </Sheet>
  );
}
