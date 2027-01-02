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
import type { IFileSent, IStoredGameRecord } from '../game/GameStore';
import { isActive } from '../game/GameStore';
import BrandLogo from '../BrandLogo';
import QrScannerDialog from '../app/QrScannerDialog';
import { parseScannedQbsheetCode, readScannedQbsheetCode } from '../app/ScannedQbsheetCode';
import ControlIcon from '../scorer/ControlIcon';
import AfterGame from './AfterGame';
import GetDirectorDialog, { callWords, canCall } from './GetDirectorDialog';
import LeaveRoomDialog from './LeaveRoomDialog';
import NextGame from './NextGame';
import { clockTime, directorGameOf, shortRoundName } from './directorGame';
import LinkNotice from './LinkNotice';
import RoomMessages from './RoomMessages';
import RoomGameList, { type GameRow } from './RoomGameList';
import RoomStatus from './RoomStatus';
import { roomGames } from './roomGames';
import ScanResultDialog from './ScanResultDialog';
import type { Room } from './useRoomLink';
import { everyGame, sentSince, stillToDo, WAY_NAMES, type SendBy, type WayBack } from './ways';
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
  /** Send a game to the director by hand. */
  onSend: (record: IStoredGameRecord, way?: SendBy) => void;
  /** It went into the director's form. */
  onSent: (record: IStoredGameRecord, how: IFileSent['how'], way: WayBack) => void;
  onOther: () => void;
  /** Type a room's code, on a device that cannot scan. */
  onTypeCode: () => void;
  onLeave: () => void;
}

