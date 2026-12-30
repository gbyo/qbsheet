import { useState, type FormEvent } from 'react';
import type { RoomRules, Rules } from '@qbsheet/hub-types';
import { Button } from '@qbsheet/ui';
import { useGo } from '../Answers';
import { Sheet } from '../ui/Sheet';

const minus = (n: number) => String(n).replace('-', '−');

const BASE: Rules = {
  tossups: 20,
  tossup: 10,
  power: 15,
  super_power: null,
  more: [],
  neg: -5,
  bonuses: true,
  bouncebacks: false,
  bonus_parts: 3,
  bonus_part: 10,
  bonus_total: null,
  overtime: 3,
  overtime_bonuses: false,
  lightning: false,
  players: 4,
  timed: false,
};
/** The usual sets of rules, so most directors never look further. */
const KNOWN: [string, Rules][] = [
  ['NAQT, untimed', BASE],
  ['NAQT, timed', { ...BASE, tossups: 24, timed: true }],
  ['ACF', { ...BASE, power: null, overtime: 1 }],
  ['ACF with powers', { ...BASE, overtime: 1 }],
  ['PACE', { ...BASE, power: 20, neg: null, bouncebacks: true, overtime: 1 }],
];
const FIELDS = Object.keys(BASE) as (keyof Rules)[];
const known = (r: Rules) => KNOWN.find(([, k]) => FIELDS.every((f) => String(k[f]) === String(r[f])))?.[0];

/** Every value a tossup answer can have, highest first. */
export const answerValues = (r: Rules | RoomRules) =>
  [r.super_power, r.power, r.tossup, r.neg, ...(r.more ?? [])]
    .filter((v) => v !== null)
    .sort((a, b) => b - a);
const bonusMost = (r: Rules) => r.bonus_total ?? r.bonus_parts * r.bonus_part;

/** "20 tossups, 15/10/−5, with bonuses" */
export function summary(r: Rules) {
  const values = answerValues(r).map(minus);
  const extras = [
    r.bouncebacks && 'bouncebacks',
    r.lightning && 'lightning rounds',
    r.bonuses && bonusMost(r) !== 30 && `bonuses worth ${r.bonus_total ? 'up to ' : ''}${bonusMost(r)}`,
  ].filter(Boolean);
  return [
    `${r.tossups} tossups${r.timed ? ' against the clock' : ''}`,
    values.length > 1 ? values.join('/') : `${values[0]} points each`,
    (r.bonuses ? 'with bonuses' : 'no bonuses') + extras.map((x) => ` and ${x}`).join(''),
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
  const [more, setMore] = useState(rules.more.map(minus).join(', '));
  const set = (change: Partial<Rules>) => setRules({ ...r, ...change });
  const save = async (e: FormEvent) => {
    e.preventDefault();
    const others = more
      .replaceAll('−', '-')
      .split(/[\s,/]+/)
      .filter(Boolean)
      .map(Number);
    if (await go({ do: 'set-rules', rules: { ...r, more: others }, force: false })) onClose();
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
  /** Points for one kind of answer, or nothing at all when the rules leave it out. */
  const worth = (label: string, value: number | null, usual: number, on: (n: number | null) => void) => (
    <div className="worth">
      <label className="check">
        <input
          type="checkbox"
          checked={value !== null}
          onChange={(e) => on(e.target.checked ? usual : null)}
        />
        {label}
      </label>
      <input
        className="input"
        type="number"
        aria-label={`${label} points`}
        disabled={value === null}
        value={value ?? ''}
        onChange={(e) => on(Number(e.target.value))}
      />
    </div>
  );
  return (
    <Sheet title="Scoring" onClose={onClose}>
      <form className="fields" onSubmit={(e) => void save(e)}>
        <label>
          Rules
          <select
            className="input"
            value={known(r) ?? ''}
            onChange={(e) => {
              const [, chosen] = KNOWN.find(([name]) => name === e.target.value) ?? [];
              if (!chosen) return;
              setRules(chosen);
              setMore('');
            }}
          >
            {!known(r) && <option value="">Your own</option>}
            {KNOWN.map(([name]) => (
              <option key={name}>{name}</option>
            ))}
          </select>
        </label>
        <div className="rule-grid">
          {number('Tossups', r.tossups, (tossups) => set({ tossups }))}
          {number('Players at a time', r.players, (players) => set({ players }))}
          {number('Tossup points', r.tossup, (tossup) => set({ tossup }))}
          {worth('Power', r.power, r.tossup + 5, (power) =>
            set(power === null ? { power, super_power: null } : { power }),
          )}
          {worth('Superpower', r.super_power, (r.power ?? r.tossup) + 5, (super_power) =>
            set(
              super_power === null || r.power !== null
                ? { super_power }
                : { super_power, power: r.tossup + 5 },
            ),
          )}
          {worth('Neg', r.neg, -5, (neg) => set({ neg: neg === null ? null : -Math.abs(neg) }))}
          <label>
            Other point values
            <input
              className="input"
              placeholder="5, −10"
              pattern="[\d\s,/\-−]*"
              value={more}
              onChange={(e) => setMore(e.target.value)}
            />
          </label>
        </div>
        {check('Bonuses', r.bonuses, (bonuses) =>
          set(bonuses ? { bonuses } : { bonuses, bouncebacks: false, overtime_bonuses: false }),
        )}
        {r.bonuses && (
          <div className="rule-grid">
            {number('Bonus parts', r.bonus_parts, (bonus_parts) => set({ bonus_parts }))}
            {number(
              r.bonus_total === null ? 'Points per part' : 'Points go up by',
              r.bonus_part,
              (bonus_part) => set({ bonus_part }),
            )}
            {check('Parts worth different amounts', r.bonus_total !== null, (uneven) =>
              set({ bonus_total: uneven ? r.bonus_parts * r.bonus_part : null }),
            )}
            {r.bonus_total !== null &&
              number('Most a bonus is worth', r.bonus_total, (bonus_total) => set({ bonus_total }))}
          </div>
        )}
        <div className="rule-grid">
          {number('Overtime tossups', r.overtime, (overtime) => set({ overtime }))}
        </div>
        <div className="rule-checks">
          {r.bonuses &&
            check('Bouncebacks: missed parts go to the other team', r.bouncebacks, (bouncebacks) =>
              set({ bouncebacks }),
            )}
          {r.bonuses &&
            check('Overtime tossups have bonuses', r.overtime_bonuses, (overtime_bonuses) =>
              set({ overtime_bonuses }),
            )}
          {check('Timed rounds: the clock can end a game early', r.timed, (timed) => set({ timed }))}
          {check('Lightning rounds', r.lightning, (lightning) => set({ lightning }))}
        </div>
        <footer>
          <Button type="submit" variant="primary">
            Save
          </Button>
        </footer>
      </form>
    </Sheet>
  );
}
