/**
 * The whole application: a welcome screen, a scoresheet, and a completion screen.
 *
 * # There is no router, deliberately
 *
 * This is a static site with no server behind it. On GitHub Pages a reload of `/repo/game/42` is a
 * 404, because there is nothing there to rewrite it onto `index.html`, and a room that reloads
 * mid-round must never meet a 404. So there are no URLs to reload into: the application has one
 * address, and which screen it shows is decided from what is in local storage. A reload always
 * lands somewhere valid and then finds the game.
 *
 * That also makes the back button harmless, which matters more here than it looks: the single most
 * likely accidental gesture on a Chromebook mid-game is a two-finger swipe.
 *
 * # State transitions never come from the network
 *
 * After startup has restored durable local state, every transition in this file is caused by somebody
 * pressing something. A Director room produces games, but it cannot create a record until its Start
 * action is pressed.
 *
 * # This file is the only thing that says an update may be applied
 *
 * It is also the only thing that knows, because "is a game on screen" is precisely the state it holds.
 * The declaration is made from the screen union below rather than from anything a component reports
 * about itself, so a new screen is safe by default: it does not permit updates until somebody adds it
 * to the list that does. See `AppUpdate`.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  GameRecordConflictError,
  GameStore,
  type IFileSent,
  IStoredGameRecord,
  isActive,
  needsHandoff,
} from '../game/GameStore';
import { IUnreadableRecord } from '../game/GameRecordUpgrade';
import { IGamePackage, gamePackageIdentity } from '../game/GamePackage';
import { IGameDefinition, isManualGame } from '../game/GameDefinition';
import { IManualGameInput, newManualRecordIdentity } from '../game/ManualGame';
import { openRecordStore } from '../persistence/GameDatabase';
import { claimGame, IGameClaim, newTabId } from '../persistence/TabClaim';
import { IGameSetup } from '../scoring/deriveGame';
import { loadGame, saveGame } from '../scorer/GameSession';
import { IQbsheetBackup } from '../scorer/QBSheetBackup';
import { restoreRoomClocks } from '../scorer/RoomClock';
import { parseDisplaySideMapping, saveDisplaySideMapping } from '../scorer/DisplaySideMapping';
import { saveSeating } from '../scorer/PlayerSeating';
import PracticeScreen, { practiceGameKey } from '../practice/PracticeScreen';
import useLeaveWarning from './useLeaveWarning';
import WelcomeScreen from './WelcomeScreen';
import ManualGameSetup from './ManualGameSetup';
import ScoringScreen from './ScoringScreen';
import type { RoomGame } from '@qbsheet/hub-types';
import DirectorRoom from '../director-link/DirectorRoom';
import JoinRoom from '../director-link/JoinRoom';
import StaffPage from '../director-link/staff/StaffPage';
import SendFileDialog from '../director-link/SendFileDialog';
import { nowSent, type SendBy, type WayBack } from '../director-link/ways';
import { downloadStoredGameQbj } from './FinishedGameDownload';
import GetDirectorDialog, { callAlert, canCall } from '../director-link/GetDirectorDialog';
import { messageAlerts } from '../director-link/RoomMessages';
import { directorDefinition, directorGameOf, rulesOf } from '../director-link/directorGame';
import type { ScoreEvent } from '../scoring/ScoreEvents';
import { carriedGame } from '../director-link/carryOn';
import { changes } from '../director-link/eventLog';
import { GameWriter } from '../director-link/GameWriter';
import { newsAbout } from '../director-link/roomGames';
import { useDirectorDelivery } from '../director-link/useDirectorDelivery';
import { hasRoom, useRoomLink, wantsToType } from '../director-link/useRoomLink';
import RecoveryMode from './RecoveryMode';
import GameOriginNotice from './GameOriginNotice';
import SlowStart from './SlowStart';
import CompletionScreen from './CompletionScreen';
import DuplicateTabNotice from './DuplicateTabNotice';
import DeviceReadiness from './DeviceReadiness';
import type { IRecoveryUi } from './DeviceReadiness';
import { useReplaceable } from '../pwa/useAppUpdate';
import { clearOperatorIdentity, readOperatorName, writeOperatorName } from './OperatorIdentity';
import { clearKeyboardPreference } from '../scorer/keyboardPreference';
import { clearScoringView } from '../scorer/scoringViewPreference';
import { clearDisplayPreferences } from './displayPreference';
import { RecoveryController } from '../recovery/RecoveryController';
import type { IRecoveryControllerStatus, IRecoverySnapshotRequest } from '../recovery/RecoveryController';

/**
 * Whether the application may be replaced by a newer build while this screen is up.
 *
 * An allow-list, so the answer for a screen nobody has thought about is no.
 *
 * `scoring` is the screen this exists to protect. `practice` is refused too, because a half-finished
 * practice game is somebody learning the software and restarting it under them teaches the wrong
 * lesson. `duplicate` holds no game itself, but the tab that does is elsewhere on this device and a
 * worker swap is origin-wide, so it also says no. `completed` is refused for a different reason: the
 * result is safe, but that screen is where the QBJ backup and the handoff confirmation are asked for,
 * and a reload sends the scorekeeper looking through Recent Games for a job they were halfway through.
 * `create` is refused because it holds unsaved work and nothing else: two typed rosters that exist
 * nowhere but in that form, which a worker swap would discard mid-sentence.
 *
 * What is left is the front door, the Director room between rounds, and the readiness screen — which is
 * exactly where somebody checking versions is standing anyway.
 */
export function updatesAllowedOn(screen: Screen): boolean {
  return screen.kind === 'home' || screen.kind === 'director-room' || screen.kind === 'readiness';
}

