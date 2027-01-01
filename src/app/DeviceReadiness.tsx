import { useCallback, useEffect, useMemo, useState } from 'react';
import { buildLabel } from '../pwa/BuildVersion';
import { IWorkerBuild, serviceWorkerBuild } from '../pwa/AppUpdate';
import { useAppUpdate } from '../pwa/useAppUpdate';
import { IUnreadableRecord } from '../game/GameRecordUpgrade';
import ControlIcon, { ControlIconName } from '../scorer/ControlIcon';
import { DiagnosticsOutcome, downloadDiagnostics } from './Diagnostics';

type CheckState = 'pass' | 'warn' | 'fail' | 'info';
type CheckKind = 'required' | 'recommended';

type ServiceWorkerState = 'unsupported' | 'missing' | 'registered' | 'controlled';
type DownloadState = 'untested' | 'waiting' | 'passed' | 'failed';

/** The optional external layer is deliberately separate from the local protections below it. */
export type ExternalBackupState =
  'unsupported' | 'not-configured' | 'ready' | 'needs-permission' | 'folder-unavailable' | 'failed';

export type LocalCheckpointState = 'protected' | 'degraded' | 'unavailable' | 'unknown';
export type RecoveryTimestamp = string | number;

export interface IExternalBackupStatus {
  state: ExternalBackupState;
  /** A display name only, never an absolute path. */
  folderName?: string;
  lastSavedAt?: RecoveryTimestamp;
  /** A safe, human-facing explanation supplied by the isolated recovery core. */
  message?: string;
}

export interface ILocalCheckpointStatus {
  state: LocalCheckpointState;
  /** Optional detail from the checkpoint store; no game contents or credentials belong here. */
  message?: string;
  lastSavedAt?: RecoveryTimestamp;
}

export type RecoveryActionResult = void | { ok?: true; message?: string } | { ok: false; message: string };

/**
 * Actions are injected by the recovery core so the UI does not own persistence or browser handles.
 * A setup/reconnect implementation must call showDirectoryPicker/requestPermission synchronously
 * from the action's user gesture; this component never calls either API while inspecting readiness.
 */
export type RecoveryAction = () => RecoveryActionResult | Promise<RecoveryActionResult>;

export interface IRecoveryUi {
  /** Status must be safe to read without querying or requesting browser permission. */
  externalBackup?: IExternalBackupStatus;
  localCheckpoints?: ILocalCheckpointStatus;
  onSetupExternalBackup?: RecoveryAction;
  onManageExternalBackup?: RecoveryAction;
  onReconnectExternalBackup?: RecoveryAction;
  /** Removes QBSheet's remembered configuration only; it must never delete user files. */
  onRemoveExternalBackup?: RecoveryAction;
  /** Optional status refresh, used only after an explicit recovery action. */
  onRefreshRecoveryStatus?: () => void | Promise<void>;
  /** Lets the host enter a fuller, safe Recovery Mode without mounting the scorer. */
  onViewRecoveryStatus?: () => void;
}

interface IExternalBackupBrowser {
  showDirectoryPicker?: unknown;
}

/** Feature detection only. In particular, this never calls a picker or touches permission state. */
export function supportsExternalBackup(
  browser: IExternalBackupBrowser | undefined = typeof window === 'undefined'
    ? undefined
    : (window as unknown as IExternalBackupBrowser),
): boolean {
  try {
    return typeof browser?.showDirectoryPicker === 'function';
  } catch {
    return false;
  }
}

/**
 * Resolve a status for the current browser without turning an absent integration into a false claim.
 * An injected status comes from the recovery core and is preserved; otherwise feature detection is
 * enough to distinguish an optional unsupported layer from one that simply has not been configured.
 */
export function effectiveExternalBackupStatus(
  supported: boolean,
  status?: IExternalBackupStatus,
): IExternalBackupStatus {
  return status ?? (supported ? { state: 'not-configured' } : { state: 'unsupported' });
}

export function safeRecoveryFolderName(folderName?: string): string {
  if (!folderName) return 'External backup folder';
  const leaf = folderName
    .replaceAll('\\', '/')
    .split('/')
    .pop()
    ?.split('')
    .filter((character) => {
      const code = character.charCodeAt(0);
      return code > 31 && code !== 127;
    })
    .join('')
    .trim();
  if (!leaf || leaf === '.' || leaf === '..') return 'External backup folder';
  return leaf.slice(0, 96);
}