export default function DirectorRoom(props: DirectorRoomProps) {
  const {
    room,
    records,
    notice,
    onStart,
    onOpen,
    onCarryOn,
    onFix,
    onSend,
    onSent,
    onOther,
    onTypeCode,
    onLeave,
  } = props;
  const { link, state } = room;
  const [picked, setPicked] = useState<number | null>(null);
  const [scanning, setScanning] = useState(false);
  const [leaving, setLeaving] = useState(false);
  /** Reading another room's result from its screen, for a room that has no connection. */
  const [helping, setHelping] = useState(false);
  const [asking, setAsking] = useState(false);
  /** The finished game the scorekeeper has moved on from. */
  const [passed, setPassed] = useState(remembered);
  const { now, later, again, done, moved, mine } = roomGames(
    state.room?.games ?? [],
    records,
    link?.tournamentId ?? null,
    picked,
  );
  const unfinished = [...mine.values()].filter(isActive).length;
  const none = !now && !later.length && !again.length && !done.length;

  const send = state.room?.send;
  const alone = state.status === 'link';
  const unsent = alone
    ? [...mine.values(), ...moved].some((r) => !isActive(r) && !sentSince(r))
    : state.unsent > 0;

  const has = (record: IStoredGameRecord) =>
    link?.delivered(directorGameOf(record.package)?.game ?? 0) ?? false;
  const missing = (record: IStoredGameRecord) => !has(record) && state.status !== 'connected';
  const last = [...mine.values(), ...moved]
    .filter((r) => !isActive(r) && !r.unsubmittedChange)
    .sort((a, b) => (a.completedAt ?? '').localeCompare(b.completedAt ?? ''))
    .at(-1);
  // The director turned this one down, so its row above says what to do instead.
  const refused = last && has(last) && again.some((g) => mine.get(g.id)?.id === last.id);
  const after = last && !refused && passed !== seenKey(last) && !(now && mine.has(now.id)) ? last : null;

  /** What went into the form after every game is said beside the form, not as news about Director. */
  const sentByHand = (record: IStoredGameRecord) => {
    const sent = sentSince(record);
    if (!sent) return false;
    const { how, to = [] } = sent;
    return how === 'scanned' || !to.length || to.some((way) => !everyGame(send, alone).includes(way));
  };

  const actions = (record: IStoredGameRecord): GameRow['actions'] => {
    const file = {
      label: isActive(record) ? 'Send game' : 'Send result',
      icon: 'upload' as const,
      onPress: () => onSend(record),
    };
    if (isActive(record)) {
      return [
        { label: 'Open the game', icon: 'play', primary: true, onPress: () => void onOpen(record) },
        file,
      ];
    }
    const fix = { label: 'Fix a mistake', icon: 'pencil' as const, onPress: () => void onFix(record) };
    if (record.unsubmittedChange) return [{ ...fix, label: 'Finish fixing it', primary: true }, file];
    return has(record) ? [fix, file] : [{ ...file, primary: true }, fix];
  };
  const movedRows = moved.map((record): GameRow => {
    const { left, right, round } = record.package;
    const score = isActive(record) ? undefined : record.finalScore;
    return {
      key: record.id,
      round: round.name,
      teams: [left.name, right.name],
      points: score && [score.left, score.right],
      note: isActive(record)
        ? 'The director moved this game or changed the schedule. What you scored is still saved here.'
        : has(record)
          ? HAS
          : unsentWords(state.status, record),
      settled: !isActive(record) && has(record),
      actions: actions(record),
    };
  });
  const laterRows = later.map((g): GameRow => ({
    key: String(g.id),
    round: shortRoundName(g),
    teams: [g.teams[0].name, g.teams[1].name],
    note: mine.has(g.id)
      ? 'Started on this device'
      : g.planned !== undefined
        ? `Starts at ${clockTime(g.planned)}`
        : undefined,
    actions: [
      {
        label: 'Score this round now',
        icon: 'play',
        primary: true,
        onPress: () => {
          setPicked(g.id);
          window.scrollTo?.({ top: 0 });
        },
      },
    ],
  }));
  const finishedRow = (g: RoomGame): GameRow => {
    const record = mine.get(g.id);
    const score = record?.finalScore;
    const words = delivery(g, record, link?.delivered(g.id) ?? false, state.status);
    const todo = record && !isActive(record) ? stillToDo(send, record, alone) : [];
    return {
      key: String(g.id),
      round: shortRoundName(g),
      teams: [g.teams[0].name, g.teams[1].name],
      points: score ? [score.left, score.right] : (g.points ?? undefined),
      note: todo.length
        ? `${words.replace(/\.$/, '')}. Still to do: ${todo.map((w) => WAY_NAMES[w]).join(' and ')}`
        : words,
      settled: words === HAS && !todo.length,
      actions: record ? actions(record) : [],
    };
  };
  const doneRows = done.map(finishedRow);
  const againRows = again.map((g): GameRow => {
    const record = mine.get(g.id);
    const fix = record && !record.unsubmittedChange && has(record);
    const row = finishedRow(g);
    return fix ? { ...row, actions: row.actions.map((a, i) => ({ ...a, primary: i === 0 })) } : row;
  });

  return (
    <main className="shell director-room">
      <header className="director-room-head">
        <BrandLogo className="shell-brand-logo" />
        <div>
          <h1>
            {state.room?.room ?? (link && state.status === 'none' ? 'No room yet' : 'Joining your room')}
          </h1>
          <p>{state.room?.tournament}</p>
        </div>
        <RoomStatus room={room} onScan={() => setScanning(true)} onTypeCode={onTypeCode} />
      </header>
      {notice && (
        <p className="room-notice" role="status">
          {notice}
        </p>
      )}

      <RoomMessages room={state.room} onRead={(at) => void link?.read(at)} />

      {state.call && (
        <div className="room-card room-call">
          <ControlIcon name="message" />
          <p role="status">
            <strong>{callWords(state.call, state.room, state.status === 'connected')}</strong>
            {state.call.reason}
          </p>
          <button type="button" className="shell-button" onClick={() => setAsking(true)}>
            Change
          </button>
        </div>
      )}

      {room.news && <LinkNotice news={room.news} state={state} onSettle={room.settle} />}

      <RoomGameList title="Needs a new score" icon="issue" rows={againRows} />
      {after && link ? (
        <AfterGame
          key={after.id}
          link={link}
          record={after}
          send={send}
          delivered={has(after)}
          missing={missing(after)}
          alone={alone}
          status={
            has(after)
              ? HAS
              : sentByHand(after)
                ? unsentWords(state.status, after)
                : waitingWords(state.status)
          }
          onSent={(how, way) => onSent(after, how, way)}
          next={now?.round}
          onSend={(way) => onSend(after, way)}
          onFix={() => void onFix(after)}
          onNext={() => {
            setPassed(seenKey(after));
            remember(seenKey(after));
            window.scrollTo?.({ top: 0 });
          }}
        />
      ) : (
        <>
          {now && (
            <NextGame
              key={now.id}
              game={now}
              record={mine.get(now.id)}
              onStart={onStart}
              onOpen={onOpen}
              onCarryOn={onCarryOn}
              onSend={onSend}
            />
          )}
          {!now && !none && <p className="room-card director-room-end">No more games in this room.</p>}
          {none && state.room && (
            <p className="room-card director-room-end">No games here yet. Keep this page open.</p>
          )}
          <RoomGameList title="No longer in this room" icon="swap" rows={movedRows} />
          <RoomGameList title="Later rounds" icon="clock" rows={laterRows} folded />
          <RoomGameList
            title="Finished rounds"
            icon="review"
            rows={doneRows}
            folded={now !== undefined && doneRows.every((r) => r.settled || !r.actions.length)}
          />
        </>
      )}
      {/* Right after a game there is one way on. These come back on the next screen. */}
      {!after && (
        <footer>
          {canCall(state) && !state.call && (
            <button type="button" className="shell-button shell-button-quiet" onClick={() => setAsking(true)}>
              <ControlIcon name="message" />
              Get the director
            </button>
          )}
          {state.staff && (
            <button
              type="button"
              className="shell-button shell-button-quiet"
              onClick={() => void link?.toStaff()}
            >
              <ControlIcon name="undo" />
              Back to the staff page
            </button>
          )}
          <button type="button" className="shell-button shell-button-quiet" onClick={onOther}>
            <ControlIcon name="play" />
            Score a different game
          </button>
          {state.status === 'connected' && (
            <button
              type="button"
              className="shell-button shell-button-quiet"
              onClick={() => setHelping(true)}
            >
              <ControlIcon name="qr" />
              Scan a result
            </button>
          )}
          {(state.room || state.status !== 'none') && (
            <button
              type="button"
              className="shell-button shell-button-quiet"
              onClick={() => setLeaving(true)}
            >
              <ControlIcon name="leave" />
              Leave this room
            </button>
          )}
        </footer>
      )}

      {leaving && (
        <LeaveRoomDialog
          roomName={state.room?.room}
          unsent={unsent}
          alone={alone}
          unfinished={unfinished}
          onScan={() => {
            setLeaving(false);
            setScanning(true);
          }}
          onTypeCode={onTypeCode}
          onLeave={onLeave}
          onClose={() => setLeaving(false)}
        />
      )}
      {asking && link && (
        <GetDirectorDialog
          state={state}
          onCall={(reason, about) => void link.call(reason, { ...about, game: now?.id ?? null })}
          onCallOff={() => void link.callOff()}
          onClose={() => setAsking(false)}
        />
      )}
      {helping && link && <ScanResultDialog link={link} onClose={() => setHelping(false)} />}
      {scanning && (
        <QrScannerDialog
          onClose={() => setScanning(false)}
          onType={onTypeCode}
          onDecoded={(text) =>
            parseScannedQbsheetCode(text).kind === 'room-card'
              ? readScannedQbsheetCode(text, setScanning, ignore)
              : NOT_A_CARD
          }
        />
      )}
    </main>
  );
}

