import { useState, type FormEvent } from 'react';
import type { SetupTeam, SetupView } from '@qbsheet/hub-types';
import { Button } from '@qbsheet/ui';
import { useGo } from '../Answers';
import { useView } from '../hub';
import { Sheet } from '../ui/Sheet';

/** Nothing chosen. The first team and the first room can be number 0. */
const NONE = -1;

interface PickProps {
  label: string;
  value: number;
  options: { id: number; name: string }[];
  /** What choosing nothing means, if that is allowed. */
  none?: string;
  onChange: (id: number) => void;
}

function Pick({ label, value, options, none, onChange }: PickProps) {
  return (
    <label>
      {label}
      <select className="input" value={value} onChange={(e) => onChange(Number(e.target.value))}>
        {(none !== undefined || !options.some((o) => o.id === value)) && (
          <option value={NONE}>{none ?? ''}</option>
        )}
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </select>
    </label>
  );
}

const rounds = (from: number, to: number, last: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => ({
    id: from + i,
    name: from + i > last ? `Round ${from + i}, a new round` : `Round ${from + i}`,
  }));

/** The last round a division plays, or the whole tournament when it has none. */
const lastRound = (view: SetupView, division: number | null) =>
  view.schedule.filter((s) => s.games.some((g) => (g.division?.id ?? null) === division)).at(-1)?.round ?? 0;

/** Put one more game on the schedule. */
export function AddGame({
  round: start,
  teams: given,
  tiebreaker: tied = false,
  onClose,
}: {
  round?: number;
  teams?: [number, number];
  tiebreaker?: boolean;
  onClose: () => void;
}) {
  const { go } = useGo(true);
  const { view } = useView('setup');
  const [round, setRound] = useState(start ?? NONE);
  const [teams, setTeams] = useState<[number, number]>(given ?? [NONE, NONE]);
  const [room, setRoom] = useState(NONE);
  const [tiebreaker, setTiebreaker] = useState(tied);
  if (!view) return null;
  const here = view.teams.filter((t) => !t.dropped);
  const divisionOf = (id: number) => here.find((t) => t.id === id)?.division;
  const first = here.find((t) => t.id === teams[0]);
  const inDivision = (t: SetupTeam) => {
    const division = view.divisions.find((d) => d.id === t.division);
    return division ? `${t.name}, ${division.name}` : t.name;
  };
  const last = first ? lastRound(view, first.division) : view.schedule.length;
  const busy = view.schedule[round - 1]?.games.filter((g) => !g.fixed).map((g) => g.room) ?? [];
  const save = async (e: FormEvent) => {
    e.preventDefault();
    const command = {
      do: 'add-game',
      round,
      teams,
      room: room === NONE ? null : room,
      tiebreaker,
      force: false,
    } as const;
    if (await go(command)) onClose();
  };
  return (
    <Sheet title={tied ? 'Add a tiebreaker game' : 'Add a game'} onClose={onClose}>
      <form className="fields" onSubmit={(e) => void save(e)}>
        {[0, 1].map((i) => (
          <Pick
            key={i}
            label={i ? 'Second team' : 'First team'}
            value={teams[i]}
            options={here
              .filter((t) => t.id !== teams[1 - i] && (!i || !first || t.division === first.division))
              .map((t) => ({ id: t.id, name: inDivision(t) }))}
            onChange={(id) =>
              setTeams(
                i
                  ? [teams[0], id]
                  : // Teams only play their own division.
                    [id, divisionOf(id) === divisionOf(teams[1]) ? teams[1] : NONE],
              )
            }
          />
        ))}
        {!tied && (
          <Pick
            label="Round"
            value={round}
            options={rounds(1, tiebreaker ? last : last + 1, last)}
            onChange={setRound}
          />
        )}
        <Pick
          label="Room"
          value={room}
          none="Any free room"
          options={view.rooms.filter((r) => !r.closed && !busy.includes(r.id))}
          onChange={setRoom}
        />
        {!tied && (
          <label className="check">
            <input type="checkbox" checked={tiebreaker} onChange={(e) => setTiebreaker(e.target.checked)} />
            Tiebreaker: only decides which of the two finishes higher
          </label>
        )}
        <footer>
          <Button type="submit" variant="primary" isDisabled={round === NONE || teams.includes(NONE)}>
            Add game
          </Button>
        </footer>
      </form>
    </Sheet>
  );
}

/** Give one game other teams, another round or another room, or take it off the schedule. */
export function ChangeGame({ id, view, onClose }: { id: number; view: SetupView; onClose: () => void }) {
  const { go } = useGo(true);
  const at = view.schedule.find((s) => s.games.some((g) => g.id === id));
  const game = at?.games.find((g) => g.id === id);
  const [round, setRound] = useState(at?.round ?? 0);
  const [teams, setTeams] = useState(game?.teams ?? null);
  const [room, setRoom] = useState(game?.room ?? NONE);
  if (!at || !game) return null;
  const now = game.teams;
  const stage = view.schedule.filter((s) => s.games.some((g) => g.stage === game.stage)).map((s) => s.round);
  const last = lastRound(view, game.division?.id ?? null);
  const end = stage.includes(last) && !game.tiebreaker ? last + 1 : Math.max(...stage);
  const here = view.teams.filter((t) => !t.dropped && t.division === (game.division?.id ?? null));
  const save = async (e: FormEvent) => {
    e.preventDefault();
    const command = {
      do: 'change-game',
      game: id,
      teams: teams && now && teams.some((t, i) => t !== now[i]) ? teams : null,
      round,
      room: room === NONE || room === (game.room ?? NONE) ? null : room,
      force: false,
    } as const;
    if (await go(command)) onClose();
  };
  return (
    <Sheet title={`${game.names[0]} and ${game.names[1]}`} onClose={onClose}>
      <form className="fields" onSubmit={(e) => void save(e)}>
        {teams && now && !game.tiebreaker && (
          <>
            {[0, 1].map((i) => (
              <Pick
                key={i}
                label={i ? 'Second team' : 'First team'}
                value={teams[i]}
                options={here.filter((t) => t.id !== teams[1 - i])}
                onChange={(team) => setTeams(i ? [teams[0], team] : [team, teams[1]])}
              />
            ))}
            {teams.some((t, i) => t !== now[i]) && (
              <p className="muted">The two teams trade games in round {at.round}.</p>
            )}
          </>
        )}
        <Pick
          label="Round"
          value={round}
          options={rounds(Math.min(...stage), end, last)}
          onChange={setRound}
        />
        <Pick
          label="Room"
          value={room}
          options={view.rooms.filter((r) => !r.closed || r.id === game.room)}
          onChange={setRoom}
        />
        <footer>
          <Button
            variant="quiet"
            onPress={() =>
              void go({ do: 'remove-game', game: id, force: false }).then((ok) => ok && onClose())
            }
          >
            Remove this game
          </Button>
          <Button type="submit" variant="primary">
            Save
          </Button>
        </footer>
      </form>
    </Sheet>
  );
}
