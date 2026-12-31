import { useState, type FormEvent } from 'react';
import type { PlaceSwap, ReportView } from '@qbsheet/hub-types';
import { Button } from '@qbsheet/ui';
import { useGo } from '../Answers';
import { Icon } from '../ui/Icon';
import { Sheet } from '../ui/Sheet';

/** Nothing chosen. The first team is number 0. */
const NONE = -1;

/** Trade two teams' final places, for a reason the games do not show. */
export function Places({
  view,
  others,
  onClose,
}: {
  view: ReportView;
  /** Trades in other divisions, which stay. */
  others: PlaceSwap[];
  onClose: () => void;
}) {
  const { go } = useGo(true);
  const [teams, setTeams] = useState([NONE, NONE]);
  const [reason, setReason] = useState('');
  const name = (id: number) => view.teams.find((t) => t.line.team === id)?.line.name ?? '';
  const set = (swaps: PlaceSwap[]) => go({ do: 'set-swaps', swaps: [...others, ...swaps] });
  const add = async (e: FormEvent) => {
    e.preventDefault();
    if (await set([...view.swaps, { teams: [teams[0], teams[1]], reason }])) onClose();
  };
  return (
    <Sheet title="Change final places" onClose={onClose}>
      <form className="fields" onSubmit={(e) => void add(e)}>
        {view.swaps.length > 0 && (
          <ul className="swaps" aria-label="Places already traded">
            {view.swaps.map((s, i) => (
              <li key={i}>
                <span>
                  {name(s.teams[0])} and {name(s.teams[1])}
                  <small>{s.reason}</small>
                </span>
                <button
                  type="button"
                  className="plain-icon"
                  aria-label={`Undo the trade of ${name(s.teams[0])} and ${name(s.teams[1])}`}
                  onClick={() => void set(view.swaps.filter((_, k) => k !== i))}
                >
                  <Icon name="close" />
                </button>
              </li>
            ))}
          </ul>
        )}
        <p className="muted">Choose two teams to trade places. Their records stay the same.</p>
        {[0, 1].map((i) => (
          <label key={i}>
            {i ? 'Second team' : 'First team'}
            <select
              className="input"
              value={teams[i]}
              onChange={(e) => setTeams(teams.map((t, k) => (k === i ? Number(e.target.value) : t)))}
            >
              <option value={NONE} />
              {view.teams
                .filter((t) => t.line.team !== teams[1 - i])
                .map((t) => (
                  <option key={t.line.team} value={t.line.team}>
                    {t.rank}. {t.line.name}
                  </option>
                ))}
            </select>
          </label>
        ))}
        <label>
          Reason, printed under the standings
          <input
            className="input"
            value={reason}
            placeholder="Riverton used a player who was not eligible."
            onChange={(e) => setReason(e.target.value)}
          />
        </label>
        <footer>
          <Button type="submit" variant="primary" isDisabled={teams.includes(NONE) || !reason.trim()}>
            Trade places
          </Button>
        </footer>
      </form>
    </Sheet>
  );
}