const NOT_A_CARD = 'That is not a room’s code. Look for the code on your room’s door, or ask the director.';
/** Other kinds of code were turned away above. */
const ignore = () => undefined;

const HAS = 'The director has this result';

/** A game that was fixed gets its screen again. */
const seenKey = (record: IStoredGameRecord) => `${record.id} ${record.completedAt ?? ''}`;
const SEEN = 'qbsheet.room.seen';
function remembered() {
  try {
    return localStorage.getItem(SEEN) ?? '';
  } catch {
    return '';
  }
}
function remember(key: string) {
  try {
    localStorage.setItem(SEEN, key);
  } catch {
    // Only matters after a reload.
  }
}

const SENT_WORDS: Record<IFileSent['how'], string> = {
  shared: 'You shared its file',
  downloaded: 'You downloaded its file',
  copied: 'You copied it',
  filled: 'You opened the form with it',
  scanned: 'Someone scanned it',
};

function waitingWords(status: LinkStatus) {
  if (status === 'connected') return 'Sending to the director…';
  if (status === 'link') return 'Saved on this device. The director does not have it yet.';
  return status === 'refused' || status === 'waiting'
    ? 'Saved on this device. Sends when the director lets you in.'
    : 'Saved on this device. Sends when you reconnect.';
}

function unsentWords(status: LinkStatus, record: IStoredGameRecord) {
  if (status === 'connected') return waitingWords(status);
  const sent = sentSince(record);
  if (sent) {
    return `${SENT_WORDS[sent.how]}. The director has not confirmed it yet.`;
  }
  return waitingWords(status);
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
    return 'You changed this game but did not submit it. Press Finish fixing it, then submit it.';
  }
  if (record && !delivered) return unsentWords(status, record);
  if (g.state === 'again') return 'The director needs a new score. Fix this game, then submit it again.';
  if (g.state === 'checking') return 'The director is checking this result';
  return HAS;
}
