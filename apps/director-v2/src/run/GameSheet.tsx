import { useEffect, useState, type FormEvent } from 'react';
import type { Outcome, RoundView, RunGame, SheetView } from '@qbsheet/hub-types';
import { Button } from '@qbsheet/ui';
import { useGo } from '../Answers';
import { hub } from '../hub';
import { Icon } from '../ui/Icon';
import { packetOf } from '../setup/rounds';
import { Sheet } from '../ui/Sheet';
import { useFocus } from '../ui/useFocus';
import { BoxScore } from './BoxScore';
import { readBox, startBox, total, type Box } from './box';

/** Type or fix a result, or move the game to another room. */
export function GameSheet({
  game,
  round,
  settling,
  onRoom,
  onPacket,
  onClose,
}: {
  game: RunGame;
  round: RoundView;
  /** This was opened to change the score because of a protest. */
  settling: boolean;
  onRoom: (room: number) => void;
  /** Change what this game reads. */
  onPacket: () => void;
  onClose: () => void;
}) {
  const { go } = useGo(true);
  const field = useFocus<HTMLInputElement>();
  const settled = game.state === 'final' || game.forfeit;
  const [points, setPoints] = useState(
    settled && !game.forfeit ? (game.points?.map(String) ?? ['', '']) : ['', ''],
  );
  const [outcome, setOutcome] = useState<Outcome>(
    !game.forfeit
      ? 'played'
      : game.winner === null
        ? 'both-forfeit'
        : game.winner === 0
          ? 'second-forfeits'
          : 'first-forfeits',
  );
  const [room, setRoom] = useState(game.room);
  const [settles, setSettles] = useState(settling);
  const [paper, setPaper] = useState<SheetView | null>(null);
  const [box, setBox] = useState<Box | null>(null);
  /** What is there now, so that saving it unchanged sends nothing. */
  const [before, setBefore] = useState<Box | null>(null);
  useEffect(() => {
    let over = false;
    hub.sheet(game.id).then(
      (view) => {
        if (over) return;
        setPaper(view);
        if (view.filled) {
          const start = startBox(view);
          setBox(start);
          setBefore(start);
        }
      },
      // The score can still be typed.
      () => {},
    );
    return () => {
      over = true;
    };
  }, [game.id]);
  const played = outcome === 'played';
  const typed = !played || box !== null || points.some((p) => p.trim() !== '');
  const moved = room !== game.room;
  const sums = paper && box && played ? ([total(paper, box, 0), total(paper, box, 1)] as const) : null;
  /** With the players typed in, the score only has to be typed if it is something else. */
  const shown = points.map((p, i) => (p.trim() === '' && sums ? String(sums[i]) : p));
  const numbers = shown.map(Number) as [number, number];
  const whole = !played || (shown.every((p) => p.trim() !== '') && numbers.every(Number.isInteger));
  // A move can be saved by itself, before there is a score.
  const valid = whole || (moved && !typed);
  const packet = packetOf(round, game);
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
        sheet: paper && box && played ? readBox(paper, box) : null,
        settles: game.protested && settles,
        force: false,
      }))
    )
      onClose();
  };
  return (
    <Sheet
      title={`Round ${round.round}, ${game.room_name}`}
      wide={box && played ? 'very' : undefined}
      onClose={onClose}
    >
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
                placeholder={sums ? String(sums[i]).replace('-', '−') : undefined}
                onChange={(e) => setPoints(points.map((p, k) => (k === i ? e.target.value : p)))}
              />
            </label>
          ))}
        </div>
        {game.protested && (
          <label className="check">
            <input type="checkbox" checked={settles} onChange={(e) => setSettles(e.target.checked)} />
            This settles the protest
          </label>
        )}
        {played && paper && box && (
          <BoxScore
            view={paper}
            box={box}
            points={numbers}
            edited={box !== before}
            fresh={!paper.filled}
            onChange={setBox}
          />
        )}
        {played && paper && !box && (
          <button type="button" className="link add-box" onClick={() => setBox(startBox(paper))}>
            <Icon name="edit" /> Add players and bonuses
          </button>
        )}
        <label className="narrow">
          Forfeit
          <select className="input" value={outcome} onChange={(e) => setOutcome(e.target.value as Outcome)}>
            <option value="played">No forfeit</option>
            <option value="first-forfeits">{game.names[0]} forfeited</option>
            <option value="second-forfeits">{game.names[1]} forfeited</option>
            <option value="both-forfeit">Both teams forfeited</option>
          </select>
        </label>
        {!settled && others.length + round.free_rooms.length > 0 && (
          <label className="narrow">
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
        <p className="muted">
          {packet ? `Packet: ${packet}.` : 'No packet named.'}{' '}
          <button type="button" className="link" onClick={onPacket}>
            {settled ? 'It read a different packet' : 'Change the packet'}
          </button>
        </p>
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
