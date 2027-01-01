/** What one game reads: another packet, and any it read by mistake. */
import { useState, type FormEvent } from 'react';
import type { ScheduleGame, ScheduleRound, SetupView } from '@qbsheet/hub-types';
import { Button } from '@qbsheet/ui';
import { useGo } from '../Answers';
import { useView } from '../hub';
import { packetOf } from '../setup/rounds';
import { Sheet } from '../ui/Sheet';

export function PacketSheet({ id, onClose }: { id: number; onClose: () => void }) {
  const { view } = useView('setup');
  const round = view?.schedule.find((s) => s.games.some((g) => g.id === id));
  const game = round?.games.find((g) => g.id === id);
  if (!view || !round || !game) return null;
  return <Reads view={view} round={round} game={game} onClose={onClose} />;
}

function Reads({
  view,
  round,
  game,
  onClose,
}: {
  view: SetupView;
  round: ScheduleRound;
  game: ScheduleGame;
  onClose: () => void;
}) {
  const { go } = useGo(true);
  /** What its own division reads in a round. */
  const named = (s: ScheduleRound) => packetOf(s, { division: game.division }) || `Packet ${s.round}`;
  const usual = named(round);
  const rounds = view.schedule
    .filter((s) => !game.division || s.parts.some((p) => p.division.id === game.division?.id))
    .map((s) => ({ name: named(s), about: `${named(s)}, for round ${s.round}` }));
  const spares = view.spare_packets.map((name) => ({ name, about: `${name}, a backup` }));
  const all = [...spares, ...rounds.filter((r) => r.name !== usual)];
  const [packet, setPacket] = useState(game.reading?.packet ?? '');
  const [also, setAlso] = useState(game.reading?.also ?? []);
  const known = packet === '' || all.some((p) => p.name === packet);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    const reading = { packet: packet || null, also, agreed: false };
    if (await go({ do: 'set-reading', game: game.id, reading, force: false })) onClose();
  };
  return (
    <Sheet title={`Packet for ${game.names[0]} and ${game.names[1]}`} onClose={onClose}>
      <form className="fields" onSubmit={(e) => void save(e)}>
        <label>
          This game reads
          <select className="input" value={packet} onChange={(e) => setPacket(e.target.value)}>
            <option value="">{usual}, like the rest of the round</option>
            {!known && <option>{packet}</option>}
            {all.map((p) => (
              <option key={p.name} value={p.name}>
                {p.about}
              </option>
            ))}
          </select>
          {view.spare_packets.length === 0 && (
            <small>You have no backup packets. Add them in Setup, under Schedule.</small>
          )}
        </label>
        <label>
          Started by mistake
          <select
            className="input"
            value={also[0] ?? ''}
            onChange={(e) => setAlso(e.target.value ? [e.target.value] : [])}
          >
            <option value="">No other packet</option>
            {also[0] && ![...rounds, ...spares].some((p) => p.name === also[0]) && <option>{also[0]}</option>}
            {[...rounds, ...spares].map((p) => (
              <option key={p.name} value={p.name}>
                {p.about}
              </option>
            ))}
          </select>
          <small>If a team is due to hear it later, you are asked for another packet then.</small>
        </label>
        <footer>
          <Button type="submit" variant="primary">
            Save
          </Button>
        </footer>
      </form>
    </Sheet>
  );
}
