/**
 * The screen a scoring device rests on between games: what to score next, and whether Director has
 * what was scored. Everything on it works without a connection.
 *
 * Every state here says what is happening and offers the way on. See `roomGames` for how a game that
 * was taken off, moved to another room or scored by someone else is kept from blocking the next one.
 */
import { useState } from 'react';
import type { RoomGame } from '@qbsheet/hub-types';
import type { LinkStatus } from '@qbsheet/link-client';
import type { IStoredGameRecord } from '../game/GameStore';
import { isActive } from '../game/GameStore';
import BrandLogo from '../BrandLogo';
import QrScannerDialog from '../app/QrScannerDialog';
import { parseScannedQbsheetCode, readScannedQbsheetCode } from '../app/ScannedQbsheetCode';
import LeaveRoomDialog from './LeaveRoomDialog';
import NextGame from './NextGame';
import { directorGameOf } from './directorGame';
import RoomStatus from './RoomStatus';
import { matchup, roomGames } from './roomGames';
import type { Room } from './useRoomLink';
import './director-room.css';

export interface DirectorRoomProps {
  room: Room;
  records: IStoredGameRecord[];
  notice: string;
  onStart: (game: RoomGame, players: [string[], string[]]) => Promise<void>;
  onOpen: (record: IStoredGameRecord) => Promise<void>;
  onCarryOn: (game: RoomGame) => Promise<boolean>;
  /** Go back into a finished game to fix it. */
  onFix: (record: IStoredGameRecord) => Promise<void>;
  onDownload: (record: IStoredGameRecord) => void;
  onOther: () => void;
  onLeave: () => void;
}

