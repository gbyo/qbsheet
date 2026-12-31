import { useState, type FormEvent } from 'react';
import type { SetupTeam, SetupView } from '@qbsheet/hub-types';
import { Button } from '@qbsheet/ui';
import { useGo } from '../Answers';
import { Icon } from '../ui/Icon';
import { Sheet } from '../ui/Sheet';
import { count } from '../ui/words';
import { likelyDivision } from './fields';

interface Row {
  key: number;
  /** `null` until it is saved. */
  id: number | null;
  name: string;
}

/** Name the divisions, and say who is in each. Both are saved together. */
export function DivisionSheet({ view, onClose }: { view: SetupView; onClose: () => void }) {
  const { go } = useGo(true);
  const none = view.divisions.length === 0;
  const [rows, setRows] = useState<Row[]>(() =>
    none
      ? ['Varsity', 'JV'].map((name, key) => ({ key, id: null, name }))
      : view.divisions.map(({ id, name }, key) => ({ key, id, name })),
  );
  /** Where the director put each team, by row. The rest follow their names until then. */
  const [put, setPut] = useState<Record<number, number>>({});
  const next = Math.max(...rows.map((r) => r.key)) + 1;
  const names = rows.map((r) => r.name);
  const rowOf = (t: SetupTeam) => {
    const chosen = rows.find((r) => r.key === put[t.id]);
    const now = rows.find((r) => r.id !== null && r.id === t.division);
    return chosen ?? now ?? rows[none ? likelyDivision(t, names) : 0];
  };
  const fixed = view.in_play;
  const save = async (e: FormEvent) => {
    e.preventDefault();
    const divisions = rows.map((r) => ({
      id: r.id,
      name: r.name,
      teams: fixed ? [] : view.teams.filter((t) => rowOf(t) === r).map((t) => t.id),
    }));
    if (await go({ do: 'set-divisions', divisions, force: false })) onClose();
  };
  const remove = async () => {
    // One division is the same as none.
    const { id, name } = view.divisions[0];
    if (await go({ do: 'set-divisions', divisions: [{ id, name, teams: [] }], force: false })) onClose();
  };
  return (
    <Sheet title="Divisions" onClose={onClose}>
      <form className="fields" onSubmit={(e) => void save(e)}>
        <p className="muted">
          Teams only play others in their division. Each one has its own format, packets, standings and
          champion.
        </p>
        <div className="division-names">
          {rows.map((r, i) => (
            <div key={r.key}>
              <input
                className="input"
                aria-label={`Division ${i + 1}`}
                value={r.name}
                required
                onChange={(e) => setRows(rows.map((x) => (x === r ? { ...x, name: e.target.value } : x)))}
              />
              <small>{count(view.teams.filter((t) => rowOf(t) === r).length, 'team')}</small>
              {!fixed && rows.length > 2 && (
                <button
                  type="button"
                  className="plain-icon"
                  aria-label={`Remove ${r.name}`}
                  onClick={() => setRows(rows.filter((x) => x !== r))}
                >
                  <Icon name="close" />
                </button>
              )}
            </div>
          ))}
          {!fixed && rows.length < 8 && (
            <button
              type="button"
              className="link"
              onClick={() => setRows([...rows, { key: next, id: null, name: '' }])}
            >
              Add another division
            </button>
          )}
        </div>
        {!fixed && view.teams.length > 0 && (
          <ul className="division-teams" aria-label="Division of each team">
            {view.teams.map((t) => (
              <li key={t.id}>
                <label htmlFor={`in-${t.id}`}>{t.name}</label>
                <select
                  id={`in-${t.id}`}
                  className="input"
                  value={rowOf(t).key}
                  onChange={(e) => setPut({ ...put, [t.id]: Number(e.target.value) })}
                >
                  {rows.map((r, i) => (
                    <option key={r.key} value={r.key}>
                      {r.name || `Division ${i + 1}`}
                    </option>
                  ))}
                </select>
              </li>
            ))}
          </ul>
        )}
        <footer>
          {!none && !fixed && (
            <Button variant="quiet" onPress={() => void remove()}>
              Remove divisions
            </Button>
          )}
          <Button type="submit" variant="primary">
            {none ? 'Add divisions' : 'Save'}
          </Button>
        </footer>
      </form>
    </Sheet>
  );
}