export type Screen =
  | { kind: 'loading' }
  | { kind: 'home' }
  /** This device's room in a tournament Director is running. See src/director-link. */
  | { kind: 'director-room' }
  /** Typing the code for one of those rooms, at qbsheet.com/join. */
  | { kind: 'join-room' }
  | { kind: 'readiness' }
  | { kind: 'recovery' }
  | { kind: 'practice' }
  /**
   * Describing a game by hand, for a practice or anything else nobody scheduled.
   *
   * Holds no record. Nothing is created until the form validates and Start game is pressed, at which
   * point what it produces is an ordinary definition and this screen is done. See `ManualGameSetup`.
   */
  | { kind: 'create'; initialInput?: IManualGameInput }
  | { kind: 'scoring'; recordId: string }
  | { kind: 'completed'; recordId: string }
  /** Another live tab on this device is already scoring the game that was asked for. */
  | { kind: 'duplicate'; recordId: string };

/** The starting lineup a package named, turned into the engine's setup. */
export function setupFromPackage(packageValue: IGamePackage): IGameSetup {
  const side = (team: IGamePackage['left']) => ({
    name: team.name,
    players: team.players.map((player) => player.name),
    ...(team.startingLineup ? { startingLineup: [...team.startingLineup] } : {}),
  });
  return { left: side(packageValue.left), right: side(packageValue.right) };
}

function recoveryUiExternalStatus(
  status: IRecoveryControllerStatus['externalBackup'] | undefined,
): IRecoveryUi['externalBackup'] {
  if (!status) return undefined;
  return {
    state: status.state === 'backup-failed' ? 'failed' : status.state,
    ...(status.directoryName ? { folderName: status.directoryName } : {}),
    ...(status.lastSuccessfulWriteAt ? { lastSavedAt: status.lastSuccessfulWriteAt } : {}),
    ...(status.lastFailure ? { message: status.lastFailure } : {}),
  };
}

function recoveryCheckpointFor(
  record: IStoredGameRecord,
  backup: IQbsheetBackup,
  revision: number,
  capturedAt = new Date(),
): IRecoverySnapshotRequest['checkpoint'] {
  const latestQuestion = backup.events.reduce((highest, event) => Math.max(highest, event.questionNumber), 0);
  const lastEvent = backup.events[backup.events.length - 1];
  let kind: 'rolling' | 'anchor' = 'rolling';
  let anchorKey: string | undefined;
  let reason: string | undefined;

  if (backup.events.length === 0) {
    kind = 'anchor';
    anchorKey = 'game-start';
    reason = 'Game start';
  } else if (lastEvent?.type === 'half-break') {
    kind = 'anchor';
    const halfNumber = backup.events.filter((event) => event.type === 'half-break').length;
    anchorKey = `halftime:${halfNumber}`;
    reason = 'Halftime score check';
  } else if (lastEvent?.type === 'end-regulation') {
    kind = 'anchor';
    anchorKey = 'regulation-end';
    reason = 'End of regulation';
  } else if (lastEvent?.type === 'begin-overtime') {
    kind = 'anchor';
    anchorKey = 'overtime-start';
    reason = 'Overtime start';
  } else if (lastEvent?.type === 'begin-sudden-death') {
    kind = 'anchor';
    anchorKey = 'sudden-death-start';
    reason = 'Sudden-death start';
  }

  return {
    id: `${record.gameKey}:${revision}:${capturedAt.getTime()}`,
    capturedAt: capturedAt.toISOString(),
    kind,
    ...(anchorKey ? { anchorKey } : {}),
    ...(reason ? { reason } : {}),
    progressLabel: latestQuestion > 0 ? `Tossup ${latestQuestion}` : 'Game start',
    ...(latestQuestion > 0 ? { questionNumber: latestQuestion } : {}),
    completed: record.completedAt !== undefined,
  };
}

