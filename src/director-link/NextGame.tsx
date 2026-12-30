/** The game to score now, with its players and the one button that starts it. */
import { useState } from 'react';
import type { RoomGame, RoomTeam } from '@qbsheet/hub-types';
import type { IStoredGameRecord } from '../game/GameStore';
import { matchup } from './roomGames';

interface NextGameProps {
  game: RoomGame;
  record?: IStoredGameRecord;
  onStart: (game: RoomGame, players: [string[], string[]]) => Promise<void>;
  onOpen: (record: IStoredGameRecord) => Promise<void>;
  /** Score on from what another device recorded. False when Director could not be reached for it. */
  onCarryOn: (game: RoomGame) => Promise<boolean>;
  onSend: (record: IStoredGameRecord) => void;
}

export default function NextGame(props: NextGameProps) {
  const { game, record, onStart, onOpen, onCarryOn, onSend } = props;
  const [left, right] = game.teams;
  const [typed, setTyped] = useState<[string, string]>([left.players.join('\n'), right.players.join('\n')]);
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<'open' | 'copy' | null>(null);
  const [fresh, setFresh] = useState(false);
  // Until someone types, follow the names Director has, which another room may just have added.
  const text: [string, string] = touched ? typed : [left.players.join('\n'), right.players.join('\n')];
  const players = text.map((t) => [
    ...new Set(
      t
        .split('\n')
        .map((p) => p.trim())
        .filter(Boolean),
    ),
  ]) as [string[], string[]];
  const missing = game.teams.filter((_, i) => players[i].length === 0).map((team) => team.name);
  const go = (f: () => Promise<void>) => {
    setBusy(true);
    setFailed(null);
    f()
      .catch(() => setFailed('open'))
      .finally(() => setBusy(false));
  };

  // A device ran out of battery or was swapped in the middle of this game.
  if (!record && game.begun && !fresh) {
    return (
      <section className="director-room-next" aria-labelledby="next-title">
        <h2 id="next-title">Round {game.round}</h2>
        <p>
          <strong>{matchup(game)}</strong>
        </p>
        <p>Another device was scoring this game. This one can carry on with everything it sent.</p>
        <button
          type="button"
          className="shell-button is-primary"
          disabled={busy}
          onClick={() =>
            go(async () => {
              if (!(await onCarryOn(game))) setFailed('copy');
            })
          }
        >
          {busy ? 'Getting the game…' : 'Carry on with this game'}
        </button>
        <button
          type="button"
          className="shell-button shell-button-quiet"
          disabled={busy}
          onClick={() => setFresh(true)}
        >
          Start again from the first tossup
        </button>
        {failed && (
          <p className="shell-warning" role="alert">
            Director did not send the game. Wait until this page says it is connected, then try again.
          </p>
        )}
      </section>
    );
  }

  return (
    <section className="director-room-next" aria-labelledby="next-title">
      <h2 id="next-title">Round {game.round}</h2>
      {game.packet && (
        <p>
          Read <strong>{game.packet}</strong>.
        </p>
      )}
      <div className="director-room-teams">
        {game.teams.map((team, i) => (
          <Side
            key={team.id}
            team={team}
            locked={record !== undefined}
            text={text[i]}
            onText={(t) => {
              setTouched(true);
              setTyped(i === 0 ? [t, text[1]] : [text[0], t]);
            }}
          />
        ))}
      </div>
      {record ? (
        <>
          <button
            type="button"
            className="shell-button is-primary"
            disabled={busy}
            onClick={() => go(() => onOpen(record))}
          >
            Go back to the game
          </button>
          <button type="button" className="shell-button shell-button-quiet" onClick={() => onSend(record)}>
            Send file
          </button>
        </>
      ) : (
        <>
          {game.state === 'later' && <p>The director has not started this round yet.</p>}
          <button
            type="button"
            className={game.state === 'later' ? 'shell-button' : 'shell-button is-primary'}
            disabled={busy || missing.length > 0}
            onClick={() => go(() => onStart(game, players))}
          >
            {game.state === 'later' ? 'Start anyway' : `Start round ${game.round}`}
          </button>
          {missing.length > 0 && (
            <p className="shell-hint">Type at least one player for {missing.join(' and ')}.</p>
          )}
        </>
      )}
      {failed && (
        <p className="shell-warning" role="alert">
          The game did not open. Try again. If it still does not, reload this page.
        </p>
      )}
    </section>
  );
}

function Side(props: { team: RoomTeam; locked: boolean; text: string; onText: (text: string) => void }) {
  const { team, locked, text, onText } = props;
  return (
    <div>
      <strong>{team.name}</strong>
      {!locked && (
        <label>
          Players, one per line
          <textarea className="shell-input" rows={5} value={text} onChange={(e) => onText(e.target.value)} />
        </label>
      )}
    </div>
  );
}
