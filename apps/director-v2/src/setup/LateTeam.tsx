/** A team that turns up after games have started. It takes a place somebody left, or a bye. */
import { useState, type FormEvent } from 'react';
import type { SetupView } from '@qbsheet/hub-types';
import { Button } from '@qbsheet/ui';
import { useGo } from '../Answers';
import { Sheet } from '../ui/Sheet';
import { list } from '../ui/words';
import { player } from './readFile';

export function LateTeam({ view, onClose }: { view: SetupView; onClose: () => void }) {
  const { go } = useGo(true);
  const [name, setName] = useState('');
  const [players, setPlayers] = useState('');
  const [chosen, setChosen] = useState(0);
  const [round, setRound] = useState<number | null>(null);
  const spot = view.late.at(chosen);
  const from = spot?.rounds.find((r) => r === round) ?? spot?.place.round ?? null;
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!spot || from === null) return;
    const command = {
      do: 'join-late',
      name,
      players: players
        .split('\n')
        .filter((l) => l.trim())
        .map(player),
      place: { ...spot.place, round: from },
    } as const;
    if (await go(command)) onClose();
  };
  if (!spot) {
    return (
      <Sheet title="Add a late team" onClose={onClose}>
        <p>
          Every place is taken, and nobody has a bye. Add games for this team by hand, or take out a team that
          is not here. Then its place is free.
        </p>
      </Sheet>
    );
  }
  const plays = spot.plays.filter((r) => from === null || r >= from);
  return (
    <Sheet title="Add a late team" onClose={onClose}>
      <form className="fields" onSubmit={(e) => void save(e)}>
        <label>
          Team
          <input className="input" required value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label>
          Players, one per line
          <textarea
            className="input"
            rows={4}
            spellCheck={false}
            value={players}
            onChange={(e) => setPlayers(e.target.value)}
          />
        </label>
        <fieldset className="late-spots">
          <legend>Where it plays</legend>
          {view.late.map((s, i) => (
            <label key={i} className="check">
              <input
                type="radio"
                name="spot"
                checked={i === chosen}
                onChange={() => {
                  setChosen(i);
                  setRound(null);
                }}
              />
              {s.title}
            </label>
          ))}
        </fieldset>
        <label className="narrow">
          Starts in
          <select className="input" value={from ?? ''} onChange={(e) => setRound(Number(e.target.value))}>
            {spot.rounds.map((r) => (
              <option key={r} value={r}>
                Round {r}
              </option>
            ))}
          </select>
        </label>
        <p className="muted">
          {plays.length === 0 && 'Nobody there has a bye, so add its games yourself on the schedule. '}
          {plays.length > 0 &&
            `Plays in ${plays.length === 1 ? 'round' : 'rounds'} ${list(plays.map(String))}. `}
          Games it missed are not counted as losses.
          {spot.by_hand && ' The next stage has no place for one more team, so add its games there yourself.'}
        </p>
        <footer>
          <Button type="submit" variant="primary" isDisabled={!name.trim()}>
            Add team
          </Button>
        </footer>
      </form>
    </Sheet>
  );
}
