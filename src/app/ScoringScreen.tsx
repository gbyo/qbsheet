/**
 * The scoresheet, wired to this device and — if there is one — to tournament control.
 *
 * # What this file is allowed to decide
 *
 * Which callbacks the scorer gets. Nothing else. It does not decide what a tossup is worth, when a
 * lineup may change, or whether a game is over; all of that is `deriveGame` and the format. And it
 * does not decide whether the scoresheet is on screen: the only transition out of here is a
 * scorekeeper submitting a finished game, and even that happens only once the result is durably
 * recorded locally.
 *
 * # Repair is a dialog, never a screen change
 *
 * When tournament control stops recognizing the room, the fix is a pairing code — and the one place
 * it must not be typed is a setup screen that replaced the scoresheet, because reaching that screen
 * means the game in progress was unmounted to ask a question about credentials. So the repair is a
 * dialog over a live scoresheet: the room can score a tossup mid-repair, and abandoning the repair
 * costs nothing. The same rule holds for the two repairs that need no code at all; those are
 * offered as actions on an alert and handled by the runtime without anything appearing on screen.
 *
 * # The order of a submission
 *
 *   1. Build the portable result and durably write it to the local record, with the completion time.
 *   2. If that write failed or storage is not durable, say so and stay. Nothing else happens.
 *   3. Only then, try to deliver it to tournament control.
 *   4. Whatever became of step 3, move to the completion screen, which asks for the backup.
 *
 * Step 3 cannot fail in a way that costs the room anything, because step 1 already happened. That
 * is the whole design.
 */
import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ScorerHost from '../scorer/ScorerHost';
import ScorerDialog from '../scorer/ScorerDialog';
import { useDurableRecordFlag } from '../scorer/useDurableRecordFlag';
import { IScorerSubmitResult } from '../scorer/Scorer';
import { IStoredGameRecord, GameStore } from '../game/GameStore';
import { ScoreEvent } from '../scoring/ScoreEvents';
import { IGameSetup } from '../scoring/deriveGame';
import {
  applyCanonicalRosterAmendments,
  applyCanonicalRosterIdentity,
  portableQbj,
  qbjWithSourceMetadata,
} from '../game/PortableQbj';
import {
  downloadQbj,
  downloadLegacyMatchOnly,
  downloadQbjDocument,
  downloadQbsheetBackup,
} from '../integrations/file/QbjDownload';
import { IGameDefinition, IQbjIdentity } from '../game/GameDefinition';
import { IQbsheetBackup } from '../scorer/QBSheetBackup';
import { buildLegacyMatchOnly, buildResultDocument } from '../qbj/QbjResult';
import { IDerivedGame } from '../scoring/deriveGame';
import { RoomConnectionState } from './ConnectionState';
import { IConnectedSession } from './ConnectedSession';
import QbtcpClient from '../integrations/qbtcp/QbtcpClient';
import type { IRosterAddResult, IRosterAmendment } from '../integrations/qbtcp/QbtcpClient';
import useConnectedRuntime, { ICredentialRepair } from './useConnectedRuntime';
import { connectionTimeline } from './ConnectionTimeline';
import type { GameWriter } from '../director-link/GameWriter';
import type { IScorerAlert } from '../scorer/ConnectionStatus';
import { useAppUpdate } from '../pwa/useAppUpdate';
import { updateDeferredAlert } from '../pwa/UpdateNotice';
import { ResultDeliveryService } from './ResultDelivery';
import { correctionSentence, GameCorrectionRefusal, IGameCorrection } from '../scoring/gameCorrection';
import { IGameSessionHistory } from '../scorer/GameSession';
import { procedureOverrideMessage } from '../qbj/QbtcpExtension';

/** The two totals, read back out of the payload rather than derived a second time. */
export function scoreFromQbj(qbj: object): { left: number; right: number } | undefined {
  const teams = (qbj as { match_teams?: { points?: unknown }[] }).match_teams;
  if (!Array.isArray(teams) || teams.length < 2) return undefined;
  const left = teams[0]?.points;
  const right = teams[1]?.points;
  if (typeof left !== 'number' || typeof right !== 'number') return undefined;
  return { left, right };
}

