/**
 * A deliberately separate, low-level recovery screen.
 *
 * This module is loaded only after `?recovery=1` is seen by the bootstrap. It does not import the
 * normal App, Welcome screen, scorer, connected runtime, or application chrome. Its inspection is
 * read-only; any file, restore, or folder action is explicit, and restore always creates a separate attempt.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import BrandLogo from '../BrandLogo';
import { isActive } from '../game/GameStore';
import type { IStoredGameRecord } from '../game/GameStore';
import { downloadFile } from '../integrations/file/QbjDownload';
import { ExternalBackupTarget } from '../recovery/ExternalBackup';
import type { IQbsheetBackup } from '../scorer/QBSheetBackup';
import { journalFileContents, journalFileName } from './RecoveryJournal';
import {
  formatRecoveryAge,
  loadRecoverySources,
  maxQbsheetBackupBytes,
  parseRecoveryFileText,
  recoverySourceLabel,
  recoveryStatusLabel,
  restoreBackupAsSeparateAttempt,
} from './RecoveryModeSupport';
import type { IRecoveryGameStatus, IRecoverySnapshot, RestoreBackupResult } from './RecoveryModeSupport';
import { normalModeHref } from './recoveryModeRequest';
import './recovery.css';

type RawFileState = 'idle' | 'saved' | 'empty' | 'failed';

export interface IRecoveryModeProps {
  /** Test seam and host integration seam; the default only changes the URL after a button press. */
  onResume?: (record: IStoredGameRecord) => void;
  onLeave?: () => void;
  /** Test seam for the existing exact backup import path. */
  onRestoreBackup?: (
    backup: Parameters<typeof restoreBackupAsSeparateAttempt>[0],
    store: IRecoverySnapshot['store'],
    now: Date,
  ) => Promise<RestoreBackupResult>;
  /** Test seam for a browser download, matching the existing download helper's contract. */
  write?: (contents: string, fileName: string) => boolean;
  /** Test seam for source loading; no picker or permission request is part of startup. */
  loadSources?: () => Promise<IRecoverySnapshot>;
  now?: () => Date;
}

function currentTime(now: (() => Date) | undefined): Date {
  try {
    return now ? now() : new Date();
  } catch {
    return new Date();
  }
}

function defaultResume(record: IStoredGameRecord): void {
  if (typeof window !== 'undefined') window.location.assign(normalModeHref(window.location));
  void record;
}

/** "Saved just now · through tossup 14", or what is wrong with the copy. */
function sourceSummary(source: IRecoveryGameStatus['sources'][number], at: Date): string {
  const age = formatRecoveryAge(source.updatedAt, at);
  const details = [
    source.status === 'valid' ? '' : recoveryStatusLabel(source.status),
    age === '' ? '' : age.charAt(0).toUpperCase() + age.slice(1),
    source.latestQuestion === undefined ? '' : `through tossup ${source.latestQuestion}`,
  ].filter((value) => value !== '');
  return details.join(' · ') || 'Readable';
}

function restoreLabel(result: Extract<RestoreBackupResult, { ok: true }>): string {
  if (result.restoringAlongsideActive) {
    return 'Restored as a separate attempt. The unfinished copy was not changed, so check which one is current before scoring.';
  }
  if (result.skippedOccupiedSlot) {
    return 'Restored as a separate attempt. An unreadable record was left as it was.';
  }
  return result.journalSaved
    ? 'Restored as a separate attempt.'
    : 'Restored, but its recovery journal could not be saved.';
}

