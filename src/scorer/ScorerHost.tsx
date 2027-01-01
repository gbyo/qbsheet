/**
 * Puts a game on the screen, and puts it back after a reload.
 *
 * Separate from `Scorer` because the state has to be established per game, not per page. The room
 * app is mounted long before anybody starts a round and stays mounted across several, so a saved
 * game read in its own hooks would be read once — at page load, before there was a game to read.
 * Render this with `key={gameKey}` and each game gets its own state, and its own chance to recover.
 *
 * # The order recovery is attempted in
 *
 *   1. This device's own ScoreEvent history, read synchronously before the first render.
 *   2. This device's durable game record, when the fast journal has gone away.
 *
 * The durable record is deliberately second: it preserves the event list and frozen setup, while
 * only the fast journal preserves per-action undo/redo metadata.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { IScorekeeperFormat } from '../scoring/ScorekeeperFormat';
import { IRoomProcedure } from '../scoring/RoomProcedure';
import { ITeamRoster } from '../game/Roster';
import { IDerivedGame, IGameSetup } from '../scoring/deriveGame';
import { ScoreEvent } from '../scoring/ScoreEvents';
import { LeftOrRight } from '../scoring/types';
import { IQbjMatchMeta } from '../scoring/toQbjMatch';
import { IGameDefinition } from '../game/GameDefinition';
import { IGamePackage } from '../game/GamePackage';
import { ISpreadsheetGameMetadata } from '../scoring/SpreadsheetGame';
import Scorer, { IScorerAlert, IScorerRecoveryStatus, IScorerSubmitResult } from './Scorer';
import { IGameCorrection } from '../scoring/gameCorrection';
import useGameEvents from './useGameEvents';
import { IGameSessionHistory, loadGame } from './GameSession';
import { scorerRecoveryIdentity } from './ScorerRecovery';
import { IQbsheetBackup } from './QBSheetBackup';

export interface IScorerHostProps {
  /** The game's id. Also what the saved game is filed under. */
  gameKey: string;
  format: IScorekeeperFormat;
  requiredStarterCount?: Partial<Record<LeftOrRight, number>>;
  validateStartingLineups?: (lineups: Partial<Record<LeftOrRight, string[]>>) => string | undefined;
  leftTeam: ITeamRoster;
  rightTeam: ITeamRoster;
  tournamentName: string;
  roundName: string;
  roomName?: string;
  /** The packet this round uses, when the tournament named one. Identity only. */
  packetName?: string;
  /** Halves, clock and timeouts. Absent means the room runs none of it. */
  procedure?: IRoomProcedure;
  /** Whoever is scoring on this device, recorded on the result as the scorekeeper. */
  operatorName?: string;
  /** Durable package used for the canonical tournament-spreadsheet copy. */
  gamePackage?: IGamePackage | IGameDefinition;
  /** Existing stable record identity for unscheduled/manual games. */
  stableGameId?: string;
  /** Credential-free record facts that are safe to carry with the spreadsheet snapshot. */
  spreadsheetMetadata?: ISpreadsheetGameMetadata;
  /** Whether the complete game record is currently backed by a healthy durable store. */
  recordDurablyStored?: boolean;
  /**
   * The durable record's frozen setup and event list.
   *
   * These are a recovery fallback only: a valid synchronous journal always wins, because it is the
   * only copy that can also restore action-level Undo and Redo. They let an imported game reopen
   * even when the browser refused that journal write.
   */
  durableSetup?: IGameSetup;
  durableEvents?: ScoreEvent[];
  /** The word in the header for where this game stands. See `Scorer`. */
  statusLabel?: string;
  onSubmit: (qbj: object) => Promise<IScorerSubmitResult>;
  onDownload: (qbj: object) => void;
  onSendFile?: () => void;
  onGetDirector?: () => void;
  /** Passed through for an exact, credential-free QBSheet recovery export. */
  onDownloadQbsheetBackup?: (backup: IQbsheetBackup) => void;
  /** Passed straight through to the scorer's menu. See `Scorer`. */
  onDownloadForm?: (game: IDerivedGame, form: 'partial' | 'legacy-match') => void;
  /** Passed straight through to Game details. See `Scorer` and `gameCorrection`. */
  onCorrectGame?: (correction: IGameCorrection) => void | Promise<void>;
  onLeave?: () => void;
  /** Asynchronously mirrors the exact QBSheet state into the recovery service. */
  onRecoverySnapshot?: (backup: IQbsheetBackup) => void;
  /** The tournament's player ids, so a name correction re-keys them rather than dropping them. */
  qbjPlayerIds?: Record<string, string>;
  /**
   * The complete event history, whenever it changes.
   *
   * The scorer's own synchronous journal (`GameSession`) is what makes a scored question safe in
   * the same turn as the click, and it is not replaceable by anything asynchronous. This is the
   * seam for a second, durable copy alongside it — a store that is not capped at a few megabytes
   * and that still has the game when the journal has been cleared. It is called after the journal
   * write, never instead of it, and nothing waits on what the host does with it.
   */
  onEventsChanged?: (events: ScoreEvent[], setup: IGameSetup, history: IGameSessionHistory) => void;
  qbjMeta?: IQbjMatchMeta;
  /** Passed through to replace the opening banner. See `Scorer`. */
  openingNotice?: string;
  /** Warnings from whoever is hosting the scoresheet. */
  alerts?: IScorerAlert[];
  /** Facts for the connection detail. Only claims the host can actually prove. */
  recovery?: Omit<IScorerRecoveryStatus, 'localSaveOk' | 'localSavedAt'>;
}

