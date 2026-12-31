/** The scoring rules: one of the usual sets, one the director saved, or rounds they build here. */
import { useState, type FormEvent, type ReactNode } from 'react';
import type { Rules, Template, TieStep } from '@qbsheet/hub-types';
import { Button } from '@qbsheet/ui';
import { useGo } from '../Answers';
import { AWAY } from '../away';
import { hub } from '../hub';
import { Icon } from '../ui/Icon';
import { Sheet } from '../ui/Sheet';
import { Parts } from './Parts';
import { KNOWN, nameOf, settled, tieWords, tossups } from './rules';

type Put = (change: Partial<Rules>) => void;

export function RulesSheet({
  rules,
  ties,
  own,
  onOwn,
  onClose,
}: {
  rules: Rules;
  ties: TieStep[];
  /** Templates the director saved. */
  own: Template[];
  onOwn: (all: Template[]) => void;
  onClose: () => void;
}) {
  const { go } = useGo(true);
  const [r, setRules] = useState(rules);
  const [more, setMore] = useState(rules.more.join(', ').replaceAll('-', '−'));
  /** A saved template can bring its tie rules with it. */
  const [order, setOrder] = useState<TieStep[] | null>(null);
  const set: Put = (change) => setRules({ ...r, ...change });
  const whole = (): Rules => ({
    ...settled(r),
    more: more
      .replaceAll('−', '-')
      .split(/[\s,/]+/)
      .filter(Boolean)
      .map(Number),
  });
  const chosen = nameOf(whole(), own);
  const choose = (name: string) => {
    const saved = own.find((t) => t.name === name);
    const next = saved?.rules ?? KNOWN.flatMap((g) => g.sets).find(([n]) => n === name)?.[1];
    if (!next) return;
    setRules(next);
    setMore(next.more.join(', ').replaceAll('-', '−'));
    setOrder(saved?.ties ?? null);
  };
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!(await go({ do: 'set-rules', rules: whole(), force: false }))) return;
    if (order && !(await go({ do: 'set-tie-order', order }))) return;
    onClose();
  };
  const inParts = r.parts.length > 0;
  const bonuses = settled(r).bonuses;
  return (
    <Sheet title="Scoring" wide onClose={onClose}>
      <form className="fields rules" onSubmit={(e) => void save(e)}>
        <label>
          Rules
          <select className="input" value={chosen ?? ''} onChange={(e) => choose(e.target.value)}>
            {!chosen && <option value="">Your own</option>}
            {own.length > 0 && (
              <optgroup label="Saved by you">
                {own.map((t) => (
                  <option key={t.name}>{t.name}</option>
                ))}
              </optgroup>
            )}
            {KNOWN.map((g) => (
              <optgroup key={g.group} label={g.group}>
                {g.sets.map(([name]) => (
                  <option key={name}>{name}</option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
        {KNOWN.some((g) => g.group === 'State' && g.sets.some(([n]) => n === chosen)) && (
          <p className="muted">State rules change from year to year. Check these against this year’s.</p>
        )}
        {order && order.join() !== ties.join() && (
          <p className="muted">
            This template also sets how ties are settled: {tieWords(order).toLowerCase()}.
          </p>
        )}

        <Section title="Each game">
          <Check
            label="Build it in parts, such as tossups and then a directed round"
            value={inParts}
            on={(yes) =>
              set(
                yes
                  ? { parts: [tossups(r.tossups, r.bonuses)], timed: false, halves: false }
                  : { ...settled(r), parts: [], lightning: false },
              )
            }
          />
          {inParts && <Parts rules={r} onChange={(parts) => set({ parts })} />}
          <div className="rule-grid">
            {!inParts && <Num label="Tossups" value={r.tossups} on={(n) => set({ tossups: n ?? 0 })} />}
            <Num label="Players at a time" value={r.players} on={(n) => set({ players: n ?? 0 })} />
          </div>
        </Section>

        <Section title="Points for a tossup">
          <div className="rule-grid">
            <Num label="Correct" value={r.tossup} on={(n) => set({ tossup: n ?? 0 })} />
            <Worth
              label="Power"
              value={r.power}
              usual={r.tossup + 5}
              on={(power) => set(power === null ? { power, super_power: null } : { power })}
            />
            <Worth
              label="Superpower"
              value={r.super_power}
              usual={(r.power ?? r.tossup) + 5}
              on={(super_power) =>
                set(
                  super_power === null || r.power !== null
                    ? { super_power }
                    : { super_power, power: r.tossup + 5 },
                )
              }
            />
            <Worth
              label="Neg"
              value={r.neg}
              usual={-5}
              on={(neg) => set({ neg: neg === null ? null : -Math.abs(neg) })}
            />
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
        </Section>

        <Section title="Bonuses">
          {!inParts && (
            <Check
              label="A correct tossup earns a bonus"
              value={r.bonuses}
              on={(yes) =>
                set(yes ? { bonuses: yes } : { bonuses: yes, bouncebacks: false, overtime_bonuses: false })
              }
            />
          )}
          {inParts && !bonuses && <p className="muted">No part above has bonuses.</p>}
          {bonuses && (
            <>
              <div className="rule-grid">
                <Num
                  label="Parts in a bonus"
                  value={r.bonus_parts}
                  on={(n) => set({ bonus_parts: n ?? 0 })}
                />
                <Num
                  label={r.bonus_total === null ? 'Points for each' : 'Points go up by'}
                  value={r.bonus_part}
                  on={(n) => set({ bonus_part: n ?? 0 })}
                />
                {r.bonus_total !== null && (
                  <Num
                    label="Most a bonus is worth"
                    value={r.bonus_total}
                    on={(n) => set({ bonus_total: n ?? 0 })}
                  />
                )}
              </div>
              <Check
                label="Parts are worth different amounts"
                value={r.bonus_total !== null}
                on={(uneven) => set({ bonus_total: uneven ? r.bonus_parts * r.bonus_part : null })}
              />
              <Check
                label="Bouncebacks: missed parts go to the other team"
                value={r.bouncebacks}
                on={(bouncebacks) => set({ bouncebacks })}
              />
            </>
          )}
        </Section>

        <Section title="Halftime, timeouts and the clock">
          {!inParts && (
            <>
              <Check
                label="Halftime"
                value={r.halves}
                on={(halves) =>
                  set({ halves, half_minutes: halves && r.timed ? (r.half_minutes ?? 9) : null })
                }
              />
              <Check
                label="Timed: the clock can end a game early"
                value={r.timed}
                on={(timed) => set({ timed, half_minutes: timed && r.halves ? (r.half_minutes ?? 9) : null })}
              />
            </>
          )}
          <div className="rule-grid">
            {!inParts && r.halves && r.timed && (
              <Num
                label="Minutes in each half"
                value={r.half_minutes}
                on={(half_minutes) => set({ half_minutes })}
              />
            )}
            <Num
              label="Timeouts for each team"
              value={r.timeouts}
              on={(n) => set({ timeouts: n ?? 0, timeout_seconds: n ? (r.timeout_seconds ?? 60) : null })}
            />
            {r.timeouts > 0 && (
              <Num
                label="Seconds in a timeout"
                value={r.timeout_seconds}
                on={(timeout_seconds) => set({ timeout_seconds })}
              />
            )}
          </div>
          <Check
            label="Substitutions only at breaks, in timeouts and before overtime"
            value={r.subs_at_breaks}
            on={(subs_at_breaks) => set({ subs_at_breaks })}
          />
        </Section>

        <Section title="Overtime and ending early">
          <div className="rule-grid">
            {r.overtime_first_to === null ? (
              <Num label="Overtime tossups" value={r.overtime} on={(n) => set({ overtime: n ?? 0 })} />
            ) : (
              <Num
                label="Overtime goes to the first with"
                unit="correct tossups"
                value={r.overtime_first_to}
                on={(overtime_first_to) => set({ overtime_first_to })}
              />
            )}
          </div>
          <Check
            label="Overtime is a race to a number of correct tossups"
            value={r.overtime_first_to !== null}
            on={(race) => set({ overtime_first_to: race ? 2 : null })}
          />
          {bonuses && (
            <Check
              label="Overtime tossups have bonuses"
              value={r.overtime_bonuses}
              on={(overtime_bonuses) => set({ overtime_bonuses })}
            />
          )}
          <div className="rule-grid">
            <Worth
              label="Stop when a team passes"
              unit="points"
              value={r.ends_above}
              usual={500}
              on={(ends_above) => set({ ends_above })}
            />
            {bonuses && (
              <Worth
                label="Stop after this many bonuses"
                unit=""
                value={r.bonus_limit}
                usual={20}
                on={(bonus_limit) => set({ bonus_limit })}
              />
            )}
          </div>
          {!inParts && (
            <Check
              label="Lightning rounds, entered as one score for each team"
              value={r.lightning}
              on={(lightning) => set({ lightning })}
            />
          )}
        </Section>

        {/* They are kept on the laptop, for its other tournaments. */}
        {!AWAY && <Keep name={chosen} own={own} rules={whole} ties={order ?? ties} onKept={onOwn} />}
        <footer>
          <Button type="submit" variant="primary">
            Save
          </Button>
        </footer>
      </form>
    </Sheet>
  );
}

const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="rules-section">
    <h3>{title}</h3>
    {children}
  </section>
);

function Num(props: { label: string; value: number | null; unit?: string; on: (n: number | null) => void }) {
  return (
    <label>
      {props.label}
      <span className={props.unit ? 'with-unit' : undefined}>
        <input
          className="input"
          type="number"
          value={props.value ?? ''}
          onChange={(e) => props.on(e.target.value === '' ? null : Number(e.target.value))}
        />
        {props.unit && <small>{props.unit}</small>}
      </span>
    </label>
  );
}

function Check(props: { label: string; value: boolean; on: (yes: boolean) => void }) {
  return (
    <label className="check">
      <input type="checkbox" checked={props.value} onChange={(e) => props.on(e.target.checked)} />
      {props.label}
    </label>
  );
}

/** A number the rules can also leave out. */
function Worth(props: {
  label: string;
  unit?: string;
  value: number | null;
  usual: number;
  on: (n: number | null) => void;
}) {
  const { label, unit = 'points', value, usual, on } = props;
  return (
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
        aria-label={`${label} ${unit}`.trim()}
        disabled={value === null}
        value={value ?? ''}
        onChange={(e) => on(Number(e.target.value))}
      />
    </div>
  );
}

/** Save these rules under a name, for this tournament and any later one on this computer. */
function Keep(props: {
  /** What these rules are already called. */
  name: string | undefined;
  own: Template[];
  rules: () => Rules;
  ties: TieStep[];
  onKept: (all: Template[]) => void;
}) {
  const { name: known, own, rules, ties, onKept } = props;
  const { run } = useGo();
  const [name, setName] = useState<string | null>(null);
  const mine = own.some((t) => t.name === known);
  const keep = (as: string, template: Template | null) =>
    run(async () => onKept(await hub.keepTemplate(as, template)));
  const save = async () => {
    if (!name?.trim()) return;
    if (await keep(name, { name, rules: rules(), ties })) setName(null);
  };
  if (name !== null) {
    const replaces = own.some((t) => t.name.toLowerCase() === name.trim().toLowerCase());
    return (
      <div className="keep">
        <label>
          Template name
          <input
            className="input"
            // The director just asked to name it.
            // eslint-disable-next-line jsx-a11y/no-autofocus
            autoFocus
            maxLength={60}
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return;
              e.preventDefault();
              void save();
            }}
          />
        </label>
        <Button isDisabled={!name.trim()} onPress={() => void save()}>
          <Icon name="save" /> {replaces ? 'Replace template' : 'Save template'}
        </Button>
        <Button variant="quiet" onPress={() => setName(null)}>
          Cancel
        </Button>
      </div>
    );
  }
  return (
    <div className="keep">
      {mine && known ? (
        <Button variant="quiet" onPress={() => void keep(known, null)}>
          <Icon name="close" /> Delete the template {known}
        </Button>
      ) : (
        !known && (
          <Button variant="quiet" onPress={() => setName('')}>
            <Icon name="save" /> Save as a template
          </Button>
        )
      )}
    </div>
  );
}