function GameSources(props: {
  game: IRecoveryGameStatus;
  index: number;
  inspectedAt: Date;
  onResume: (record: IStoredGameRecord) => void;
  onSelectBackup: (backup: IQbsheetBackup, label: string) => void;
}) {
  const { game, index, inspectedAt, onResume, onSelectBackup } = props;
  const resumable =
    game.record !== undefined &&
    isActive(game.record) &&
    (game.resumeSource === 'journal' || game.resumeSource === 'durable');
  const restorable = game.sources.filter(
    (source) =>
      source.status === 'valid' &&
      source.backup !== undefined &&
      (source.kind === 'checkpoint' || source.kind === 'external'),
  );
  // The copy Resume would open, or failing that the first one that can be read.
  const best =
    game.sources.find((source) => source.kind === game.resumeSource && source.status === 'valid') ??
    game.sources.find((source) => source.status === 'valid');
  const copies = game.sources.filter((source) => source.status !== 'missing');
  return (
    <article className="recovery-game" aria-labelledby={`recovery-game-${index}`}>
      <div className="recovery-game-heading">
        <div>
          <h3 id={`recovery-game-${index}`}>{game.matchup}</h3>
          <p>{game.label}</p>
          {best && <p>{sourceSummary(best, inspectedAt)}</p>}
        </div>
        {resumable && (
          <button type="button" className="shell-button is-primary" onClick={() => onResume(game.record!)}>
            Resume
          </button>
        )}
      </div>
      {!resumable && game.record === undefined && restorable.length === 0 && (
        <p className="recovery-hint">
          This game cannot be opened here. Save the raw recovery file and give it to the director.
        </p>
      )}
      {/* Open from the start where restoring one of these copies is the only way forward. */}
      <details className="recovery-copies" open={game.record === undefined && restorable.length > 0}>
        <summary>{copies.length === 1 ? '1 saved copy' : `${copies.length} saved copies`}</summary>
        <dl className="recovery-sources">
          {copies.map((source) => (
            <div key={source.id ?? source.kind}>
              <dt>{source.label}</dt>
              <dd>
                <span className={`recovery-status is-${source.status}`}>
                  {sourceSummary(source, inspectedAt)}
                </span>
                {restorable.includes(source) && (
                  <button
                    type="button"
                    className="recovery-source-action"
                    onClick={() => onSelectBackup(source.backup!, source.label)}
                  >
                    Restore this copy
                  </button>
                )}
              </dd>
            </div>
          ))}
        </dl>
      </details>
    </article>
  );
}