/**
 * Whether a stored connection belongs to the game on screen.
 *
 * `gameRecordId` is the link, and it is checked rather than the session id because a repair may
 * legitimately reopen a game under a new session — a restarted server does that — and the record it
 * belongs to has not changed. A connection written before that field existed is matched the old
 * way, on the session id the record was keyed by, so an upgrade mid-tournament resumes rather than
 * silently dropping to offline scoring.
 */
export function connectionBelongsTo(
  connection: IConnectedSession | null,
  record: IStoredGameRecord,
): boolean {
  if (!connection || !connection.sessionId || !connection.sessionToken) return false;
  if (connection.gameRecordId !== undefined) return connection.gameRecordId === record.id;
  return connection.sessionId === record.gameKey;
}

/** The package's roster shape, rebuilt from the names a correction settled on. */
function rosterFrom(team: { players: string[] }): { name: string }[] {
  return team.players.map((name) => ({ name }));
}

export default function ScoringScreen(props: {
  record: IStoredGameRecord;
  store: GameStore;
  /** Shared completed-result delivery boundary, including the private retry capability. */
  resultDelivery: ResultDeliveryService;
  connection: IConnectedSession | null;
  durable: boolean;
  /** Optional device identity included in the portable result and connected presence headers. */
  operatorName?: string;
  /** True when the record store is currently healthy as well as backed by IndexedDB. */
  storageDegraded?: boolean;
  /** `acceptedJustNow` is a transient presentation fact, never persisted as game state. */
  onComplete: (recordId: string, acceptedJustNow?: boolean) => void | Promise<void>;
  /** Queue exact recovery snapshots without blocking scoring. */
  onRecoverySnapshot?: (backup: IQbsheetBackup) => void;
  /** Re-read the stored record, after something outside the scorer's own event history changed it. */
  onRecordChanged: () => void | Promise<void>;
  /** A repair produced new credentials for the same game. Persist them; nothing else changes. */
  onConnectionRepaired: (change: Partial<IConnectedSession>) => void;
  /** The room gave up on tournament control for this game. The game continues, offline. */
  onConnectionLost: () => void;
  /** Close the scoresheet. The game stays on this device. */
  onLeave: () => void | Promise<void>;
  /** Said once over the scoresheet, when the game came from somewhere other than this device. */
  openingNotice?: string;
  /** Present for a game Director sent. It keeps its own copy and delivers it whenever it can. */
  director?: {
    writer: GameWriter;
    status: string;
    news: IScorerAlert | null;
    onSendFile: () => void;
    /** Missing when this room cannot call the director. */
    onGetDirector?: () => void;
    call: IScorerAlert | null;
    /** What the director told the room and nobody has read. */
    messages: IScorerAlert[];
  } | null;
}) {
  const {
    record,
    store,
    resultDelivery,
    connection,
    durable,
    operatorName,
    storageDegraded = false,
    onComplete,
    onRecoverySnapshot,
    onRecordChanged,
    onConnectionRepaired,
    onConnectionLost,
    onLeave,
    openingNotice,
    director = null,
  } = props;
  const [downloadedAt, setDownloadedAt] = useState<string | undefined>(record.qbjBackupDownloadedAt);
  /**
   * How many times the game's own definition has been corrected in this sitting. Part of the
   * scorer's key.
   *
   * A correction changes the definition and, where the correction needed it, the events — an answer
   * type that moved position, a player whose name every buzz refers to. Those have to take effect
   * together or the scoresheet spends a render pricing buzzes against the wrong buttons, or naming a
   * player who is on no roster — a render that `onProgress` could sample and send to tournament
   * control. Remounting the scorer makes it re-read both from the journal in one pass, which is the
   * only place the pair is atomic.
   *
   * The cost is the undo stack, which does not survive the remount. That is the right thing to lose:
   * "undo" across a rules change would have to mean undoing the change or undoing a question priced
   * under rules that no longer apply, and neither is what anybody would press it for.
   */
  const [correctionRevision, setCorrectionRevision] = useState(0);
  /** What the last correction was, so the reopened scoresheet says what happened rather than "recovered". */
  const [correctionNotice, setCorrectionNotice] = useState('');
  // Durability reconciliation lives in useDurableRecordFlag: pure derivation during render,
  // never a render-phase state update and no synchronizing effect. See that hook for the
  // degrade/recover contract.
  const [recordDurablyStored, setRecordDurablyStored] = useDurableRecordFlag(durable, storageDegraded);
  const [repairing, setRepairing] = useState(false);
  const update = useAppUpdate();
  const rosterPackageRef = useRef(record.package);
  const rosterIdentityWrite = useRef(Promise.resolve());
  useEffect(() => {
    rosterPackageRef.current = record.package;
  }, [record.package]);

  /**
   * Whether this screen is still on the page.
   *
   * The durable writes below are deliberately unwaited, so one can land after the room has ended the
   * game and moved on and this screen is gone. Reporting durability into a tree that is no longer
   * mounted is at best a no-op; under a test runner it is an unhandled rejection that fails a run
   * where every assertion passed. The `cancelled` flag in `App` guards the same hazard from an
   * effect; these writes start from callbacks, so the flag has to outlive a render.
   */
  const onScreen = useRef(true);
  useEffect(() => {
    onScreen.current = true;
    return () => {
      onScreen.current = false;
    };
  }, []);

  /**
   * Whether this game has tournament control behind it.
   *
   * A game is connected because it was *started* connected, and the stored connection has to still
   * be the one that started it. A room that pairs again for the next game must not have the
   * previous game's credentials pointed at it.
   */
  const live = useMemo(() => {
    if (!record.connected || !connection || !connectionBelongsTo(connection, record)) return null;
    return {
      client: new QbtcpClient(connection.baseUrl),
      identity: {
        roomId: connection.roomId,
        token: connection.roomToken,
        deviceId: connection.deviceId,
        operatorName: operatorName?.trim() || undefined,
        roomName: connection.roomName,
      },
      credentials:
        connection.sessionId && connection.sessionToken
          ? { sessionId: connection.sessionId, token: connection.sessionToken }
          : { sessionId: '', token: '' },
      tournamentKey: connection.tournamentKey,
    };
  }, [record, connection, operatorName]);

  /**
   * Only the fields a repair actually produced.
   *
   * A change carrying `sessionToken: undefined` is indistinguishable from one deliberately clearing
   * it once it is spread over the stored connection, and clearing a session credential a repair
   * never touched is how a repaired game ends up with no connection at all.
   */
  const onCredentialsRepaired = useCallback(
    (repair: ICredentialRepair) => {
      onConnectionRepaired({
        ...(repair.sessionId !== undefined ? { sessionId: repair.sessionId } : {}),
        ...(repair.sessionToken !== undefined ? { sessionToken: repair.sessionToken } : {}),
      });
    },
    [onConnectionRepaired],
  );

  const onProgressSequence = useCallback(
    (sequence: number) => onConnectionRepaired({ progressSequence: sequence }),
    [onConnectionRepaired],
  );

  const runtime = useConnectedRuntime({
    // A file game still constructs a runtime, pointed at a client it never calls, because hooks may
    // not be conditional. `enabled` is what actually decides whether anything is polled.
    client: live?.client ?? new QbtcpClient(''),
    identity: live?.identity ?? { roomId: '', token: '' },
    credentials: live?.credentials ?? { sessionId: '', token: '' },
    scheduledMatchId: record.package.scheduledMatchId,
    tournamentKey: live?.tournamentKey,
    enabled: live !== null,
    onRepairConnection: live ? () => setRepairing(true) : undefined,
    onCredentialsRepaired,
    progressSequence: connection?.progressSequence,
    onProgressSequence,
  });

  const repairClient = live?.client;

  /**
   * A finished game that was reopened to be fixed still shows its submitted score everywhere else, so
   * leaving with a change in it has to be remembered and said.
   */
  const latestEvents = useRef(JSON.stringify(record.events));
  /** The scoring as it was last finished. Null until it has been, and '' when it has changed since. */
  const finishedEvents = useRef<string | null>(
    record.completedAt === undefined ? null : record.unsubmittedChange ? '' : JSON.stringify(record.events),
  );

  /**
   * The second copy.
   *
   * The scorer has already written this to its own synchronous journal by the time this runs; this
   * puts the same history into the durable store, where it is not competing for a five-megabyte
   * quota and where it survives the journal being cleared. Nothing waits on it.
   */
  const mirror = useCallback(
    (events: ScoreEvent[], setup: IGameSetup, history: IGameSessionHistory) => {
      // Keep the synchronous recovery journal in step with the durable mirror. The scorer already
      // writes it before this effect runs, but this explicit history argument prevents a later
      // mirror/save path from replacing a v2 journal with an event-only v1-shaped write.
      store.saveEvents(record.id, events, setup, history);
      latestEvents.current = JSON.stringify(events);
      const changed = finishedEvents.current !== null && latestEvents.current !== finishedEvents.current;
      void director?.writer.events(events, setup).catch(() => {});
      void store
        .update(record.id, {
          events,
          setup,
          unsubmittedChange: changed,
        })
        .then((updated) => {
          if (!onScreen.current) return;
          setRecordDurablyStored(updated !== null && store.durable && !store.storageDegraded);
        })
        .catch(() => {
          if (onScreen.current) setRecordDurablyStored(false);
        });
    },
    [record.id, store, setRecordDurablyStored, director?.writer],
  );

  /**
   * The in-game menu's lifeboat: download whatever the game holds right now.
   *
   * Records a *backup* stamp, never the download gate: this QBJ may be a mid-game partial,
   * and sharing the completion field would let a room finish handoff without ever writing
   * the final result out. Only the completion screen's download sets qbjDownloadedAt.
   */
  const write = useCallback(
    (qbj: object) => {
      const written = downloadQbj(qbj, record.package);
      if (written) {
        const at = new Date().toISOString();
        setDownloadedAt(at);
        void store
          .update(record.id, { qbjBackupDownloadedAt: at })
          .then((updated) => {
            if (!onScreen.current) return;
            if (updated === null || !store.durable || store.storageDegraded) setRecordDurablyStored(false);
          })
          .catch(() => {
            if (onScreen.current) setRecordDurablyStored(false);
          });
      }
      return written;
    },
    [record.id, record.package, store, setRecordDurablyStored],
  );

  /** Write the exact QBSheet recovery envelope without treating it as the canonical QBJ handoff. */
  const writeQbsheetBackup = useCallback(
    (backup: IQbsheetBackup) => downloadQbsheetBackup(backup, record.package),
    [record.package],
  );

  /**
   * The portable copies offered from the game menu.
   *
   * Deliberately not recorded as "the QBJ was downloaded": a mid-game partial is a lifeboat, not the
   * backup a finished game still has to produce, and marking it as one would let a room finish
   * without ever writing the result out. Only `write` sets that.
   */
  const downloadForm = useCallback(
    (game: IDerivedGame, form: 'partial' | 'legacy-match') => {
      const definition = record.package as IGameDefinition;
      const format = record.package.scorekeeperFormat;
      const meta = { round: record.package.round.number, location: record.package.room?.name };
      if (form === 'legacy-match') {
        return downloadLegacyMatchOnly(buildLegacyMatchOnly({ definition, format, game, meta }), definition);
      }
      return downloadQbjDocument(
        buildResultDocument({ definition, format, game, meta, partial: true }),
        definition,
        'partial',
      );
    },
    [record.package],
  );

  const submit = useCallback(
    async (qbj: object): Promise<IScorerSubmitResult> => {
      // `GameStore` deliberately lets a memory fallback keep a live room usable, which means an
      // update can return a value without promising it survives a reload. Refuse *before* setting
      // the completion fields, so a room is never told a result was unsafe while the stored record
      // already looks finished to a later reload.
      // A game from Director is the exception. Its result is on its way out of this device, and the
      // room screen says to keep the page open until it has arrived.
      if (!director && (!store.durable || store.storageDegraded)) {
        if (onScreen.current) setRecordDurablyStored(false);
        return {
          ok: false,
          message:
            'This device could not durably save the finished result. Do not close this tab. Download a backup now, and give the file to the director.',
          durablySaved: false,
        };
      }
      const portable = portableQbj(qbj, record.package);
      const completedAt = new Date().toISOString();
      const saved = await store.update(record.id, {
        completedAt,
        finalQbj: portable,
        finalScore: scoreFromQbj(portable),
        unsubmittedChange: false,
      });
      finishedEvents.current = latestEvents.current;
      // Completion is different from ordinary progress: moving to the handoff screen would let the
      // room leave behind a final score that existed only in this tab. Keep the scorer open and make
      // the portable backup action available instead.
      if (!director && (!saved || !store.durable || store.storageDegraded)) {
        if (onScreen.current) setRecordDurablyStored(false);
        return {
          ok: false,
          message:
            'This device could not durably save the finished result. Do not close this tab. Download a backup now, and give the file to the director.',
          durablySaved: false,
        };
      }
      if (onScreen.current) setRecordDurablyStored(store.durable && !store.storageDegraded);

      let acceptedByTournamentControl = false;
      if (live) {
        // The capability is device-only. If this write is refused, the live send still happens and
        // the completed QBJ remains safe; only a post-reload retry cannot be promised.
        const retryCapability = live.credentials.sessionId
          ? {
              baseUrl: live.client.baseUrl,
              sessionId: live.credentials.sessionId,
              sessionToken: live.credentials.token,
            }
          : null;
        if (retryCapability) resultDelivery.remember(record.id, retryCapability, completedAt);

        // Send exactly the object just committed as `finalQbj`. The internal scorer recovery layer
        // is for this device and must not be a second version of the portable QBTCP/file result.
        const delivered = await runtime.submitFinal(portable);
        await resultDelivery.recordOutcome(record.id, delivered);
        acceptedByTournamentControl = delivered.delivery === 'sent';
      }

      if (director) {
        const score = scoreFromQbj(portable);
        // Saved for sending is enough. The room screen says when Director has it.
        if (score) await director.writer.final(portable, [score.left, score.right]).catch(() => {});
      }

      await onComplete(record.id, acceptedByTournamentControl);
      return {
        ok: true,
        message: acceptedByTournamentControl
          ? 'Tournament control accepted the result.'
          : 'The result is saved on this device.',
        durablySaved: true,
      };
    },
    [
      record.id,
      record.package,
      store,
      resultDelivery,
      live,
      runtime,
      onComplete,
      setRecordDurablyStored,
      director,
    ],
  );

  /**
   * Apply a correction to this game's own definition — its rules, its procedure, its names.
   *
   * The order matters and is the same order every other write on this screen follows: the copy that
   * survives a reload goes first. `saveEvents` writes the synchronous journal before it queues the
   * durable mirror. The reverse order would leave a reload holding a definition the events no
   * longer match.
   *
   * See `formatCorrection`, `procedureCorrection` and `identityCorrection` for what has already been
   * checked by the time this runs: the correction itself is known to be applicable. What is not known
   * is whether this device will accept it, and both writes can refuse -- a locked-down profile, a
   * full quota, a database that has gone away.
   *
   * # Half of a correction is worse than none of it
   *
   * Neither order is safe on its own, which is why there is a rollback here rather than a comment
   * explaining why one order is fine. A correction that adds an answer type moves every index below
   * it, so `saveEvents` has already re-pointed every recorded buzz at positions that exist only in
   * the format the next line is about to be refused. Leaving that behind is not a correction that
   * did not happen; it is a game whose powers are priced as tossups from the next reload onwards,
   * silently, with the correction's own note sitting in the history claiming the rules were fixed.
   *
   * Retrying does not undo it either. `correctFormat` remaps from wherever the indices currently
   * sit, so a second attempt walks the same buzz one position further along.
   *
   * So the history goes back the way it came. `previousEvents` travels on the correction for that
   * purpose; see the note on it. It is the same synchronous journal write in the other direction, on
   * a smaller array than the one that has just been accepted, so the only way it fails is a browser
   * that withdrew storage between the two lines -- which is told apart from an ordinary refusal,
   * because "nothing has changed" would then be the second false thing the room had been told.
   *
   * A refusal is reported rather than absorbed. The screen stops claiming the record is durably
   * stored, the scorer is *not* remounted, and the throw reaches the dialog, which stays open with
   * the reason on it. Bumping the revision on a failed write would be the worst outcome available:
   * the scoresheet would redraw under a definition that exists only in memory, and the next reload
   * would silently undo what the room had already been shown.
   */
  const correctGame = useCallback(
    async ({
      format,
      procedure,
      setup,
      playerIds,
      events,
      summary,
      previousEvents,
      previousSetup,
    }: IGameCorrection) => {
      const refuse = (message: string) => {
        if (onScreen.current) setRecordDurablyStored(false);
        throw new GameCorrectionRefusal(message);
      };
      const nothingWritten =
        'That correction could not be saved on this device. Nothing has changed; try again.';
      /*
       * The history and the rosters first, and no definition written at all if they were refused. A
       * definition the events do not match is the one combination neither this dialog nor a reload
       * can recover from.
       */
      if (!store.saveEvents(record.id, events, setup)) refuse(nothingWritten);

      const identity = (record.package as IGameDefinition).qbjIdentity;
      const nextIdentity: IQbjIdentity | undefined =
        playerIds && identity ? { ...identity, playerIds } : identity;
      const updated = await store.update(record.id, {
        ...(setup ? { setup } : {}),
        package: {
          ...record.package,
          ...(format ? { scorekeeperFormat: format } : {}),
          ...(procedure ? { procedure } : {}),
          // Team and player names live in two places -- the frozen `setup` the scorer derives from,
          // and the package that names the game for every export and filename. They are one fact, so
          // the package's copy is rebuilt from the corrected setup rather than edited beside it.
          ...(setup
            ? {
                left: { ...record.package.left, name: setup.left.name, players: rosterFrom(setup.left) },
                right: { ...record.package.right, name: setup.right.name, players: rosterFrom(setup.right) },
              }
            : {}),
          ...(nextIdentity ? { qbjIdentity: nextIdentity } : {}),
        } as IGameDefinition,
      });
      if (updated === null) {
        // `previousSetup` as well as `previousEvents`: a name correction rewrote the rosters in the
        // same journal write, so putting only the history back would leave buzzes naming players
        // who are on no roster -- which is the exact shape `validateScoresheet` refuses.
        const restored = store.saveEvents(record.id, previousEvents, previousSetup);
        refuse(
          restored
            ? nothingWritten
            : 'That correction could not be saved, and this device would not put the scoresheet back either. Save a copy from the Game menu before scoring anything else.',
        );
      }
      await onRecordChanged();
      setCorrectionNotice(summary);
      setCorrectionRevision((revision) => revision + 1);
    },
    [record.id, record.package, store, onRecordChanged, setRecordDurablyStored],
  );

  /**
   * Apply the server's canonical roster identity to the durable package as soon as it arrives.
   * Display names remain the scorer's vocabulary, but future results can now carry the stable QBJ
   * player reference. An amendment that cannot be resolved unambiguously is intentionally a no-op;
   * the room keeps its score and the director still has the append-only amendment to reconcile.
   */
  const onRosterIdentity = useCallback(
    async (requestedTeamName: string, requestedPlayerName: string, canonical: IRosterAddResult) => {
      const write = rosterIdentityWrite.current.then(async () => {
        const currentPackage = rosterPackageRef.current;
        const nextPackage = applyCanonicalRosterIdentity(
          currentPackage,
          requestedTeamName,
          requestedPlayerName,
          canonical,
        );
        if (nextPackage === currentPackage) return;
        const updated = await store.update(record.id, { package: nextPackage });
        if (updated === null) return;
        rosterPackageRef.current = nextPackage;
        await onRecordChanged();
      });
      rosterIdentityWrite.current = write.catch(() => undefined);
      await write;
    },
    [onRecordChanged, record.id, store],
  );

  /** Apply all recovery amendments in one durable write before the scorer consumes the snapshot. */
  const onRosterAmendments = useCallback(
    async (amendments: IRosterAmendment[]) => {
      const write = rosterIdentityWrite.current.then(async () => {
        const nextPackage = applyCanonicalRosterAmendments(rosterPackageRef.current, amendments);
        if (nextPackage === rosterPackageRef.current) return;
        const updated = await store.update(record.id, { package: nextPackage });
        if (updated === null) return;
        rosterPackageRef.current = nextPackage;
        await onRecordChanged();
      });
      rosterIdentityWrite.current = write.catch(() => undefined);
      await write;
    },
    [onRecordChanged, record.id, store],
  );

  /**
   * The banner strip's contents.
   *
   * The update line goes last because it is the only thing here that is not about this game: every
   * connected alert above it is something the room may have to act on now, and a waiting build is
   * something it can act on when the round is over.
   */
  const news = director?.news;
  const call = director?.call;
  const messages = director?.messages;
  const alerts = useMemo(
    () => [
      ...(live ? runtime.alerts : []),
      ...(messages ?? []),
      ...(news ? [news] : []),
      ...(call ? [call] : []),
      ...(update.available ? [updateDeferredAlert()] : []),
    ],
    [live, runtime.alerts, messages, news, call, update.available],
  );

  return (
    <>
      <ScorerHost
        key={`${record.gameKey}:${correctionRevision}`}
        /*
         * The remount above is deliberate, so the scoresheet must not greet it as a recovery. See
         * the note on `correctionRevision`, and `openingNotice` in `Scorer`. The sentence is the
         * correction's own, so a room that renamed a team is not told its scoring rules changed.
         */
        openingNotice={
          correctionRevision > 0
            ? `${correctionSentence(correctionNotice) || 'The game was corrected'}. Every question has been recalculated.`
            : openingNotice
        }
        gameKey={record.gameKey}
        format={record.package.scorekeeperFormat}
        leftTeam={record.package.left}
        rightTeam={record.package.right}
        tournamentName={record.package.tournament.name}
        roundName={record.package.round.name}
        roomName={record.package.room?.name}
        packetName={record.package.round.packetName}
        operatorName={operatorName}
        gamePackage={record.package}
        stableGameId={record.identity}
        spreadsheetMetadata={{
          recordIdentity: record.identity,
          attempt: record.attempt,
          connected: record.connected,
          createdAt: record.createdAt,
          updatedAt: record.updatedAt,
          completedAt: record.completedAt,
          serverDelivery: record.serverDelivery,
          serverDeliveryDetail: record.serverDeliveryDetail,
          serverDeliveryLedger: record.serverDeliveryLedger,
          qbjDownloadedAt: record.qbjDownloadedAt,
          handoffAcknowledgedAt: record.handoffAcknowledgedAt,
        }}
        procedure={record.package.procedure}
        connection={live ? runtime.connection : RoomConnectionState.Connected}
        /*
         * A game opened from a file, or typed in on this device, has no tournament control behind
         * it — so the one word the header spends on status must not be "Connected". It was never a
         * fact about this game: the value above is a placeholder that exists only because the pill
         * is always rendered, and a green "Connected" over a game whose result has to be carried
         * out on a USB stick is the single most expensive thing this screen could get wrong. The
         * practice screen already says "Practice" here for exactly this reason.
         */
        statusLabel={live ? undefined : (director?.status ?? 'On this device')}
        recordDurablyStored={recordDurablyStored}
        durableSetup={record.setup}
        durableEvents={record.events}
        degradedMessage={live ? runtime.degradedMessage : undefined}
        scoringPath={live ? live.client.baseUrl : undefined}
        onSubmit={submit}
        onCorrectGame={correctGame}
        onLeave={() => void onLeave()}
        onDownload={write}
        onSendFile={director?.onSendFile}
        onGetDirector={director?.onGetDirector}
        onDownloadQbsheetBackup={writeQbsheetBackup}
        onDownloadForm={(game, form) => downloadForm(game, form)}
        onProgress={
          live ? (qbj) => runtime.reportProgress(qbjWithSourceMetadata(qbj, record.package)) : undefined
        }
        onRecoverySnapshot={onRecoverySnapshot}
        onEventsChanged={mirror}
        qbjMeta={{
          round: record.package.round.number,
          location: record.package.room?.name,
          moderator: (record.package as IGameDefinition).officials?.moderator,
          scorekeeper: operatorName?.trim()
            ? undefined
            : (record.package as IGameDefinition).officials?.scorekeeper,
          ...((record.package as IGameDefinition).procedureOverride
            ? {
                notes: procedureOverrideMessage(
                  (record.package as IGameDefinition).procedureOverride?.unsupportedVersion ?? 0,
                ),
              }
            : {}),
        }}
        qbjPlayerIds={(record.package as IGameDefinition).qbjIdentity?.playerIds}
        teamIds={(record.package as IGameDefinition).qbjIdentity?.teamIds}
        onRequestControl={live ? runtime.requestControl : undefined}
        controlRequest={live ? runtime.controlRequest : undefined}
        onRetryControlRequest={live ? runtime.retryControlRequest : undefined}
        onCancelControlRequest={live ? runtime.cancelControlRequest : undefined}
        authoritativeLeftTeam={live ? record.package.left : undefined}
        authoritativeRightTeam={live ? record.package.right : undefined}
        onSyncRosterPlayer={live ? runtime.syncRosterPlayer : undefined}
        onRosterIdentity={live ? onRosterIdentity : undefined}
        onRosterAmendments={live ? onRosterAmendments : undefined}
        onRecoverFromServer={live ? runtime.recoverFromServer : undefined}
        alerts={alerts}
        recovery={{
          serverSnapshotAt: live ? runtime.serverSnapshotAt : undefined,
          snapshotError: live ? runtime.snapshotError : undefined,
          // A file game is not waiting for anything and must never be told a result will be sent.
          automaticDelivery: live !== null && runtime.automaticDelivery,
          tournamentControl: live !== null,
          delivery: downloadedAt ? 'hand-over' : undefined,
        }}
      />
      {repairing && live && repairClient && (
        <RepairConnectionDialog
          client={repairClient}
          roomId={live.identity.roomId}
          roomName={connection?.roomName ?? live.identity.roomId}
          onRepaired={(roomToken) => {
            onConnectionRepaired({ roomToken });
            connectionTimeline.record('room-repaired');
            setRepairing(false);
          }}
          onDisconnect={() => {
            onConnectionLost();
            setRepairing(false);
          }}
          onClose={() => setRepairing(false)}
        />
      )}
    </>
  );
}