export default function DirectorRoom(props: DirectorRoomProps) {
  const { room, records, notice, onStart, onOpen, onCarryOn, onFix, onDownload, onOther, onLeave } = props;
  const { link, state } = room;
  const [picked, setPicked] = useState<number | null>(null);
  const [scanning, setScanning] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const { now, later, again, done, moved, mine } = roomGames(
    state.room?.games ?? [],
    records,
    link?.tournamentId ?? null,
    picked,
  );
  const unfinished = [...mine.values()].filter(isActive).length;
  const none = !now && !later.length && !again.length && !done.length;

  const finished = (g: RoomGame) => {
    const record = mine.get(g.id);
    const score = record?.finalScore;
    const points = score ? [score.left, score.right] : g.points;
    return (
      <li key={g.id}>
        <span>Round {g.round}</span>
        <span>
          {points ? `${g.teams[0].name} ${points[0]}, ${g.teams[1].name} ${points[1]}` : matchup(g)}
          <small>{delivery(g, record, link?.delivered(g.id) ?? false, state.status)}</small>
        </span>
        {record && (
          <span className="director-room-actions">
            <button
              type="button"
              className="shell-button shell-button-quiet"
              aria-label={`${isActive(record) ? 'Open' : 'Fix'} round ${g.round}`}
              onClick={() => void (isActive(record) ? onOpen(record) : onFix(record))}
            >
              {isActive(record) ? 'Open' : 'Fix'}
            </button>
            {record.finalQbj && (
              <button
                type="button"
                className="shell-button shell-button-quiet"
                aria-label={`Save a copy of round ${g.round}`}
                onClick={() => onDownload(record)}
              >
                Save a copy
              </button>
            )}
          </span>
        )}
      </li>
    );
  };

  return (
    <main className="shell director-room">
      <header className="director-room-head">
        <BrandLogo className="shell-brand-logo" />
        <div>
          <h1>{state.room?.room ?? 'Joining your room'}</h1>
          <p>{state.room?.tournament}</p>
        </div>
      </header>
      <RoomStatus room={room} onScan={() => setScanning(true)} />
      {notice && (
        <p className="shell-notice" role="status">
          {notice}
        </p>
      )}

      {again.length > 0 && (
        <section>
          <h2>Needs a new score</h2>
          <ul className="director-room-games">{again.map(finished)}</ul>
        </section>
      )}
      {now && (
        <NextGame
          key={now.id}
          game={now}
          record={mine.get(now.id)}
          onStart={onStart}
          onOpen={onOpen}
          onCarryOn={onCarryOn}
        />
      )}
      {!now && !none && <p className="director-room-end">No more games in this room.</p>}
      {none && state.room && (
        <p className="director-room-end">No games here yet. They will appear by themselves.</p>
      )}

      {moved.length > 0 && (
        <section>
          <h2>No longer in this room</h2>
          <ul className="director-room-games">
            {moved.map((record) => (
              <li key={record.id}>
                <span>{record.package.round.name}</span>
                <span>
                  {record.package.left.name} and {record.package.right.name}
                  <small>
                    {isActive(record)
                      ? 'The director moved this game or changed the schedule. What you scored is still saved here.'
                      : (link?.delivered(directorGameOf(record.package)?.game ?? 0) ?? false)
                        ? 'You scored this. Director has the result.'
                        : unsentWords(state.status)}
                  </small>
                </span>
                <span className="director-room-actions">
                  <button
                    type="button"
                    className="shell-button shell-button-quiet"
                    aria-label={`${isActive(record) ? 'Open' : 'Fix'} ${record.package.round.name}`}
                    onClick={() => void (isActive(record) ? onOpen(record) : onFix(record))}
                  >
                    {isActive(record) ? 'Open' : 'Fix'}
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {later.length > 0 && (
        <section>
          <h2>Later</h2>
          <ul className="director-room-games">
            {later.map((g) => (
              <li key={g.id}>
                <span>Round {g.round}</span>
                <span>
                  {matchup(g)}
                  {mine.has(g.id) && <small>Started on this device</small>}
                </span>
                <span className="director-room-actions">
                  <button
                    type="button"
                    className="shell-button shell-button-quiet"
                    aria-label={`Score round ${g.round} now`}
                    onClick={() => {
                      setPicked(g.id);
                      window.scrollTo?.({ top: 0 });
                    }}
                  >
                    Score this now
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {done.length > 0 && (
        <section>
          <h2>Finished</h2>
          <ul className="director-room-games">{done.map(finished)}</ul>
        </section>
      )}
      <footer>
        <button type="button" className="shell-button shell-button-quiet" onClick={onOther}>
          Score something else
        </button>
        <button type="button" className="shell-button shell-button-quiet" onClick={() => setLeaving(true)}>
          Leave this room
        </button>
      </footer>

      {leaving && (
        <LeaveRoomDialog
          roomName={state.room?.room}
          unsent={state.unsent > 0}
          unfinished={unfinished}
          onScan={() => {
            setLeaving(false);
            setScanning(true);
          }}
          onLeave={onLeave}
          onClose={() => setLeaving(false)}
        />
      )}
      {scanning && (
        <QrScannerDialog
          onClose={() => setScanning(false)}
          onDecoded={(text) =>
            parseScannedQbsheetCode(text).kind === 'room-card'
              ? readScannedQbsheetCode(text, setScanning, ignore, ignore)
              : 'That is not a room’s code. Look for the code on your room’s door, or ask the director.'
          }
        />
      )}
    </main>
  );
}

/** Other kinds of code were turned away above. */
const ignore = () => undefined;

function unsentWords(status: LinkStatus) {
  if (status === 'connected') return 'Sending to Director…';
  return status === 'refused' || status === 'waiting'
    ? 'Saved here. It will be sent when the director lets this device in.'
    : 'Saved here. It will be sent when Director is in reach.';
}

function delivery(
  g: RoomGame,
  record: IStoredGameRecord | undefined,
  delivered: boolean,
  status: LinkStatus,
) {
  if (record && isActive(record)) {
    return g.state === 'off'
      ? 'The director called this game off. What you scored is still saved here.'
      : 'The director already has a score for this game. What you scored is still saved here.';
  }
  if (g.state === 'off') return 'Not played';
  if (record?.unsubmittedChange) {
    return 'You changed this game but did not submit it. Press Fix, then submit it again.';
  }
  if (record && !delivered) return unsentWords(status);
  if (g.state === 'again') return 'The director needs a new score. Press Fix, then submit it again.';
  if (g.state === 'checking') return 'The director is checking this result';
  return 'Director has this result';
}