function toSetup(left: ITeamRoster, right: ITeamRoster): IGameSetup {
  const roster = (team: ITeamRoster) => ({
    name: team.name,
    players: team.players.map((player) => player.name).filter((name) => name !== ''),
  });
  return { left: roster(left), right: roster(right) };
}

export default function ScorerHost(props: IScorerHostProps) {
  const {
    gameKey,
    format,
    requiredStarterCount,
    validateStartingLineups,
    leftTeam,
    rightTeam,
    tournamentName,
    roundName,
    roomName,
    packetName,
    procedure,
    operatorName,
    gamePackage,
    stableGameId,
    spreadsheetMetadata,
    recordDurablyStored = true,
    durableSetup,
    durableEvents,
    statusLabel,
    onSubmit,
    onDownload,
    onSendFile,
    onGetDirector,
    onDownloadQbsheetBackup,
    onDownloadForm,
    onCorrectGame,
    onLeave,
    onRecoverySnapshot,
    qbjPlayerIds,
    onEventsChanged,
    qbjMeta,
    alerts,
    openingNotice,
    recovery,
  } = props;

  const initialGameKey = useRef(gameKey);
  useEffect(() => {
    if (import.meta.env?.DEV && initialGameKey.current !== gameKey) {
      console.warn(
        'ScorerHost gameKey changed without a remount. Render it with key={gameKey} to isolate each game.',
      );
    }
  }, [gameKey]);

  const [setup] = useState<IGameSetup>(() => toSetup(leftTeam, rightTeam));
  // Like the assignment setup above, capture the record at mount. A record update must remount this
  // component (as ScoringScreen does after a correction) rather than change the event context under
  // a live scorer.
  const [durableFallback] = useState(() => ({
    setup: durableSetup,
    events: durableEvents ?? [],
  }));
  /**
   * Whatever this device had for this game.
   *
   * The saved setup wins over the one just built from the assignment, because a game that had
   * substitutions recorded against a roster must keep being scored against that roster; rebuilding
   * it from the schedule would silently move players around underneath the events.
   */
  const [recovered] = useState(() => loadGame(gameKey));
  const activeSetup = recovered?.setup ?? durableFallback.setup ?? setup;
  const recoveryIdentity = useMemo(
    () => scorerRecoveryIdentity(gamePackage, activeSetup),
    [activeSetup, gamePackage],
  );
  const initialEvents = recovered?.events ?? durableFallback.events;
  const recoveringFromDurableRecord = recovered === null && durableFallback.events.length > 0;
  const events = useGameEvents(
    gameKey,
    format,
    activeSetup,
    initialEvents,
    procedure,
    recovered?.history,
    recoveringFromDurableRecord,
  );
  // Mirror the history into whatever durable store the host has, after the journal has already
  // taken it. Deliberately keyed on the event list identity rather than its length, so a correction
  // that replaces a question without changing the count is mirrored too.
  const eventList = events.events;
  const { recoveryHistory } = events;
  useEffect(() => {
    if (onEventsChanged) onEventsChanged(eventList, activeSetup, recoveryHistory());
  }, [onEventsChanged, eventList, activeSetup, recoveryHistory]);
  return (
    <Scorer
      gameKey={gameKey}
      format={format}
      requiredStarterCount={requiredStarterCount}
      validateStartingLineups={validateStartingLineups}
      setup={activeSetup}
      events={events}
      tournamentName={tournamentName}
      roundName={roundName}
      roomName={roomName}
      packetName={packetName}
      procedure={procedure}
      operatorName={operatorName}
      gamePackage={gamePackage}
      stableGameId={stableGameId}
      spreadsheetMetadata={spreadsheetMetadata}
      statusLabel={statusLabel}
      saved={events.saved}
      onSubmit={onSubmit}
      onDownload={onDownload}
      onSendFile={onSendFile}
      onGetDirector={onGetDirector}
      onDownloadQbsheetBackup={onDownloadQbsheetBackup}
      onDownloadForm={onDownloadForm}
      onCorrectGame={onCorrectGame}
      onLeave={onLeave}
      onRecoverySnapshot={onRecoverySnapshot}
      qbjMeta={qbjMeta}
      recoveryIdentity={recoveryIdentity}
      qbjPlayerIds={qbjPlayerIds}
      recovered={(recovered !== null && recovered.events.length > 0) || recoveringFromDurableRecord}
      openingNotice={openingNotice}
      alerts={alerts}
      recovery={{
        ...(recovery ?? {}),
        localSaveOk: events.saved,
        recordDurablyStored,
        localSavedAt: events.savedAt,
      }}
    />
  );
}
