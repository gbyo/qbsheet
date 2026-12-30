/** The game to score now, with its players and the one button that starts it. */
import { useState } from 'react';
import type { RoomGame, RoomTeam } from '@qbsheet/hub-types';
import type { IStoredGameRecord } from '../game/GameStore';
import ControlIcon from '../scorer/ControlIcon';
import { clockTime, roundName } from './directorGame';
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
  /** What was typed here for each team. Until then, follow the names Director has, which can still change. */
  const [typed, setTyped] = useState<[string | null, string | null]>([null, null]);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<'open' | 'copy' | null>(null);
  const [fresh, setFresh] = useState(false);
  const text = game.teams.map((team, i) => typed[i] ?? team.players.join('\n'));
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
      <section className="room-card director-room-next" aria-labelledby="next-title">
        <h2 id="next-title">{roundName(game)}</h2>
        <p>{matchup(game)}</p>
        <p>Another device was scoring this game. You can carry on from what it sent.</p>
        {failed && (
          <p className="room-problem" role="alert">
            The director’s computer did not send the game. Wait until this page says Connected, then try
            again.
          </p>
        )}
        <button
          type="button"
          className="shell-button room-button is-primary"
          disabled={busy}
          onClick={() =>
            go(async () => {
              if (!(await onCarryOn(game))) setFailed('copy');
            })
          }
        >
          <ControlIcon name="play" />
          {busy ? 'Getting the game…' : 'Carry on with this game'}
        </button>
        <p className="room-links">
          <button type="button" disabled={busy} onClick={() => setFresh(true)}>
            <ControlIcon name="reload" />
            Start again from the first tossup
          </button>
        </p>
      </section>
    );
  }

  const later = !record && game.state === 'later';
  return (
    <section className="room-card director-room-next" aria-labelledby="next-title">
      <h2 id="next-title">{roundName(game)}</h2>
      {(game.packet || game.planned !== undefined) && (
        <p>
          {[
            game.planned !== undefined && `Starts at ${clockTime(game.planned)}`,
            game.packet && `Packet: ${game.packet}`,
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
      )}
      {(game.moderator || game.scorekeeper) && (
        <p>
          {[
            game.moderator && `Moderator: ${game.moderator}`,
            game.scorekeeper && `Scorekeeper: ${game.scorekeeper}`,
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
      )}
      <div className="director-room-teams">
        {game.teams.map((team, i) => (
          <Side
            key={team.id}
            team={team}
            names={players[i]}
            typing={!record && (editing || typed[i] !== null || team.players.length === 0)}
            text={text[i]}
            onText={(t) => setTyped(i === 0 ? [t, typed[1]] : [typed[0], t])}
          />
        ))}
      </div>
      {!record && !editing && game.teams.some((t, i) => t.players.length > 0 && typed[i] === null) && (
        <p className="room-links">
          <button type="button" onClick={() => setEditing(true)}>
            <ControlIcon name="players" />
            Change players
          </button>
        </p>
      )}
      {(later || (!record && missing.length > 0)) && (
        <p className="director-room-wait room-title">
          <ControlIcon name={later ? 'clock' : 'details'} />
          <span>
            {[
              later && 'The director has not started this round yet.',
              !record && missing.length > 0 && `Type at least one player for ${missing.join(' and ')}.`,
            ]
              .filter(Boolean)
              .join(' ')}
          </span>
        </p>
      )}
      {failed && (
        <p className="room-problem" role="alert">
          The game did not open. Try again. If it still does not, reload this page.
        </p>
      )}
      {record ? (
        <>
          <button
            type="button"
            className="shell-button room-button is-primary"
            disabled={busy}
            onClick={() => go(() => onOpen(record))}
          >
            <ControlIcon name="play" />
            Go back to the game
          </button>
          <p className="room-links">
            <button type="button" onClick={() => onSend(record)}>
              <ControlIcon name="upload" />
              Send game
            </button>
          </p>
        </>
      ) : (
        <button
          type="button"
          className={`shell-button room-button${later ? '' : ' is-primary'}`}
          disabled={busy || missing.length > 0}
          onClick={() => go(() => onStart(game, players))}
        >
          <ControlIcon name="play" />
          {later ? 'Start anyway' : game.tiebreaker ? 'Start tiebreaker' : `Start round ${game.round}`}
        </button>
      )}
    </section>
  );
}

function Side(props: {
  team: RoomTeam;
  names: string[];
  typing: boolean;
  text: string;
  onText: (text: string) => void;
}) {
  const { team, names, typing, text, onText } = props;
  return (
    <div>
      <h3>{team.name}</h3>
      {typing ? (
        <label>
          Players, one per line
          <textarea className="shell-input" rows={5} value={text} onChange={(e) => onText(e.target.value)} />
        </label>
      ) : (
        <ul>
          {names.map((name) => (
            <li key={name}>{name}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
