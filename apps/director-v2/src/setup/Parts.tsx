/** The parts of a game, in the order they are played. */
import type { Part, Rules } from '@qbsheet/hub-types';
import { Icon } from '../ui/Icon';
import { KINDS, most } from './rules';

type Turns = Extract<Part, { kind: 'turns' }>;

export function Parts({ rules, onChange }: { rules: Rules; onChange: (parts: Part[]) => void }) {
  const { parts } = rules;
  const put = (at: number, part: Part) => onChange(parts.map((p, i) => (i === at ? part : p)));
  const move = (at: number, by: number) => {
    const next = [...parts];
    [next[at], next[at + by]] = [next[at + by], next[at]];
    onChange(next);
  };
  const total = parts.reduce((n, p) => n + most(p, rules), 0);
  return (
    <div className="parts">
      <ol>
        {parts.map((p, i) => {
          const name = p.kind === 'tossups' ? 'Tossups' : p.name || 'this part';
          return (
            <li key={i}>
              <header>
                <span className="part-number">{i + 1}</span>
                {p.kind === 'tossups' ? (
                  <b>Tossups</b>
                ) : (
                  <input
                    className="input"
                    aria-label={`Name of part ${i + 1}`}
                    value={p.name}
                    onChange={(e) => put(i, { ...p, name: e.target.value })}
                  />
                )}
                <small>up to {most(p, rules)} points</small>
                <button
                  type="button"
                  className="plain-icon"
                  aria-label={`Move part ${i + 1}, ${name}, up`}
                  disabled={i === 0}
                  onClick={() => move(i, -1)}
                >
                  <Icon name="up" />
                </button>
                <button
                  type="button"
                  className="plain-icon"
                  aria-label={`Move part ${i + 1}, ${name}, down`}
                  disabled={i === parts.length - 1}
                  onClick={() => move(i, 1)}
                >
                  <Icon name="down" />
                </button>
                <button
                  type="button"
                  className="plain-icon"
                  aria-label={`Remove part ${i + 1}, ${name}`}
                  disabled={parts.length === 1}
                  onClick={() => onChange(parts.filter((_, k) => k !== i))}
                >
                  <Icon name="close" />
                </button>
              </header>
              {p.kind === 'tossups' ? (
                <div className="part-fields">
                  <Small label="How many" value={p.count} on={(count) => put(i, { ...p, count })} />
                  <Yes label="With bonuses" value={p.bonuses} on={(bonuses) => put(i, { ...p, bonuses })} />
                </div>
              ) : (
                <TurnFields part={p} onChange={(to) => put(i, { ...p, ...to })} />
              )}
              {i < parts.length - 1 && (
                <label className="part-then">
                  Then
                  <select
                    className="input"
                    aria-label={`After part ${i + 1}`}
                    value={p.then}
                    onChange={(e) => put(i, { ...p, then: e.target.value })}
                  >
                    <option value="">go straight on</option>
                    {[...new Set(['Break', 'Halftime', p.then])].filter(Boolean).map((t) => (
                      <option key={t} value={t}>
                        {t === 'Break' ? 'a break' : t === 'Halftime' ? 'halftime' : t}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </li>
          );
        })}
      </ol>
      <div className="parts-add" role="group" aria-label="Add a part">
        {KINDS.map((k) => (
          <button
            key={k.name}
            type="button"
            title={k.about}
            onClick={() => onChange([...parts, fresh(k.make(rules), parts)])}
          >
            <Icon name="add" /> {k.name}
          </button>
        ))}
      </div>
      {parts.length > 1 && <p className="muted">One team can score up to {total} points before overtime.</p>}
    </div>
  );
}

/** A second directed round is usually like the first. */
function fresh(made: Part, parts: Part[]): Part {
  if (made.kind !== 'turns') return made;
  const like = parts.find((p) => p.kind === 'turns' && p.name === made.name);
  return like ? { ...like, then: '' } : made;
}

function TurnFields({ part: p, onChange }: { part: Turns; onChange: (to: Partial<Turns>) => void }) {
  return (
    <>
      <div className="part-fields">
        <Small label="Turns for each team" value={p.each} on={(each) => onChange({ each })} />
        <Small label="Answers in a turn" value={p.answers} on={(answers) => onChange({ answers })} />
        <Small label="Points for each" value={p.points} on={(points) => onChange({ points })} />
        <Small
          label={p.answers > 1 ? 'Extra for all of them' : 'Extra points'}
          value={p.sweep}
          on={(sweep) => onChange({ sweep })}
        />
        <Small
          label="Seconds in a turn"
          value={p.seconds}
          placeholder="No limit"
          on={(n) => onChange({ seconds: n || null })}
        />
      </div>
      <Yes
        label="The other team can answer what is missed"
        value={p.rebound}
        on={(rebound) => onChange({ rebound })}
      />
    </>
  );
}

function Small(props: {
  label: string;
  value: number | null;
  placeholder?: string;
  on: (n: number) => void;
}) {
  return (
    <label>
      {props.label}
      <input
        className="input"
        type="number"
        min={0}
        placeholder={props.placeholder}
        value={props.value ?? ''}
        onChange={(e) => props.on(Number(e.target.value))}
      />
    </label>
  );
}

const Yes = (props: { label: string; value: boolean; on: (yes: boolean) => void }) => (
  <label className="check">
    <input type="checkbox" checked={props.value} onChange={(e) => props.on(e.target.checked)} />
    {props.label}
  </label>
);
