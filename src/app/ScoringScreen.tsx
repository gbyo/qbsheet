/**
 * The scoresheet, wired to this device and, for a game Director sent, to the director's room.
 *
 * # What this file is allowed to decide
 *
 * Which callbacks the scorer gets. Nothing else. It does not decide what a tossup is worth, when a
 * lineup may change, or whether a game is over; all of that is `deriveGame` and the format. And it
 * does not decide whether the scoresheet is on screen: the only transition out of here is a
 * scorekeeper submitting a finished game, and even that happens only once the result is durably
 * recorded locally.
 *
 * # The order of a submission
 *
 *   1. Build the portable result and durably write it to the local record, with the completion time.
 *   2. If that write failed or storage is not durable, say so and stay. Nothing else happens.
 *   3. Only then, for a game Director sent, queue it for delivery.
 *   4. Move to the completion screen, which asks for the backup.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ScorerHost from '../scorer/ScorerHost';
import { useDurableRecordFlag } from '../scorer/useDurableRecordFlag';
import { IScorerSubmitResult } from '../scorer/Scorer';
import { IStoredGameRecord, GameStore } from '../game/GameStore';
import { ScoreEvent } from '../scoring/ScoreEvents';
import { IGameSetup } from '../scoring/deriveGame';
import { portableQbj } from '../game/PortableQbj';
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
import type { GameWriter } from '../director-link/GameWriter';
import type { IScorerAlert } from '../scorer/ConnectionStatus';
import { useAppUpdate } from '../pwa/useAppUpdate';
import { updateDeferredAlert } from '../pwa/UpdateNotice';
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

/** The package's roster shape, rebuilt from the names a correction settled on. */
function rosterFrom(team: { players: string[] }): { name: string }[] {
  return team.players.map((name) => ({ name }));
}

export default function ScoringScreen(props: {
  record: IStoredGameRecord;
  store: GameStore;
  durable: boolean;
  /** Optional device identity included in the portable result. */
  operatorName?: string;
  /** True when the record store is currently healthy as well as backed by IndexedDB. */
  storageDegraded?: boolean;
  onComplete: (recordId: string) => void | Promise<void>;
  /** Queue exact recovery snapshots without blocking scoring. */
  onRecoverySnapshot?: (backup: IQbsheetBackup) => void;
  /** Re-read the stored record, after something outside the scorer's own event history changed it. */
  onRecordChanged: () => void | Promise<void>;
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
    durable,
    operatorName,
    storageDegraded = false,
    onComplete,
    onRecoverySnapshot,
    onRecordChanged,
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
   * player who is on no roster. Remounting the scorer makes it re-read both from the journal in one pass, which is the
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
  const update = useAppUpdate();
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

      if (director) {
        const score = scoreFromQbj(portable);
        // Saved for sending is enough. The room screen says when Director has it.
        if (score) await director.writer.final(portable, [score.left, score.right]).catch(() => {});
      }

      await onComplete(record.id);
      return { ok: true, message: 'The result is saved on this device.', durablySaved: true };
    },
    [record.id, record.package, store, onComplete, setRecordDurablyStored, director],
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
   * The banner strip's contents.
   *
   * The update line goes last because it is the only thing here that is not about this game: it is
   * something the room can act on when the round is over.
   */
  const news = director?.news;
  const call = director?.call;
  const messages = director?.messages;
  const alerts = useMemo(
    () => [
      ...(messages ?? []),
      ...(news ? [news] : []),
      ...(call ? [call] : []),
      ...(update.available ? [updateDeferredAlert()] : []),
    ],
    [messages, news, call, update.available],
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
        statusLabel={director?.status}
        recordDurablyStored={recordDurablyStored}
        durableSetup={record.setup}
        durableEvents={record.events}
        onSubmit={submit}
        onCorrectGame={correctGame}
        onLeave={() => void onLeave()}
        onDownload={write}
        onSendFile={director?.onSendFile}
        onGetDirector={director?.onGetDirector}
        onDownloadQbsheetBackup={writeQbsheetBackup}
        onDownloadForm={(game, form) => downloadForm(game, form)}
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
        alerts={alerts}
        recovery={{ delivery: downloadedAt ? 'hand-over' : undefined }}
      />
    </>
  );
}
