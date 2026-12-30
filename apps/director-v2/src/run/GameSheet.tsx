import { useState, type FormEvent } from 'react';
import type { Outcome, RoundView, RunGame } from '@qbsheet/hub-types';
import { Button } from '@qbsheet/ui';
import { useGo } from '../Answers';
import { Sheet } from '../ui/Sheet';
import { useFocus } from '../ui/useFocus';

/** Type or fix a result, or move the game to another room. */
export function GameSheet({
  game,
  round,
  onRoom,
  onClose,
}: {
  game: RunGame;
  round: RoundView;
  onRoom: (room: number) => void;
  onClose: () => void;
}) {
  const { go } = useGo();
  const field = useFocus<HTMLInputElement>();
  const settled = game.state === 'final' || game.forfeit;
  const [points, setPoints] = useState(
    settled && !game.forfeit ? (game.points?.map(String) ?? ['', '']) : ['', ''],
  );
  const [outcome, setOutcome] = useState<Outcome>(
    !game.forfeit ? 'played' : game.winner === 0 ? 'second-forfeits' : 'first-forfeits',
  );
  const [room, setRoom] = useState(game.room);
  const played = outcome === 'played';
  const typed = !played || points.some((p) => p.trim() !== '');
  const moved = room !== game.room;
  const numbers = points.map(Number) as [number, number];
  const whole = !played || (points.every((p) => p.trim() !== '') && numbers.every(Number.isInteger));
  // A move can be saved by itself, before there is a score.
  const valid = whole || (moved && !typed);
  const others = round.games.filter((g) => g.id !== game.id && g.room !== null);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    if (moved && room !== null && !(await go({ do: 'move-game', game: game.id, room }))) return;
    if (
      !typed ||
      (await go({
        do: 'enter-result',
        game: game.id,
        points: played ? numbers : [0, 0],
        outcome,
        force: false,
      }))
    )
      onClose();
  };
  return (
    <Sheet title={`Round ${round.round}, ${game.room_name}`} onClose={onClose}>
      <form className="fields" onSubmit={(e) => void save(e)}>
        <div className="score-entry">
          {game.names.map((n, i) => (
            <label key={i}>
              {n}
              <input
                className="input"
                inputMode="numeric"
                ref={i === 0 ? field : undefined}
                disabled={!played}
                value={played ? points[i] : ''}
                onChange={(e) => setPoints(points.map((p, k) => (k === i ? e.target.value : p)))}
              />
            </label>
          ))}
        </div>
        <label>
          Forfeit
          <select className="input" value={outcome} onChange={(e) => setOutcome(e.target.value as Outcome)}>
            <option value="played">No forfeit</option>
            <option value="first-forfeits">{game.names[0]} forfeited</option>
            <option value="second-forfeits">{game.names[1]} forfeited</option>
          </select>
        </label>
        {!settled && others.length + round.free_rooms.length > 0 && (
          <label>
            Room
            <select className="input" value={room ?? ''} onChange={(e) => setRoom(Number(e.target.value))}>
              <option value={game.room ?? ''}>{game.room_name}</option>
              {round.free_rooms.map((r) => (
                <option key={`free${r.id}`} value={r.id}>
                  {r.name}, empty this round
                </option>
              ))}
              {others.map((g) => (
                <option key={g.id} value={g.room ?? ''}>
                  {g.room_name}, trading places with {g.names[0]} and {g.names[1]}
                </option>
              ))}
            </select>
          </label>
        )}
        {moved && (game.state === 'playing' || game.state === 'no-contact') && (
          <p className="muted">
            This game has started. The device in {game.room_name} keeps its score until the game ends.
          </p>
        )}
        {game.room !== null && !settled && !game.device && (
          <p className="muted">
            {game.room_name} has no device connected.{' '}
            <button type="button" className="link" onClick={() => onRoom(game.room as number)}>
              Show its code
            </button>
          </p>
        )}
        <footer>
          {settled && (
            <Button
              variant="quiet"
              onPress={() =>
                void go({ do: 'clear-result', game: game.id, force: false }).then((ok) => ok && onClose())
              }
            >
              Erase this score
            </Button>
          )}
          <Button type="submit" variant="primary" isDisabled={!valid}>
            Save
          </Button>
        </footer>
      </form>
    </Sheet>
  );
}