export default function RecoveryMode(props: IRecoveryModeProps = {}) {
  const [snapshot, setSnapshot] = useState<IRecoverySnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [rawFile, setRawFile] = useState<RawFileState>('idle');
  const [fileError, setFileError] = useState('');
  const [pendingBackup, setPendingBackup] = useState<
    Parameters<typeof restoreBackupAsSeparateAttempt>[0] | null
  >(null);
  const [pendingBackupName, setPendingBackupName] = useState('');
  const [restoreBusy, setRestoreBusy] = useState(false);
  const [restoreNotice, setRestoreNotice] = useState('');
  const [externalBusy, setExternalBusy] = useState(false);
  const [externalNotice, setExternalNotice] = useState('');
  const fileInput = useRef<HTMLInputElement | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const loaded = await (
        props.loadSources ?? (() => loadRecoverySources({ now: currentTime(props.now) }))
      )();
      setSnapshot(loaded);
    } catch {
      setLoadError('QBSheet could not read the saved games. Reload the page to try again.');
      setSnapshot(null);
    } finally {
      setLoading(false);
    }
  }, [props.loadSources, props.now]);

  useEffect(() => {
    // Start on the next microtask so the effect is only the bridge to the async source read, not a
    // synchronous state cascade during React's commit.
    void Promise.resolve().then(() => load());
  }, [load]);

  const saveRawJournal = () => {
    const journals = snapshot?.journals ?? {};
    if (Object.keys(journals).length === 0) {
      setRawFile('empty');
      return;
    }
    const now = currentTime(props.now);
    const write = props.write ?? ((contents: string, fileName: string) => downloadFile(contents, fileName));
    setRawFile(write(journalFileContents(journals, now), journalFileName(now)) ? 'saved' : 'failed');
  };

  const readBackupFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    input.value = '';
    setFileError('');
    setPendingBackup(null);
    setPendingBackupName('');
    if (!file) return;
    if (file.size > maxQbsheetBackupBytes) {
      setFileError('That QBSheet backup is larger than this recovery screen will safely open.');
      return;
    }
    try {
      const parsed = parseRecoveryFileText(await file.text());
      if (!parsed.ok) {
        setFileError(parsed.errors[0] ?? 'That file is not a readable QBSheet backup.');
        return;
      }
      setPendingBackup(parsed.backup);
      setPendingBackupName(file.name);
    } catch {
      setFileError('QBSheet could not read that backup file. Nothing on this device was changed.');
    }
  };

  const restoreBackup = async () => {
    if (!pendingBackup || !snapshot || restoreBusy) return;
    setRestoreBusy(true);
    setRestoreNotice('');
    try {
      const result = props.onRestoreBackup
        ? await props.onRestoreBackup(pendingBackup, snapshot.store, currentTime(props.now))
        : await restoreBackupAsSeparateAttempt(pendingBackup, snapshot.store, currentTime(props.now));
      if (result.ok) {
        setRestoreNotice(restoreLabel(result));
        setPendingBackup(null);
        setPendingBackupName('');
        await load();
      } else {
        setRestoreNotice(result.message);
      }
    } catch {
      setRestoreNotice('That copy could not be restored. Nothing on this device was changed.');
    } finally {
      setRestoreBusy(false);
    }
  };

  const manageExternalBackup = async () => {
    if (!snapshot?.recoveryStore || externalBusy) return;
    setExternalBusy(true);
    setExternalNotice('');
    try {
      const target = new ExternalBackupTarget(snapshot.recoveryStore);
      const state = snapshot.externalBackup?.state;
      const result =
        state === 'needs-permission' || state === 'folder-unavailable'
          ? await target.reconnectFromUserGesture()
          : await target.setupFromUserGesture();
      setExternalNotice(
        result.ok
          ? 'External backup folder updated. Existing backup files were not deleted.'
          : result.cancelled
            ? 'Folder selection was cancelled. Local protection is still active.'
            : 'QBSheet could not update that folder. Existing backup files were not deleted.',
      );
      await load();
    } catch {
      setExternalNotice('QBSheet could not update that folder. Existing backup files were not deleted.');
    } finally {
      setExternalBusy(false);
    }
  };

  const resume = props.onResume ?? defaultResume;
  const leave =
    props.onLeave ??
    (() => {
      if (typeof window !== 'undefined') window.location.assign(normalModeHref(window.location));
    });
  const inspectedAt = snapshot?.inspectedAt ?? currentTime(props.now);
  const selectSourceBackup = (backup: IQbsheetBackup, label: string) => {
    setFileError('');
    setRestoreNotice('');
    setPendingBackup(backup);
    setPendingBackupName(label);
  };

  return (
    <main className="shell recovery-screen" aria-labelledby="recovery-title">
      <header className="shell-header recovery-header">
        <div className="recovery-brand">
          <BrandLogo className="shell-brand-logo" />
        </div>
        <h1 id="recovery-title" className="shell-title recovery-title">
          Recovery Mode
        </h1>
        <p className="shell-subtitle recovery-intro">Nothing is changed or deleted unless you choose to.</p>
      </header>

      {loading && (
        <p className="recovery-panel" role="status">
          Looking for saved games…
        </p>
      )}
      {loadError !== '' && (
        <p className="recovery-panel is-warning" role="alert">
          {loadError}
        </p>
      )}

      {snapshot && (
        <>
          <section className="shell-section recovery-section" aria-labelledby="recovery-status-title">
            <h2 id="recovery-status-title" className="shell-heading">
              Saved games
            </h2>

            {snapshot.journalUnavailable && (
              <p className="recovery-inline-warning" role="alert">
                The scoring journal could not be read. It was not changed.
              </p>
            )}
            {!snapshot.durable && (
              <p className="recovery-inline-warning" role="alert">
                This browser cannot open its saved games. Do not close a game until it is saved somewhere
                else.
              </p>
            )}
            {snapshot.storageDegraded && snapshot.storageError && (
              <p className="recovery-inline-warning" role="alert">
                {snapshot.storageError}
              </p>
            )}
            {snapshot.unreadableCount > 0 && (
              <p className="recovery-inline-warning" role="alert">
                {snapshot.unreadableCount === 1
                  ? 'One saved game is'
                  : `${snapshot.unreadableCount} saved games are`}{' '}
                in a format this version cannot read. Nothing was overwritten.
              </p>
            )}

            {snapshot.games.length === 0 ? (
              <p className="recovery-empty">No saved games were found.</p>
            ) : (
              <div className="recovery-game-list">
                {snapshot.games.map((game, index) => (
                  <GameSources
                    key={game.key}
                    game={game}
                    index={index}
                    inspectedAt={inspectedAt}
                    onResume={resume}
                    onSelectBackup={selectSourceBackup}
                  />
                ))}
              </div>
            )}
          </section>

          <section className="shell-section recovery-section" aria-label="Files and backups">
            <div className="recovery-actions">
              <button type="button" className="shell-button" onClick={saveRawJournal}>
                Save raw recovery file
              </button>
              <button type="button" className="shell-button" onClick={() => fileInput.current?.click()}>
                Open QBSheet backup…
              </button>
              <input
                ref={fileInput}
                className="recovery-file-input"
                type="file"
                accept=".qbsheet,application/json"
                aria-label="Open QBSheet backup file"
                onChange={(event) => void readBackupFile(event)}
              />
            </div>

            {rawFile !== 'idle' && (
              <p className="recovery-note" role="status">
                {rawFile === 'saved' && 'The raw recovery file was sent to your downloads.'}
                {rawFile === 'empty' && 'There is nothing to save.'}
                {rawFile === 'failed' && 'This browser refused the download.'}
              </p>
            )}

            {fileError !== '' && (
              <p className="recovery-inline-warning" role="alert">
                {fileError}
              </p>
            )}
            {pendingBackup && (
              <div className="recovery-backup-preview" role="status">
                <h3>Ready to restore</h3>
                <p>
                  {pendingBackupName || 'QBSheet backup'} · {pendingBackup.package.left.name} vs{' '}
                  {pendingBackup.package.right.name} · {pendingBackup.events.length} event
                  {pendingBackup.events.length === 1 ? '' : 's'}
                </p>
                <button
                  type="button"
                  className="shell-button is-primary"
                  onClick={() => void restoreBackup()}
                  disabled={restoreBusy}
                >
                  {restoreBusy ? 'Restoring…' : 'Restore as a separate attempt'}
                </button>
              </div>
            )}
            {restoreNotice !== '' && (
              <p className="recovery-note" role="status">
                {restoreNotice}
              </p>
            )}

            {snapshot.externalBackup && snapshot.externalBackup.state !== 'unsupported' && (
              <div className="recovery-external-status">
                <p>
                  <strong>External backup:</strong>{' '}
                  {snapshot.externalBackup.state === 'ready'
                    ? `${snapshot.externalBackup.directoryName ?? 'Connected folder'}${
                        snapshot.externalBackup.lastSuccessfulWriteAt
                          ? ` · ${formatRecoveryAge(snapshot.externalBackup.lastSuccessfulWriteAt, inspectedAt)}`
                          : ''
                      }`
                    : snapshot.externalBackup.state === 'not-configured'
                      ? 'Not configured'
                      : recoveryStatusLabel(snapshot.externalBackup.state)}
                </p>
                {(snapshot.externalBackup.state === 'not-configured' ||
                  snapshot.externalBackup.state === 'ready' ||
                  snapshot.externalBackup.state === 'needs-permission' ||
                  snapshot.externalBackup.state === 'folder-unavailable' ||
                  snapshot.externalBackup.state === 'backup-failed') && (
                  <button
                    type="button"
                    className="shell-button"
                    onClick={() => void manageExternalBackup()}
                    disabled={externalBusy}
                  >
                    {externalBusy
                      ? 'Updating…'
                      : snapshot.externalBackup.state === 'not-configured'
                        ? 'Set up external backup…'
                        : snapshot.externalBackup.state === 'needs-permission' ||
                            snapshot.externalBackup.state === 'folder-unavailable'
                          ? 'Reconnect external folder…'
                          : 'Manage external folder…'}
                  </button>
                )}
                {externalNotice !== '' && (
                  <p className="recovery-note" role="status">
                    {externalNotice}
                  </p>
                )}
              </div>
            )}
          </section>
        </>
      )}

      <footer className="recovery-footer">
        <button type="button" className="shell-button" onClick={leave}>
          Return to QBSheet
        </button>
      </footer>
    </main>
  );
}

export { recoverySourceLabel };
