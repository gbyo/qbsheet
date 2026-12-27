import { useState, type FormEvent } from 'react';
import type { Rules } from '@qbsheet/hub-types';
import { Button } from '@qbsheet/ui';
import { useGo } from '../Answers';
import { Sheet } from '../ui/Sheet';

const minus = (n: number) => String(n).replace('-', '−');

/** "20 tossups, 15/10/−5, with bonuses" */
function summary(r: Rules) {
  const values = [r.power, r.tossup, r.neg].filter((v) => v !== null).map(minus);
  return [
    `${r.tossups} tossups${r.timed ? ' against the clock' : ''}`,
    values.length > 1 ? values.join('/') : `${values[0]} points each`,
    r.bonuses ? `with bonuses${r.bouncebacks ? ' and bouncebacks' : ''}` : 'no bonuses',
  ].join(', ');
}

export function Scoring({ rules }: { rules: Rules }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="setting">
      <span>Scoring</span>
      <p>
        {summary(rules)}{' '}
        <button type="button" className="link" aria-label="Change scoring" onClick={() => setOpen(true)}>
          Change
        </button>
      </p>
      {open && <ScoringSheet rules={rules} onClose={() => setOpen(false)} />}
    </div>
  );
}

function ScoringSheet({ rules, onClose }: { rules: Rules; onClose: () => void }) {
  const { go } = useGo();
  const [r, setRules] = useState(rules);
  const set = (change: Partial<Rules>) => setRules({ ...r, ...change });
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (await go({ do: 'set-rules', rules: r, force: false })) onClose();
  };
  const number = (label: string, value: number, on: (n: number) => void) => (
    <label>
      {label}
      <input className="input" type="number" value={value} onChange={(e) => on(Number(e.target.value))} />
    </label>
  );
  const check = (label: string, value: boolean, on: (yes: boolean) => void) => (
    <label className="check">
      <input type="checkbox" checked={value} onChange={(e) => on(e.target.checked)} />
      {label}
    </label>
  );
  return (
    <Sheet title="Scoring" onClose={onClose}>
      <form className="fields" onSubmit={(e) => void save(e)}>
        <div className="pair">
          {number('Tossups in a game', r.tossups, (tossups) => set({ tossups }))}
          {number('Points for a tossup', r.tossup, (tossup) => set({ tossup }))}
        </div>
        <div className="pair">
          {check('Powers', r.power !== null, (yes) => set({ power: yes ? r.tossup + 5 : null }))}
          {r.power !== null && number('Points for a power', r.power, (power) => set({ power }))}
        </div>
        <div className="pair">
          {check('Negs', r.neg !== null, (yes) => set({ neg: yes ? -5 : null }))}
          {r.neg !== null && number('Points lost for a neg', -r.neg, (n) => set({ neg: -n }))}
        </div>
        {check('Bonuses, three parts of 10 points', r.bonuses, (bonuses) => set({ bonuses }))}
        {r.bonuses &&
          check('The other team can answer missed bonus parts', r.bouncebacks, (bouncebacks) =>
            set({ bouncebacks }),
          )}
        {check('Rounds are timed', r.timed, (timed) => set({ timed }))}
        {number('Players per team at a time', r.players, (players) => set({ players }))}
        <footer>
          <Button type="submit" variant="primary">
            Save
          </Button>
        </footer>
      </form>
    </Sheet>
  );
}