export default function App() {
  const [store, setStore] = useState<GameStore | null>(null);
  const [records, setRecords] = useState<IStoredGameRecord[]>([]);
  const [unreadable, setUnreadable] = useState<IUnreadableRecord[]>([]);
  const [operatorName, setOperatorName] = useState(() => readOperatorName());
  const [screen, setScreen] = useState<Screen>({ kind: 'loading' });
  const [startFailed, setStartFailed] = useState(false);
  const directorRoom = useRoomLink();
  const [notice, setNotice] = useState('');
  /** Shown beside a restored backup rather than disappearing with the file picker it came through. */
  const [backupRestoreNotice, setBackupRestoreNotice] = useState('');
  const [recoveryNotice, setRecoveryNotice] = useState('');
  const [recoveryController, setRecoveryController] = useState<RecoveryController | null>(null);
  const [recoveryStatus, setRecoveryStatus] = useState<IRecoveryControllerStatus | null>(null);
  const tabId = useRef(newTabId());
  const claim = useRef<IGameClaim | null>(null);

  useEffect(() => {
    let cancelled = false;
    void RecoveryController.open()
      .then(async (controller) => {
        if (cancelled) return;
        setRecoveryController(controller);
        try {
          const status = await controller.status();
          if (!cancelled) setRecoveryStatus(status);
        } catch {
          if (!cancelled) setRecoveryStatus(null);
        }
      })
      .catch(() => {
        if (!cancelled) setRecoveryStatus(null);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const refreshRecoveryStatus = useCallback(async () => {
    const controller = recoveryController;
    if (!controller) return;
    try {
      setRecoveryStatus(await controller.status());
    } catch {
      // Recovery status is advisory. The synchronous journal and ordinary game store remain intact.
    }
  }, [recoveryController]);

  const recoveryRevision = useRef(new Map<string, number>());
  const queueRecoverySnapshot = useCallback(
    (record: IStoredGameRecord, backup: IQbsheetBackup) => {
      const controller = recoveryController;
      if (!controller) return;
      const revision = (recoveryRevision.current.get(record.gameKey) ?? 0) + 1;
      recoveryRevision.current.set(record.gameKey, revision);
      const checkpoint = recoveryCheckpointFor(record, backup, revision);
      const scheduled = controller.scheduleSnapshot({
        gameKey: record.gameKey,
        gamePackage: record.package,
        backup,
        checkpoint,
        revision,
      });
      // Neither IndexedDB nor the optional folder is on the scoring critical path. Explicitly
      // consume both promises so a browser-level failure cannot become an unhandled rejection.
      void scheduled.checkpoint.catch(() => undefined);
      void scheduled.externalBackup
        .then(async (result) => {
          if (!result.ok) {
            if (result.status !== 'unsupported' && result.status !== 'not-configured') {
              setRecoveryNotice(
                'External backup stopped. Your game is still saved on this device. Repair it in Settings.',
              );
              await refreshRecoveryStatus();
            }
            return;
          }
          if (!result.completion) return;
          const outcome = await result.completion;
          setRecoveryStatus((currentStatus) => {
            if (!currentStatus) return currentStatus;
            return {
              ...currentStatus,
              externalBackup: {
                ...currentStatus.externalBackup,
                ...(outcome.state === 'saved'
                  ? {
                      state: 'ready' as const,
                      lastFailure: undefined,
                      lastFailureAt: undefined,
                      lastSuccessfulWriteAt: outcome.completedAt,
                    }
                  : {
                      state: 'backup-failed' as const,
                      lastFailure: 'The external backup could not be written.',
                      lastFailureAt: outcome.completedAt,
                    }),
              },
            };
          });
          setRecoveryNotice(
            outcome.state === 'failed'
              ? 'External backup stopped. Your game is still saved on this device. Repair it in Settings.'
              : '',
          );
        })
        .catch(() => {
          setRecoveryNotice(
            'External backup stopped. Your game is still saved on this device. Repair it in Settings.',
          );
        });
    },
    [recoveryController, refreshRecoveryStatus],
  );

  const recoveryUi = useMemo<IRecoveryUi>(() => {
    const externalBackup = recoveryUiExternalStatus(recoveryStatus?.externalBackup);
    const checkpoints = recoveryStatus?.checkpoints;
    return {
      ...(externalBackup ? { externalBackup } : {}),
      localCheckpoints: checkpoints
        ? {
            state: checkpoints.storageDegraded
              ? 'degraded'
              : checkpoints.durable
                ? 'protected'
                : 'unavailable',
            message: checkpoints.storageDegraded
              ? 'Rolling checkpoints are temporarily unavailable; the instant journal remains authoritative.'
              : checkpoints.durable
                ? 'Rolling checkpoints are protected in the separate recovery store.'
                : 'This browser is using a tab-only recovery store; keep the raw journal elsewhere.',
          }
        : {
            state: 'unknown',
            message: 'QBSheet is checking the separate recovery store.',
          },
      onSetupExternalBackup: async () => {
        if (!recoveryController) return { ok: false, message: 'Recovery settings are still loading.' };
        const result = await recoveryController.setupExternalBackup();
        if (result.ok) {
          setRecoveryStatus({
            externalBackup: result.status,
            checkpoints: {
              durable: recoveryController.store.durable,
              storageDegraded: recoveryController.store.storageDegraded,
            },
          });
          return { ok: true, message: 'External backup folder connected.' };
        }
        return {
          ok: false,
          message: result.cancelled
            ? 'Folder selection was cancelled. Local protection is still active.'
            : 'QBSheet could not connect that backup folder. Local protection is still active.',
        };
      },
      onManageExternalBackup: async () => {
        if (!recoveryController) return { ok: false, message: 'Recovery settings are still loading.' };
        const result = await recoveryController.setupExternalBackup();
        if (result.ok) {
          setRecoveryStatus({
            externalBackup: result.status,
            checkpoints: {
              durable: recoveryController.store.durable,
              storageDegraded: recoveryController.store.storageDegraded,
            },
          });
          return { ok: true, message: 'External backup folder updated.' };
        }
        return {
          ok: false,
          message: result.cancelled
            ? 'Folder selection was cancelled. The existing backup setting is unchanged.'
            : 'QBSheet could not update that backup folder. The existing setting is unchanged.',
        };
      },
      onReconnectExternalBackup: async () => {
        if (!recoveryController) return { ok: false, message: 'Recovery settings are still loading.' };
        const result = await recoveryController.reconnectExternalBackup();
        if (result.ok) {
          setRecoveryStatus({
            externalBackup: result.status,
            checkpoints: {
              durable: recoveryController.store.durable,
              storageDegraded: recoveryController.store.storageDegraded,
            },
          });
          return { ok: true, message: 'External backup folder reconnected.' };
        }
        return {
          ok: false,
          message: 'QBSheet could not reconnect that folder. Local protection is still active.',
        };
      },
      onRemoveExternalBackup: async () => {
        if (!recoveryController) return { ok: false, message: 'Recovery settings are still loading.' };
        const removed = await recoveryController.removeExternalBackup();
        if (!removed && recoveryController.store.durable) {
          return { ok: false, message: 'QBSheet could not stop external backup. No files were deleted.' };
        }
        await refreshRecoveryStatus();
        return { ok: true, message: 'External backup stopped. Existing .qbsheet files were not deleted.' };
      },
      onRefreshRecoveryStatus: refreshRecoveryStatus,
      onViewRecoveryStatus: () => setScreen({ kind: 'recovery' }),
    };
  }, [recoveryController, recoveryStatus, refreshRecoveryStatus]);

  const refresh = useCallback(async (openStore: GameStore) => {
    const listed = await openStore.list();
    setRecords(listed);
    // Read after `list`, which is what populates it. A game this build cannot open is a fact the room
    // has to be told, because the alternative — an unfinished game that is simply not on the screen
    // any more — is indistinguishable from having lost it. See `GameRecordUpgrade`.
    setUnreadable(openStore.unreadable);
  }, []);

  const refreshCurrentStore = useCallback(async () => {
    if (store) await refresh(store);
  }, [store, refresh]);

  const refreshSoon = useCallback(() => void refreshCurrentStore(), [refreshCurrentStore]);
  useDirectorDelivery(directorRoom, store, records, refreshSoon);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const opened = new GameStore(await openRecordStore<IStoredGameRecord>());
      if (cancelled) return;
      await opened.prune();
      const listed = await opened.list();
      if (cancelled) return;
      setStore(opened);
      setRecords(listed);
      setUnreadable(opened.unreadable);
      // A device in one of Director's rooms opens there, with its game one press away.
      setScreen(
        wantsToType() ? { kind: 'join-room' } : hasRoom() ? { kind: 'director-room' } : { kind: 'home' },
      );
    })().catch(() => {
      if (!cancelled) setStartFailed(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(
    () => () => {
      claim.current?.release();
    },
    [],
  );

  /*
   * Storage health is the store's, read from the store as the screens that report it render.
   *
   * It used to be copied into state by an effect, which meant re-reading on subscribe to cover the
   * gap between the first render and that effect, and clearing the copy by hand whenever the store
   * went away. Reading through leaves nothing to keep in step: no store is not degraded, and a
   * store that becomes degraded says so on the next render.
   */
  const subscribeStorageStatus = useCallback(
    (listener: () => void) => (store ? store.subscribeToStorageStatus(listener) : () => {}),
    [store],
  );
  const storageDegraded = useSyncExternalStore(subscribeStorageStatus, () => store?.storageDegraded ?? false);
  const storageError = useSyncExternalStore(subscribeStorageStatus, () => store?.storageError);

  const current = useMemo(
    () => ('recordId' in screen ? (records.find((record) => record.id === screen.recordId) ?? null) : null),
    [screen, records],
  );

  const handoffOutstanding = records.some(needsHandoff);
  const localSaveFailed =
    store !== null &&
    (!store.durable || storageDegraded) &&
    records.some((record) => isActive(record) || needsHandoff(record));

  useLeaveWarning({
    gameInProgress: screen.kind === 'scoring' && current !== null && isActive(current),
    localSaveFailed,
    handoffOutstanding,
  });

  useReplaceable(updatesAllowedOn(screen));

  const updateOperatorName = useCallback((value: string) => {
    setOperatorName(value);
    void writeOperatorName(value);
  }, []);

  /** Take the tab claim for a game, and say whether we got it. */
  const takeClaim = useCallback(async (recordId: string, take = false): Promise<boolean> => {
    claim.current?.release();
    const taken = await claimGame(recordId, tabId.current, undefined, undefined, take);
    claim.current = taken;
    if (taken.held) {
      const disableScoring = () => {
        // A released or superseded claim cannot move a later game off screen.
        if (claim.current !== taken) return;
        claim.current = null;
        setScreen({ kind: 'duplicate', recordId });
      };
      taken.lost.addEventListener('abort', disableScoring, { once: true });
      // A channel event normally cannot run between claimGame resolving and this listener being
      // attached, but checking closes that boundary for synchronous channel-like test doubles and
      // unusual implementations.
      if (taken.lost.aborted) disableScoring();
    }
    return taken.held && !taken.lost.aborted;
  }, []);

  /** Put a saved game on screen after its record is already authoritative. */
  const openRecord = useCallback(
    async (record: IStoredGameRecord, isCurrent: () => boolean = () => true): Promise<boolean> => {
      if (!isCurrent()) return false;
      if (!isActive(record)) {
        setScreen({ kind: 'completed', recordId: record.id });
        return true;
      }
      const held = await takeClaim(record.id);
      if (!isCurrent()) {
        if (held) {
          claim.current?.release();
          claim.current = null;
        }
        return false;
      }
      if (!held) {
        setScreen({ kind: 'duplicate', recordId: record.id });
        return false;
      }
      setScreen({ kind: 'scoring', recordId: record.id });
      return true;
    },
    [takeClaim],
  );

  /**
   * Create or locate one local record. The Director and file workflows share this boundary so
   * GameStore.create is not reimplemented in a component. The caller decides where a failure should
   * leave the user; a Director start failure stays in the room, while a file failure returns Home.
   */
  const ensureRecord = useCallback(
    async (
      packageValue: IGamePackage,
      options: {
        attempt?: number;
        recordIdentity?: string;
        resumeExisting?: boolean;
        failureScreen?: Screen;
      },
    ): Promise<IStoredGameRecord | null> => {
      if (!store) return null;
      const failureScreen = options.failureScreen ?? { kind: 'home' as const };
      const identity = gamePackageIdentity(packageValue);
      if (options.attempt === undefined) {
        const existing = (await store.findByIdentity(identity)).find(isActive);
        if (existing) {
          await refresh(store);
          if (options.resumeExisting) return existing;
          setNotice('This game is already saved on this device. Resume it rather than starting again.');
          setScreen(failureScreen);
          return null;
        }
      }
      try {
        const created = await store.create({
          package: packageValue,
          setup: setupFromPackage(packageValue),
          connected: false,
          recordIdentity: options.recordIdentity,
          attempt: options.attempt,
        });
        await refresh(store);
        return created;
      } catch {
        await refresh(store);
        setNotice('This game could not be committed to local storage. No scoring has started.');
        setScreen(failureScreen);
        return null;
      }
    },
    [store, refresh],
  );

  /**
   * Start a game from a package, or resume the one this device already has for it.
   *
   * Opening the same file twice is an ordinary thing to do — a scorekeeper checks they have the
   * right game, or the file is opened again after a reload — and it must not produce a second copy
   * with half the questions in it.
   */
  const startFromPackage = useCallback(
    async (packageValue: IGamePackage, options: { attempt?: number }): Promise<IStoredGameRecord | null> => {
      const created = await ensureRecord(packageValue, options);
      if (!created) return null;
      setNotice('');
      setBackupRestoreNotice('');
      await openRecord(created);
      return created;
    },
    [ensureRecord, openRecord],
  );

  /**
   * Restore an exact QBSheet backup as a new offline record.
   *
   * A backup intentionally carries no record id, so this path assigns a fresh local record and game
   * key. An active local copy stays untouched; the imported backup is deliberately put in its own local attempt so a
   * newer copy is never silently discarded or used to overwrite recoverable data.
   */
  const restoreQbsheetBackup = useCallback(
    async (backup: IQbsheetBackup) => {
      if (!store) return;
      setBackupRestoreNotice('');
      const identity = gamePackageIdentity(backup.package);
      const existing = await store.findByIdentity(identity);
      const restoringAlongsideActive = existing.some(isActive);
      let attempt = Math.max(0, ...existing.map((record) => record.attempt)) + 1;
      let created: IStoredGameRecord | null = null;
      let journalSaved = false;
      let committed: IStoredGameRecord | null = null;
      let skippedOccupiedSlot = false;
      try {
        // `findByIdentity` only returns readable records. A future or corrupt record can still own
        // one of this identity's local ids, so retry a distinct attempt only when `create` proves
        // that exact id is occupied. Never overwrite an unreadable record to make an import fit.
        for (let candidates = 0; candidates < 100; candidates += 1) {
          try {
            created = await store.create({
              package: backup.package,
              setup: backup.setup,
              connected: false,
              attempt,
            });
            break;
          } catch (error) {
            if (!(error instanceof GameRecordConflictError)) throw error;
            skippedOccupiedSlot = true;
            attempt += 1;
          }
        }
        if (!created) throw new Error('No unused local record slot was available for this backup.');
        journalSaved = saveGame(
          created.gameKey,
          backup.setup,
          backup.events,
          new Date(),
          undefined,
          backup.history,
        );
        const updated = await store.update(created.id, {
          setup: backup.setup,
          events: backup.events,
        });
        if (!updated) throw new Error('The backup could not be committed to the local database.');
        committed = updated;
        restoreRoomClocks(created.gameKey, backup.clocks);
        const displayMapping = parseDisplaySideMapping(backup.displaySideMapping);
        if (displayMapping) saveDisplaySideMapping(created.gameKey, displayMapping);
        if (backup.playerSeating) saveSeating(created.gameKey, backup.playerSeating);
        await refresh(store);
        const restored = await store.get(created.id);
        const restoredAs = restoringAlongsideActive
          ? 'A local copy of this game was already in progress. This QBSheet backup was restored as a separate copy; confirm which copy is current before scoring.'
          : skippedOccupiedSlot
            ? 'QBSheet backup restored as a separate copy, preserving another local record this version could not read.'
            : 'QBSheet backup restored on this device.';
        setNotice('');
        setBackupRestoreNotice(
          journalSaved
            ? restoredAs
            : `${restoredAs} Its action history could not be saved in the fast recovery journal.`,
        );
        await openRecord(restored ?? { ...created, setup: backup.setup, events: backup.events });
      } catch {
        const recoverable = committed ?? (journalSaved ? created : null);
        if (recoverable) {
          // The second copy is allowed to refuse a write, but it must never make us erase the first
          // one in response. `store.remove()` also clears this game's journal, so it is only safe
          // for a record that has neither a committed event history nor a successful journal.
          try {
            await refresh(store);
          } catch {
            // The fast journal below is still enough to put the game back on screen. Refresh is
            // presentation bookkeeping, not an authority to discard recoverable scoring.
          }
          // A database that has just refused a transaction may also refuse the list read above.
          // Keep the known record in this live tab so `openRecord` can mount the journal recovery
          // instead of falling back to Home merely because its asynchronous mirror is unhealthy.
          setRecords((records) => [recoverable, ...records.filter((record) => record.id !== recoverable.id)]);
          const restoredAs = restoringAlongsideActive
            ? 'A local copy of this game was already in progress. This QBSheet backup is open as a separate copy; confirm which copy is current before scoring.'
            : skippedOccupiedSlot
              ? 'QBSheet backup is open as a separate copy, preserving another local record this version could not read.'
              : 'QBSheet backup is open on this device.';
          setNotice('');
          setBackupRestoreNotice(
            committed
              ? `${restoredAs} The final local setup step could not be completed, but the scoring history is safe.`
              : `${restoredAs} The durable database could not save its second copy. Export another QBSheet backup before leaving this device.`,
          );
          await openRecord(recoverable);
          return;
        }
        // If creation succeeded but neither recovery copy did, remove the incomplete record so Home
        // cannot offer a misleading empty game on the next reload.
        try {
          if (created) await store.remove(created.id);
        } catch {
          // The database may be the very thing that failed. There is no successful journal in this
          // branch, so cleanup remains best effort and cannot discard recoverable scoring.
        }
        try {
          await refresh(store);
        } catch {
          // Showing the clear failure below is more useful than replacing it with a second storage
          // exception from the list view.
        }
        setBackupRestoreNotice('');
        setNotice('This QBSheet backup could not be restored on this device. Nothing was overwritten.');
      }
    },
    [openRecord, refresh, store],
  );

  /**
   * Start a game somebody typed in.
   *
   * Deliberately not `startFromPackage`. That function's first act is to look for an unfinished game
   * with the same `gamePackageIdentity` and offer to resume it, which is exactly right for a file or
   * a Director game — opening the same file twice must not produce two half-scored copies —
   * and exactly wrong here. Two practices between the same two teams on the same afternoon share
   * every field that identity is built from, and they are two games. Loosening the file path to
   * accommodate that would weaken duplicate detection for the case it exists to protect, so the
   * manual path is its own three lines instead and the file path is untouched.
   *
   * Everything after `create` is the ordinary route: the same tab claim, the same `openRecord`, the
   * same scorer. No assignment card, because nothing was assigned.
   */
  const createManualGame = useCallback(
    async (definition: IGameDefinition) => {
      const created = await ensureRecord(definition, { recordIdentity: newManualRecordIdentity() });
      if (!created) return;
      setNotice('');
      setBackupRestoreNotice('');
      await openRecord(created);
    },
    [ensureRecord, openRecord],
  );

  const resetDevicePreferences = useCallback(() => {
    clearOperatorIdentity();
    clearKeyboardPreference();
    clearScoringView();
    clearDisplayPreferences();
    setOperatorName('');
    setNotice('Device preferences reset.');
    setScreen({ kind: 'home' });
  }, []);

  /** The writer for the game on screen, when Director sent it to the room this device is in. */
  const director = useMemo(() => {
    const game = current && directorGameOf(current.package);
    const link = directorRoom.link;
    if (!game || !link || game.tournament !== link.tournamentId) return null;
    return new GameWriter(link, game.game, current.package.scorekeeperFormat);
    // The record is replaced after every save. Only a different game needs a different writer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.id, directorRoom.link]);
  const directorFormat = current?.package.scorekeeperFormat;
  useEffect(() => {
    if (directorFormat) void director?.use(directorFormat).catch(() => {});
  }, [director, directorFormat]);

  const roomGamesNow = directorRoom.state.room?.games;
  const directorNews = useMemo(
    () => (current ? newsAbout(roomGamesNow, current) : null),
    [roomGamesNow, current],
  );

  /** Asking the director to come, from inside a game. */
  const [askingDirector, setAskingDirector] = useState(false);
  const directorCall = useMemo(
    () => callAlert(directorRoom.state, () => setAskingDirector(true)),
    [directorRoom.state],
  );

  const directorMessages = useMemo(
    () => messageAlerts(directorRoom.state.room, (at) => void directorRoom.link?.read(at)),
    [directorRoom.state.room, directorRoom.link],
  );

  /** The game whose file is being sent to the director. */
  const [sending, setSending] = useState<{ record: IStoredGameRecord; way?: SendBy } | null>(null);
  /** Read afresh: while a game is being scored, the list in memory is behind what has been saved. */
  const openSendFile = (id: string, way?: SendBy) =>
    void store
      ?.get(id)
      .then((record) => record && setSending({ record, way }))
      .catch(() => setNotice('This game could not be read. Try again.'));
  const markSent = (id: string, how: IFileSent['how'], way?: WayBack) =>
    void store
      ?.get(id)
      .then((record) => record && store.update(id, { fileSent: nowSent(record, how, way) }))
      .then(() => refresh(store))
      .catch(() => undefined);
  const sendFile =
    sending && directorRoom.link ? (
      <SendFileDialog
        link={directorRoom.link}
        record={sending.record}
        way={sending.way}
        onSent={(how, way) => markSent(sending.record.id, how, way)}
        onClose={() => setSending(null)}
      />
    ) : null;

  /** The game just taken over from another device, until it is put down. */
  const [carriedOver, setCarriedOver] = useState('');
  const startDirectorGame = useCallback(
    async (
      game: RoomGame,
      players: [string[], string[]],
      events: ScoreEvent[] = [],
      after = 0,
      corrected?: unknown,
    ) => {
      const { link, state } = directorRoom;
      if (!link?.tournamentId || !state.room) return;
      const definition = directorDefinition(link.tournamentId, state.room, game, players, corrected);
      if (!definition) {
        setNotice(
          'This scoresheet cannot run the scoring rules this tournament uses. Reload the page to update it.',
        );
        return;
      }
      const created = await ensureRecord(definition, {
        resumeExisting: true,
        failureScreen: { kind: 'director-room' },
      });
      if (!created) return;
      setNotice('');
      link.begin(game.id);
      const begin = {
        op: 'begin' as const,
        teams: [game.teams[0].id, game.teams[1].id] as [number, number],
        rules: rulesOf(state.room, game),
        // Later than the attempt this one carries on, even if that device's clock ran ahead.
        at: Math.max(Date.now(), after + 1),
      };
      const rosters = game.teams.map((team, i) => ({
        op: 'roster' as const,
        team: team.id,
        players: players[i],
      }));
      // The finished result carries the names too, so the game does not have to wait for this.
      // Said again in this device's own log, for the next one to carry the game on.
      const format = corrected === undefined ? [] : [{ op: 'format' as const, format: corrected }];
      await link
        .record(game.id, [begin, ...format, ...rosters, ...changes([], events)])
        .catch(() => undefined);
      setCarriedOver(events.length > 0 ? created.id : '');
      // A scoresheet this device already had for the game still has the rules as they were.
      if (corrected !== undefined) {
        await store?.update(created.id, {
          package: { ...created.package, scorekeeperFormat: definition.scorekeeperFormat },
        });
      }
      if (events.length > 0) {
        await store?.update(created.id, { events });
        store?.saveEvents(created.id, events, created.setup);
      }
      if (events.length > 0 || corrected !== undefined) await refreshCurrentStore();
      await openRecord(created);
    },
    [directorRoom, ensureRecord, openRecord, refreshCurrentStore, store],
  );

  /** Another device was scoring this game and is gone. Bring over what it sent, then score on. */
  const carryOnDirectorGame = useCallback(
    async (game: RoomGame) => {
      const ops = await directorRoom.link?.copy(game.id);
      if (!ops) return false;
      const { players, events, began, format } = carriedGame(game, ops);
      await startDirectorGame(game, players, events, began, format);
      return true;
    },
    [directorRoom, startDirectorGame],
  );

  const onComplete = useCallback(
    async (recordId: string) => {
      if (!store) return;
      await refresh(store);
      claim.current?.release();
      claim.current = null;
      setBackupRestoreNotice('');
      setRecoveryNotice('');
      if (director) {
        setScreen({ kind: 'director-room' });
        return;
      }
      setScreen({ kind: 'completed', recordId });
    },
    [store, refresh, director],
  );

  const closeGame = useCallback(
    async (next: Screen) => {
      claim.current?.release();
      claim.current = null;
      setBackupRestoreNotice('');
      setRecoveryNotice('');
      setCarriedOver('');
      setNotice('');
      if (store) await refresh(store).catch(() => undefined);
      setScreen(next);
    },
    [store, refresh],
  );
  const goHome = useCallback(() => closeGame({ kind: 'home' }), [closeGame]);

  /** Put a game down. It goes back to the screen that offers it again, whichever that is. */
  const leaveGame = useCallback(
    (record: IStoredGameRecord) => {
      const fromDirector = directorGameOf(record.package)?.tournament;
      if (fromDirector && fromDirector === directorRoom.link?.tournamentId) {
        return closeGame({ kind: 'director-room' });
      }
      if (!isActive(record)) return closeGame({ kind: 'completed', recordId: record.id });
      return closeGame({ kind: 'home' });
    },
    [closeGame, directorRoom.link],
  );

  /** Score here a game another tab has open. That tab stands down and says so. */
  const takeGameOver = useCallback(
    async (recordId: string) => {
      if (!(await takeClaim(recordId, true))) return;
      // The other tab may have scored more since this one last looked.
      if (store) await refresh(store);
      setScreen({ kind: 'scoring', recordId });
    },
    [refresh, store, takeClaim],
  );

  const deleteGame = useCallback(
    async (record: IStoredGameRecord) => {
      if (!store) return;
      await store.remove(record.id);
      await refresh(store);
    },
    [refresh, store],
  );

  /** Reopen a finished result in the scorer so a scorekeeper can inspect or correct it. */
  const backToScorekeeper = useCallback(
    async (recordId: string) => {
      const held = await takeClaim(recordId);
      if (!held) {
        setScreen({ kind: 'duplicate', recordId });
        return;
      }
      setScreen({ kind: 'scoring', recordId });
    },
    [takeClaim],
  );

  const updateRecord = useCallback(
    async (recordId: string, change: Partial<IStoredGameRecord>) => {
      if (!store) return false;
      const updated = await store.update(recordId, change);
      await refresh(store);
      return updated !== null;
    },
    [store, refresh],
  );

  if (screen.kind === 'loading' || !store) {
    return (
      <main className="shell shell-centered">
        <SlowStart failed={startFailed} />
      </main>
    );
  }

  if (screen.kind === 'join-room') {
    return (
      <JoinRoom
        room={directorRoom}
        onJoined={() => setScreen({ kind: 'director-room' })}
        onCancel={() => setScreen({ kind: directorRoom.state.status === 'none' ? 'home' : 'director-room' })}
      />
    );
  }

  if (screen.kind === 'director-room' && directorRoom.state.staffed) {
    return (
      <StaffPage
        room={directorRoom}
        onOther={() => setScreen({ kind: 'home' })}
        onTypeCode={() => setScreen({ kind: 'join-room' })}
        onLeave={() => void directorRoom.leave().then(() => setScreen({ kind: 'home' }))}
      />
    );
  }

  if (screen.kind === 'director-room') {
    return (
      <>
        {sendFile}
        <DirectorRoom
          room={directorRoom}
          records={records}
          notice={notice}
          onStart={(game, players) => startDirectorGame(game, players)}
          onCarryOn={carryOnDirectorGame}
          onOpen={async (record) => {
            await openRecord(record);
          }}
          onFix={(record) => backToScorekeeper(record.id)}
          onSend={(record, way) => openSendFile(record.id, way)}
          onSent={(record, how, way) => markSent(record.id, how, way)}
          onOther={() => setScreen({ kind: 'home' })}
          onTypeCode={() => setScreen({ kind: 'join-room' })}
          onLeave={() => void directorRoom.leave().then(() => setScreen({ kind: 'home' }))}
        />
      </>
    );
  }

  if (screen.kind === 'readiness') {
    return (
      <DeviceReadiness
        durable={store.durable}
        games={{
          saved: records.length,
          unfinished: records.filter(isActive).length,
          unreadable,
        }}
        recovery={recoveryUi}
        onBack={() => setScreen({ kind: 'home' })}
      />
    );
  }

  if (screen.kind === 'recovery') {
    return (
      <RecoveryMode
        onLeave={() => setScreen({ kind: 'home' })}
        onResume={async (record) => {
          await refresh(store);
          const latest = await store.get(record.id);
          if (latest) await openRecord(latest);
        }}
      />
    );
  }

  if (screen.kind === 'practice') {
    return <PracticeScreen onHome={goHome} operatorName={operatorName} />;
  }

  if (screen.kind === 'create') {
    return (
      <ManualGameSetup
        initialInput={screen.initialInput}
        onStart={createManualGame}
        onCancel={() => setScreen({ kind: 'home' })}
      />
    );
  }

  if (screen.kind === 'duplicate' && current) {
    return (
      <DuplicateTabNotice
        record={current}
        onTakeOver={() => takeGameOver(current.id)}
        onHome={() => leaveGame(current)}
      />
    );
  }

  if (screen.kind === 'scoring' && current) {
    return (
      <>
        <GameOriginNotice
          packageValue={current.package}
          notice={[backupRestoreNotice, recoveryNotice].filter(Boolean).join(' ') || undefined}
        />
        <ScoringScreen
          record={current}
          store={store}
          durable={store.durable}
          storageDegraded={storageDegraded}
          operatorName={operatorName}
          onComplete={onComplete}
          onRecordChanged={refreshCurrentStore}
          onLeave={() => leaveGame(current)}
          openingNotice={
            carriedOver === current.id
              ? 'You have what the other device sent. Check the score with both teams before you go on.'
              : undefined
          }
          director={
            director && {
              writer: director,
              status: directorRoom.state.status === 'connected' ? 'Connected' : 'Saving on this device',
              news: directorNews,
              onSendFile: () => openSendFile(current.id),
              onGetDirector: canCall(directorRoom.state) ? () => setAskingDirector(true) : undefined,
              call: directorCall,
              messages: directorMessages,
            }
          }
          onRecoverySnapshot={(backup) => {
            if (current) queueRecoverySnapshot(current, backup);
          }}
        />
        {sendFile}
        {askingDirector && directorRoom.link && (
          <GetDirectorDialog
            state={directorRoom.state}
            onCall={(reason, about) =>
              void directorRoom.link?.call(reason, {
                ...about,
                game: directorGameOf(current.package)?.game ?? null,
              })
            }
            onCallOff={() => void directorRoom.link?.callOff()}
            onClose={() => setAskingDirector(false)}
          />
        )}
      </>
    );
  }

  if (screen.kind === 'completed' && current) {
    return (
      <CompletionScreen
        record={current}
        onUpdate={updateRecord}
        onBackToScorekeeper={() => backToScorekeeper(current.id)}
        onRematch={
          isManualGame(current.package)
            ? () => createManualGame(current.package as IGameDefinition)
            : undefined
        }
        onHome={async () => {
          claim.current?.release();
          claim.current = null;
          await refresh(store);
          setScreen({ kind: 'home' });
        }}
      />
    );
  }

  return (
    <>
      {directorRoom.state.status !== 'none' && (
        <div className="director-room-bar">
          <span>
            {directorRoom.state.staffed
              ? `This device is signed in as staff${directorRoom.state.staff ? ` at ${directorRoom.state.staff.tournament}` : ''}.`
              : directorRoom.state.room
                ? `This device scores ${directorRoom.state.room.room} at ${directorRoom.state.room.tournament}.`
                : 'This device is joining a tournament room.'}
          </span>
          <button type="button" className="shell-button" onClick={() => setScreen({ kind: 'director-room' })}>
            {directorRoom.state.staffed ? 'Open the staff page' : 'Open the room'}
          </button>
        </div>
      )}
      <WelcomeScreen
        onTypeCode={() => setScreen({ kind: 'join-room' })}
        records={records}
        unreadable={unreadable}
        notice={notice}
        durable={store.durable}
        storageDegraded={storageDegraded}
        storageError={storageError}
        operatorName={operatorName}
        onOperatorNameChange={updateOperatorName}
        onResetDevicePreferences={resetDevicePreferences}
        practiceInProgress={(loadGame(practiceGameKey)?.events.length ?? 0) > 0}
        onReadiness={() => setScreen({ kind: 'readiness' })}
        recovery={recoveryUi}
        onRecovery={() => setScreen({ kind: 'recovery' })}
        onPractice={() => {
          setScreen({ kind: 'practice' });
        }}
        onCreateGame={() => setScreen({ kind: 'create' })}
        onDownload={(record) => {
          const from = directorGameOf(record.package)?.tournament;
          if (!from || from !== directorRoom.link?.tournamentId) return downloadStoredGameQbj(record);
          openSendFile(record.id);
          return true;
        }}
        onDeleteGame={deleteGame}
        onStartManualGame={createManualGame}
        onEditManualGame={(initialInput) => setScreen({ kind: 'create', initialInput })}
        onOpenPackage={async (packageValue, attempt) => {
          await startFromPackage(packageValue, { attempt });
        }}
        onOpenBackup={restoreQbsheetBackup}
        onOpenRecord={async (record) => {
          await openRecord(record);
        }}
        onFindExisting={(identity) => store.findByIdentity(identity)}
      />
      {sendFile}
    </>
  );
}