export function recoverySavedAtLabel(timestamp?: RecoveryTimestamp, now = Date.now()): string {
  if (timestamp === undefined) return 'Not saved yet';
  const parsed = typeof timestamp === 'number' ? timestamp : Date.parse(timestamp);
  if (!Number.isFinite(parsed)) return 'Saved recently';
  const age = Math.max(0, now - parsed);
  if (age < 60_000) return 'Saved just now';
  if (age < 3_600_000) {
    const minutes = Math.floor(age / 60_000);
    return `Saved ${minutes} ${minutes === 1 ? 'minute' : 'minutes'} ago`;
  }
  if (age < 86_400_000) {
    const hours = Math.floor(age / 3_600_000);
    return `Saved ${hours} ${hours === 1 ? 'hour' : 'hours'} ago`;
  }
  return `Saved ${new Date(parsed).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`;
}

export function externalBackupStateLabel(state: ExternalBackupState): string {
  switch (state) {
    case 'unsupported':
      return 'Unsupported by this browser';
    case 'not-configured':
      return 'Not configured';
    case 'ready':
      return 'Ready';
    case 'needs-permission':
      return 'Needs permission';
    case 'folder-unavailable':
      return 'Folder unavailable';
    case 'failed':
      return 'Backup failed';
  }
}

export function externalBackupActionLabel(state: ExternalBackupState): string | null {
  switch (state) {
    case 'not-configured':
      return 'Set up external backup…';
    case 'ready':
      return 'Manage external backup…';
    case 'needs-permission':
      return 'Reconnect external backup';
    case 'folder-unavailable':
      return 'Reconnect folder';
    case 'failed':
      return 'Repair external backup';
    case 'unsupported':
      return null;
  }
}

export function localCheckpointStateLabel(state: LocalCheckpointState): string {
  switch (state) {
    case 'protected':
      return 'Protected';
    case 'degraded':
      return 'Degraded';
    case 'unavailable':
      return 'Unavailable';
    case 'unknown':
      return 'Status unavailable';
  }
}

interface IReadinessSnapshot {
  localStorage: boolean;
  localCheckpoints: ILocalCheckpointStatus;
  externalBackup: IExternalBackupStatus;
  serviceWorker: ServiceWorkerState;
  installed: boolean;
  secureContext: boolean;
  broadcastChannel: boolean;
  persistentStorage: boolean | null;
  storageUsage?: number;
  storageQuota?: number;
  online: boolean;
  probeFailures: string[];
}

interface IReadinessCheck {
  id: string;
  title: string;
  detail: string;
  state: CheckState;
  kind: CheckKind;
  /** A passing check is one line unless its detail says something the title does not. */
  showWhenPassing?: boolean;
}

function localStorageWorks(): boolean {
  const key = '__qbsheet_readiness__';
  try {
    window.localStorage.setItem(key, 'ok');
    const value = window.localStorage.getItem(key);
    window.localStorage.removeItem(key);
    return value === 'ok';
  } catch {
    return false;
  }
}

function installedAsApp(): boolean {
  const iosNavigator = navigator as Navigator & { standalone?: boolean };
  // Guarded rather than called, because this runs inside the check sweep and a browser without
  // `matchMedia` would throw out of it — which used to leave the whole screen saying "Checking this
  // device…" with no way to retry. "Not installed" is the right answer for a browser that cannot say.
  const standalone =
    typeof window.matchMedia === 'function' && window.matchMedia('(display-mode: standalone)').matches;
  return standalone || iosNavigator.standalone === true;
}

async function serviceWorkerState(): Promise<ServiceWorkerState> {
  if (!('serviceWorker' in navigator)) return 'unsupported';
  if (navigator.serviceWorker.controller) return 'controlled';
  try {
    return (await navigator.serviceWorker.getRegistration()) ? 'registered' : 'missing';
  } catch {
    return 'missing';
  }
}

const stateIcons: Record<CheckState, ControlIconName> = {
  pass: 'check',
  warn: 'issue',
  fail: 'failed',
  info: 'details',
};