/**
 * Pair this room again without leaving the game.
 *
 * The room is named and fixed: a repair is not an opportunity to move this Chromebook to a
 * different room mid-game, and a picker here would make that a one-tap mistake. Only the code is
 * asked for, because only the code is what expired.
 */
function RepairConnectionDialog(props: {
  client: QbtcpClient;
  roomId: string;
  roomName: string;
  onRepaired: (roomToken: string) => void;
  onDisconnect: () => void;
  onClose: () => void;
}) {
  const { client, roomId, roomName, onRepaired, onDisconnect, onClose } = props;
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const codeField = useRef<HTMLInputElement>(null);

  /**
   * Start in the field this dialog exists for.
   *
   * Here rather than through React's `autoFocus`, and the ordering is the reason. `autoFocus` moves
   * focus during the commit, before the shell it is inside has opened itself; the shell's own effect
   * then calls `showModal`, which re-runs the platform's focusing steps and lands on the first
   * control it finds, which is Close. Effects run children first, so the shell is already open by
   * the time this runs and this is the last word. Opening a dialog only to make somebody find its
   * one input is a step in the middle of a round that buys nothing.
   */
  useEffect(() => {
    codeField.current?.focus();
  }, []);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    const joined = await client.join(code.trim(), roomId);
    setBusy(false);
    if (!joined.ok) {
      setError(joined.error);
      return;
    }
    onRepaired(joined.value.accessToken);
  };

  return (
    // The same shell every other dialog over this scoresheet uses, which is where Escape, the focus
    // trap and the inertness of the page behind come from. A hand-rolled box claiming `aria-modal`
    // would have none of the three, and this one asks a scorekeeper to type — with a game live
    // behind it — so Tab reaching the tossup buttons is a real way to lose a question.
    <ScorerDialog title={`Repair the connection for ${roomName}`} onClose={onClose}>
      <p className="scorer-dialog-note">
        Tournament control no longer recognizes this room. Ask for this room&apos;s pairing code and enter it
        here. You can keep scoring.
      </p>
      <form className="connect-form" onSubmit={(event) => void submit(event)}>
        <label className="shell-label" htmlFor="repair-code">
          Pairing code
        </label>
        <input
          id="repair-code"
          className="shell-input"
          type="text"
          inputMode="numeric"
          autoComplete="off"
          ref={codeField}
          value={code}
          onChange={(event) => setCode(event.target.value)}
        />
        <button type="submit" className="shell-button is-primary" disabled={busy || code.trim() === ''}>
          {busy ? 'Pairing…' : 'Pair this room again'}
        </button>
      </form>
      {error !== '' && (
        <p className="scorer-problem" role="alert">
          {error}
        </p>
      )}
      <button type="button" className="scorer-choice" onClick={onDisconnect}>
        Finish this game offline
      </button>
    </ScorerDialog>
  );
}
