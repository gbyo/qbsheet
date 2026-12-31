/** How teams with the same record are put in order. */
import { useState, type FormEvent } from 'react';
import type { TieStep } from '@qbsheet/hub-types';
import { Button } from '@qbsheet/ui';
import { useGo } from '../Answers';
import { Icon } from '../ui/Icon';
import { Sheet } from '../ui/Sheet';
import { TIE_SETS, TIES } from './rules';

export function TieSheet({ order: now, onClose }: { order: TieStep[]; onClose: () => void }) {
  const { go } = useGo(true);
  const [order, setOrder] = useState(now);
  const left = TIES.filter((t) => !order.includes(t.step));
  const set = TIE_SETS.find((s) => s.order.join() === order.join());
  const move = (at: number, by: number) => {
    const next = [...order];
    [next[at], next[at + by]] = [next[at + by], next[at]];
    setOrder(next);
  };
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (await go({ do: 'set-tie-order', order })) onClose();
  };
  return (
    <Sheet title="When teams have the same record" onClose={onClose}>
      <form className="fields" onSubmit={(e) => void save(e)}>
        <label>
          Rules
          <select
            className="input"
            value={set?.name ?? ''}
            onChange={(e) => {
              const chosen = TIE_SETS.find((s) => s.name === e.target.value);
              if (chosen) setOrder(chosen.order);
            }}
          >
            {!set && <option value="">Your own</option>}
            {TIE_SETS.map((s) => (
              <option key={s.name}>{s.name}</option>
            ))}
          </select>
        </label>
        <div>
          <p className="muted">
            Each step only looks at teams the steps above left tied. If a tie is left at the end and it
            matters, you are asked.
          </p>
          <ol className="steps-list">
            {order.map((step, i) => {
              const name = TIES.find((t) => t.step === step)?.name ?? step;
              return (
                <li key={step}>
                  <span>{name}</span>
                  <button
                    type="button"
                    className="plain-icon"
                    aria-label={`Move ${name} up`}
                    disabled={i === 0}
                    onClick={() => move(i, -1)}
                  >
                    <Icon name="up" />
                  </button>
                  <button
                    type="button"
                    className="plain-icon"
                    aria-label={`Move ${name} down`}
                    disabled={i === order.length - 1}
                    onClick={() => move(i, 1)}
                  >
                    <Icon name="down" />
                  </button>
                  <button
                    type="button"
                    className="plain-icon"
                    aria-label={`Remove ${name}`}
                    onClick={() => setOrder(order.filter((s) => s !== step))}
                  >
                    <Icon name="close" />
                  </button>
                </li>
              );
            })}
          </ol>
          {left.length > 0 && (
            <select
              className="input"
              aria-label="Add a step"
              value=""
              onChange={(e) => setOrder([...order, e.target.value as TieStep])}
            >
              <option value="">Add a step…</option>
              {left.map((t) => (
                <option key={t.step} value={t.step}>
                  {t.name}
                </option>
              ))}
            </select>
          )}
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