/** Said aloud in place of the icon, which is the only thing on screen that marks a passing check. */
const stateNames: Record<CheckState, string> = {
  pass: 'Passed',
  warn: 'Warning',
  fail: 'Failed',
  info: 'Note',
};

interface IOptionalPersistenceStorage {
  persist?: () => Promise<boolean>;
}

function persistenceStorage(): IOptionalPersistenceStorage | undefined {
  return (navigator as unknown as { storage?: IOptionalPersistenceStorage }).storage;
}

export default function DeviceReadiness(props: {
  durable: boolean;
  /** How many games are on this device, and what this build could not read. */
  games?: { saved: number; unfinished: number; unreadable: IUnreadableRecord[] };
  /** Read-only recovery status plus explicit-user-action callbacks from the recovery core. */
  recovery?: IRecoveryUi;
  onBack: () => void;
}) {
  const { durable, games, recovery, onBack } = props;
  const [snapshot, setSnapshot] = useState<IReadinessSnapshot | null>(null);
  const [checking, setChecking] = useState(false);
  const [requestingPersistence, setRequestingPersistence] = useState(false);
  const [recoveryAction, setRecoveryAction] = useState<string | null>(null);
  const [recoveryActionMessage, setRecoveryActionMessage] = useState<{
    kind: 'pass' | 'fail';
    text: string;
  } | null>(null);
  const [downloadState, setDownloadState] = useState<DownloadState>('untested');
  const [workerBuild, setWorkerBuild] = useState<IWorkerBuild | null>(null);
  const [diagnostics, setDiagnostics] = useState<DiagnosticsOutcome | null>(null);
  const update = useAppUpdate();
  const externalBackupSupported = supportsExternalBackup();
  const externalBackupStatus = useMemo(
    () => effectiveExternalBackupStatus(externalBackupSupported, recovery?.externalBackup),
    [externalBackupSupported, recovery?.externalBackup],
  );
  const localCheckpointStatus = useMemo(
    () =>
      recovery?.localCheckpoints ?? {
        state: 'unknown' as const,
        message: 'Checkpoint status is not available. Games are still saved on this device.',
      },
    [recovery?.localCheckpoints],
  );

  // `navigator.onLine` is only a snapshot. Keep the readiness result honest while the page remains
  // open, because an offline transition is exactly when somebody is deciding whether file scoring
  // is still available.
  useEffect(() => {
    const syncNetwork = () => {
      setSnapshot((current) => (current ? { ...current, online: navigator.onLine } : current));
    };
    window.addEventListener('online', syncNetwork);
    window.addEventListener('offline', syncNetwork);
    return () => {
      window.removeEventListener('online', syncNetwork);
      window.removeEventListener('offline', syncNetwork);
    };
  }, []);

  const runChecks = useCallback(async () => {
    setChecking(true);
    let persistentStorage: boolean | null = null;
    let storageUsage: number | undefined;
    let storageQuota: number | undefined;

    if (navigator.storage?.persisted) {
      try {
        persistentStorage = await navigator.storage.persisted();
      } catch {
        persistentStorage = false;
      }
    }
    if (navigator.storage?.estimate) {
      try {
        const estimate = await navigator.storage.estimate();
        storageUsage = estimate.usage;
        storageQuota = estimate.quota;
      } catch {
        // Quota is informational only.
      }
    }

    try {
      const [workerResult, buildResult] = await Promise.allSettled([
        serviceWorkerState(),
        // Asks the worker actually serving this page what it is. A page running new code off the network
        // while an old worker still owns the cache is a real state and this is the only way to see it.
        serviceWorkerBuild(),
      ]);
      const worker = workerResult.status === 'fulfilled' ? workerResult.value : 'missing';
      const reportedBuild = buildResult.status === 'fulfilled' ? buildResult.value : null;
      const probeFailures = [
        ...(workerResult.status === 'rejected' ? ['offline app status'] : []),
        ...(buildResult.status === 'rejected' ? ['offline worker build'] : []),
      ];
      setWorkerBuild(reportedBuild);
      setSnapshot({
        localStorage: localStorageWorks(),
        localCheckpoints: localCheckpointStatus,
        externalBackup: externalBackupStatus,
        serviceWorker: worker,
        installed: installedAsApp(),
        secureContext: window.isSecureContext,
        broadcastChannel: typeof BroadcastChannel !== 'undefined',
        persistentStorage,
        storageUsage,
        storageQuota,
        online: navigator.onLine,
        probeFailures,
      });
    } finally {
      // Always, even if one of the probes above threw. This screen exists to be used on a locked-down
      // browser that is behaving unexpectedly, which is exactly where a probe is most likely to throw —
      // and a readiness screen stuck on "Checking this device…" with its retry button disabled is the
      // least helpful thing it could possibly do.
      setChecking(false);
    }
  }, [externalBackupStatus, localCheckpointStatus]);

  // Started by the effect, not performed in it. The probes are asynchronous and report as they
  // finish; the spinner they raise belongs to that work rather than to this commit.
  useEffect(() => {
    void (async () => {
      await runChecks();
    })();
  }, [runChecks]);

  const requestPersistence = async () => {
    const storage = persistenceStorage();
    if (typeof storage?.persist !== 'function') return;
    setRequestingPersistence(true);
    try {
      await storage.persist();
    } finally {
      setRequestingPersistence(false);
      await runChecks();
    }
  };

  const runRecoveryAction = async (
    name: string,
    action: RecoveryAction | undefined,
    successMessage: string,
  ) => {
    if (!action) return;
    setRecoveryAction(name);
    setRecoveryActionMessage(null);
    try {
      // Calling the injected action before the first await preserves the browser's user-activation
      // window for a picker or permission request. No recovery action is called by runChecks/effects.
      const resolved = await action();
      if (resolved && 'ok' in resolved && resolved.ok === false) {
        setRecoveryActionMessage({ kind: 'fail', text: resolved.message });
        return;
      }
      if (recovery?.onRefreshRecoveryStatus) await recovery.onRefreshRecoveryStatus();
      setRecoveryActionMessage({
        kind: 'pass',
        text: resolved?.message ?? successMessage,
      });
      await runChecks();
    } catch {
      setRecoveryActionMessage({
        kind: 'fail',
        text: 'QBSheet could not update external backup settings. Local protection is still active.',
      });
    } finally {
      setRecoveryAction(null);
    }
  };

  const startDownloadTest = () => {
    const blob = new Blob(['QBSheet download readiness test\n'], { type: 'text/plain' });
    const href = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = href;
    anchor.download = 'qbsheet-download-test.txt';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(href), 0);
    setDownloadState('waiting');
  };

  const checks = useMemo<IReadinessCheck[]>(() => {
    if (!snapshot) return [];

    const workerCheck: IReadinessCheck = {
      id: 'offline',
      title: 'Offline use',
      detail:
        snapshot.serviceWorker === 'controlled'
          ? 'QBSheet opens without a connection.'
          : snapshot.serviceWorker === 'registered'
            ? 'Reload this page once to finish offline setup.'
            : snapshot.serviceWorker === 'unsupported'
              ? 'This browser can’t open QBSheet offline.'
              : 'Not set up yet. Reload this page while online.',
      state: snapshot.serviceWorker === 'controlled' ? 'pass' : 'warn',
      kind: 'recommended',
    };

    const downloadCheck: IReadinessCheck = {
      id: 'downloads',
      title: 'Backup downloads',
      detail:
        downloadState === 'passed'
          ? 'The test file downloaded.'
          : downloadState === 'failed'
            ? 'The test file didn’t download. Allow downloads for this site in your browser.'
            : 'Not tested yet.',
      state: downloadState === 'passed' ? 'pass' : downloadState === 'failed' ? 'fail' : 'info',
      kind: 'required',
    };

    const probeFailureCheck: IReadinessCheck[] =
      snapshot.probeFailures.length > 0
        ? [
            {
              id: 'readiness-probes',
              title: 'Device check details',
              detail: `QBSheet could not check ${snapshot.probeFailures.join(' or ')}. Select Check again.`,
              state: 'warn',
              kind: 'recommended',
            },
          ]
        : [];

    const external = snapshot.externalBackup;
    const externalDetail =
      external.state === 'ready'
        ? [
            safeRecoveryFolderName(external.folderName),
            recoverySavedAtLabel(external.lastSavedAt),
            external.message,
          ]
            .filter(Boolean)
            .join(' · ')
        : (external.message ??
          {
            unsupported: 'Not available in this browser. Games are still saved on this device.',
            'not-configured': 'Optional. Copies your games to a folder you choose.',
            'needs-permission': 'The backup folder needs permission again.',
            'folder-unavailable': 'The backup folder can’t be found. Your files have not been deleted.',
            failed: 'The last backup failed. Games are still saved on this device.',
          }[external.state]);

    return [
      ...probeFailureCheck,
      {
        id: 'game-storage',
        title: 'Game storage',
        detail: durable
          ? 'Saved games stay after the browser closes.'
          : 'This browser can’t save games. Closing the tab can lose a game.',
        state: durable ? 'pass' : 'fail',
        kind: 'required',
      },
      {
        id: 'journal',
        title: 'Crash recovery',
        detail: snapshot.localStorage
          ? 'The game in progress is recorded as you score.'
          : 'This browser is blocking local storage, so a game in progress may not be recoverable.',
        state: snapshot.localStorage ? 'pass' : 'fail',
        kind: 'required',
      },
      downloadCheck,
      {
        id: 'local-checkpoints',
        title: 'Automatic checkpoints',
        detail:
          snapshot.localCheckpoints.message ??
          {
            protected: 'Checkpoints are saved on this device.',
            degraded: 'Checkpoints need attention. Games are still saved on this device.',
            unavailable: 'Checkpoints are not available. Games are still saved on this device.',
            unknown: 'Checkpoint status is not available. Games are still saved on this device.',
          }[snapshot.localCheckpoints.state],
        state:
          snapshot.localCheckpoints.state === 'protected'
            ? 'pass'
            : snapshot.localCheckpoints.state === 'unknown'
              ? 'info'
              : 'warn',
        kind: 'recommended',
      },
      {
        id: 'installed',
        title: 'Installed app',
        detail: snapshot.installed
          ? 'QBSheet is installed.'
          : 'Running in a browser tab. Install QBSheet on tournament devices.',
        state: snapshot.installed ? 'pass' : 'warn',
        kind: 'recommended',
      },
      workerCheck,
      {
        id: 'persistent-storage',
        title: 'Protected storage',
        detail:
          snapshot.persistentStorage === true
            ? 'The browser will keep saved games when space runs low.'
            : snapshot.persistentStorage === false
              ? 'The browser may delete saved games if space runs low.'
              : 'This browser doesn’t say whether saved games are protected.',
        state: snapshot.persistentStorage === true ? 'pass' : 'warn',
        kind: 'recommended',
      },
      {
        id: 'duplicate-tabs',
        title: 'Two-tab warning',
        detail: snapshot.broadcastChannel
          ? 'QBSheet warns you if a game is open in two tabs.'
          : 'This browser can’t warn you if a game is open in two tabs.',
        state: snapshot.broadcastChannel ? 'pass' : 'warn',
        kind: 'recommended',
      },
      {
        id: 'secure-context',
        title: 'Secure connection',
        detail: snapshot.secureContext
          ? 'This page is loaded securely.'
          : 'This page isn’t loaded securely. Offline use may not work.',
        state: snapshot.secureContext ? 'pass' : 'warn',
        kind: 'recommended',
      },
      {
        id: 'external-backup',
        title: 'External backup',
        detail: externalDetail,
        state:
          external.state === 'ready'
            ? 'pass'
            : external.state === 'unsupported' || external.state === 'not-configured'
              ? 'info'
              : 'warn',
        kind: 'recommended',
        showWhenPassing: true,
      },
      {
        id: 'network',
        title: 'Network connection',
        detail: snapshot.online ? 'Online.' : 'Offline. Scoring still works if offline use is set up.',
        state: snapshot.online ? 'pass' : 'info',
        kind: 'recommended',
      },
    ];
  }, [durable, downloadState, snapshot]);

  /**
   * Write the diagnostics file.
   *
   * Everything the bundle needs is already on this screen — which is why the button lives here rather
   * than somewhere it would have to re-run the checks to have anything to say. The readiness results go
   * in exactly as rendered, so the file and the screen can never disagree.
   */
  const saveDiagnostics = () => {
    setDiagnostics(
      downloadDiagnostics({
        worker: workerBuild,
        updateWaiting: update.available,
        checks: checks.map((check) => ({
          id: check.id,
          title: check.title,
          state: check.state,
          kind: check.kind,
          detail: check.detail,
        })),
        persistence: {
          recordStoreDurable: durable,
          localStorageWorks: snapshot?.localStorage,
          persistentStorage: snapshot?.persistentStorage ?? null,
          ...(snapshot?.storageUsage !== undefined ? { storageUsage: snapshot.storageUsage } : {}),
          ...(snapshot?.storageQuota !== undefined ? { storageQuota: snapshot.storageQuota } : {}),
        },
        ...(games ? { games } : {}),
      }),
    );
  };

  const requiredFailures = checks.filter(
    (check) => check.kind === 'required' && check.state === 'fail',
  ).length;
  const recommendations = checks.filter(
    (check) => check.kind === 'recommended' && check.state === 'warn',
  ).length;
  const requiredUntested = checks.some((check) => check.kind === 'required' && check.state === 'info');
  const summaryState: CheckState = requiredFailures > 0 ? 'fail' : requiredUntested ? 'warn' : 'pass';
  const summaryHeadline =
    requiredFailures > 0 ? 'Fix before scoring' : requiredUntested ? 'One check left' : 'Ready to score';
  const summaryDetail =
    requiredFailures > 0
      ? `${requiredFailures} required ${requiredFailures === 1 ? 'check' : 'checks'} failed.`
      : requiredUntested
        ? 'Run the download test.'
        : recommendations > 0
          ? `${recommendations} ${recommendations === 1 ? 'recommendation' : 'recommendations'}.`
          : 'All checks passed.';

  const sections: Array<{ kind: CheckKind; title: string }> = [
    { kind: 'required', title: 'Required' },
    { kind: 'recommended', title: 'Recommended' },
  ];

  const externalBackupAction = (): RecoveryAction | undefined => {
    switch (snapshot?.externalBackup.state) {
      case 'not-configured':
        return recovery?.onSetupExternalBackup;
      case 'ready':
        return recovery?.onManageExternalBackup;
      case 'needs-permission':
      case 'folder-unavailable':
        return recovery?.onReconnectExternalBackup;
      case 'failed':
        return recovery?.onReconnectExternalBackup ?? recovery?.onSetupExternalBackup;
      default:
        return undefined;
    }
  };

  /** The button or question a check carries, if it is one the scorekeeper can do something about. */
  const checkControl = (id: string) => {
    if (!snapshot) return null;

    if (
      id === 'persistent-storage' &&
      snapshot.persistentStorage === false &&
      typeof persistenceStorage()?.persist === 'function'
    ) {
      return (
        <button
          type="button"
          className="shell-button readiness-inline-action"
          disabled={requestingPersistence}
          onClick={() => void requestPersistence()}
        >
          <ControlIcon name="shield" />
          {requestingPersistence ? 'Requesting…' : 'Protect storage'}
        </button>
      );
    }

    if (id === 'downloads' && downloadState === 'untested') {
      return (
        <button type="button" className="shell-button readiness-inline-action" onClick={startDownloadTest}>
          <ControlIcon name="download" />
          Test download
        </button>
      );
    }

    if (id === 'downloads' && downloadState === 'waiting') {
      return (
        <div className="readiness-confirm">
          <span>Did qbsheet-download-test.txt download?</span>
          <button type="button" className="shell-button" onClick={() => setDownloadState('passed')}>
            Yes
          </button>
          <button type="button" className="shell-button" onClick={() => setDownloadState('failed')}>
            No
          </button>
        </div>
      );
    }

    if (id === 'external-backup') {
      const state = snapshot.externalBackup.state;
      const action = externalBackupAction();
      const label = externalBackupActionLabel(state);
      if (!action || !label) return null;
      return (
        <button
          type="button"
          className="shell-button readiness-inline-action"
          disabled={recoveryAction !== null}
          onClick={() =>
            void runRecoveryAction(
              'external-backup',
              action,
              state === 'ready' ? 'External backup settings opened.' : 'External backup updated.',
            )
          }
        >
          <ControlIcon name="folder" />
          {recoveryAction === 'external-backup' ? 'Working…' : label}
        </button>
      );
    }

    return null;
  };

  return (
    <main className="shell readiness-shell">
      <header className="shell-header">
        <div className="readiness-toolbar">
          <button type="button" className="shell-back" onClick={onBack}>
            <ControlIcon name="back" />
            QBSheet
          </button>
          <button type="button" className="shell-button" disabled={checking} onClick={() => void runChecks()}>
            <ControlIcon name="reload" />
            {checking ? 'Checking…' : 'Check again'}
          </button>
        </div>
        <h1 className="shell-title">Device readiness</h1>
        {/* Small, and directly under the title, because it is the one fact on this screen that a
            director will be asked to read out over a radio. */}
        <p className="readiness-build">Build {buildLabel()}</p>
      </header>

      {snapshot && (
        <section className={`readiness-summary is-${summaryState}`} aria-live="polite">
          <ControlIcon name={stateIcons[summaryState]} />
          <div>
            <strong>{summaryHeadline}</strong>
            <span>{summaryDetail}</span>
          </div>
        </section>
      )}

      {!snapshot ? (
        <p className="shell-loading">Checking this device…</p>
      ) : (
        sections.map((section) => (
          <section className="shell-section readiness-section" key={section.kind}>
            <h2 className="shell-heading">{section.title}</h2>
            <ul className="readiness-list">
              {checks
                .filter((check) => check.kind === section.kind)
                .map((check) => {
                  // The question replaces "Not tested yet" once the test file is on its way.
                  const showDetail =
                    (check.state !== 'pass' || check.showWhenPassing) &&
                    !(check.id === 'downloads' && downloadState === 'waiting');
                  return (
                    <li className={`readiness-row is-${check.state}`} key={check.id}>
                      <span className="readiness-mark">
                        <ControlIcon name={stateIcons[check.state]} />
                        <span className="visually-hidden">{stateNames[check.state]}:</span>
                      </span>
                      <div>
                        <p className="readiness-name">{check.title}</p>
                        {showDetail && <p className="readiness-detail">{check.detail}</p>}
                        {checkControl(check.id)}
                        {check.id === 'external-backup' && recoveryActionMessage && (
                          <p
                            className={`readiness-test-result is-${recoveryActionMessage.kind}`}
                            role={recoveryActionMessage.kind === 'fail' ? 'alert' : 'status'}
                          >
                            <ControlIcon name={stateIcons[recoveryActionMessage.kind]} />
                            <span>{recoveryActionMessage.text}</span>
                          </p>
                        )}
                      </div>
                    </li>
                  );
                })}
            </ul>
          </section>
        ))
      )}

      <section className="shell-section">
        <h2 className="shell-heading">Diagnostics</h2>
        <p className="readiness-detail">
          Saves a file with this device’s details, check results and recent errors, for troubleshooting. It
          contains nothing typed into a message box.
        </p>
        <button type="button" className="shell-button readiness-inline-action" onClick={saveDiagnostics}>
          <ControlIcon name="download" />
          Download diagnostics
        </button>
        {diagnostics?.ok === true && (
          <p className="readiness-test-result is-pass" role="status">
            <ControlIcon name="check" />
            <span>Saved {diagnostics.fileName}.</span>
          </p>
        )}
        {diagnostics?.ok === false && diagnostics.reason === 'no-download' && (
          <p className="readiness-test-result is-fail" role="alert">
            <ControlIcon name="failed" />
            <span>This browser would not save the file. Run the download test.</span>
          </p>
        )}
        {diagnostics?.ok === false && diagnostics.reason === 'unsafe' && (
          /* Should be unreachable. It is loud rather than silent because the alternative to refusing
             here is a file with a live credential in it. */
          <p className="readiness-test-result is-fail" role="alert">
            <ControlIcon name="failed" />
            <span>
              QBSheet stopped the download because the file would have contained something private. Please
              report this: {diagnostics.leaks.join('; ')}
            </span>
          </p>
        )}
      </section>
    </main>
  );
}
