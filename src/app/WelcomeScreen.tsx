/**
 * The screen the site opens on: what is wrong, what is unfinished, then the ways to start.
 *
 * An unfinished game comes first. A room that reloads mid-round is under the most time pressure of
 * anybody here, so its game is stated plainly with one button, and nothing about that path needs the
 * network. A device that belongs to a room gets the way back into it next.
 *
 * Below that, each way to start is one row: what it is, when it is the right one, and a button. They
 * are in the order a tournament needs them, and nobody has to understand one to use another. Scanning
 * is the ordinary way in, so typing an address is folded away under it.
 *
 * Nothing is asked here. The scorekeeper's name is a device preference with a quiet button of its own;
 * once set it is said back under the logo with a "Not you?", because a shared Chromebook handed to the
 * next room still carries the last person's name into every result it sends.
 */
import { FormEvent, ReactNode, useState } from 'react';
import BrandLogo from '../BrandLogo';
import { IStoredGameRecord, isActive } from '../game/GameStore';
import { IGamePackage, gamePackageIdentity, gamePackageLabel, gamePackageMatchup } from '../game/GamePackage';
import deriveGame from '../scoring/deriveGame';
import { IUnreadableRecord } from '../game/GameRecordUpgrade';
import { IPairedRoom } from './ConnectedSession';
import { ControlOpenResult } from './ControlPairing';
import UpdateNotice from '../pwa/UpdateNotice';
import ControlIcon, { type ControlIconName } from '../scorer/ControlIcon';
import GameFileOpen from './GameFileOpen';
import { IQbsheetBackup } from '../scorer/QBSheetBackup';
import RecentGames from './RecentGames';
import NativeDialog from './NativeDialog';
import QrScannerDialog from './QrScannerDialog';
import { IManualGameInput } from '../game/ManualGame';
import PortableGameReview, { PortableGameActions } from './PortableGameReview';
import { readScannedQbsheetCode } from './ScannedQbsheetCode';
import { IPairingLaunchIntent } from './PairingLaunch';
import SettingsDialog, { ISettingsConnection } from './SettingsDialog';
import type { IRecoveryUi } from './DeviceReadiness';
import { downloadStoredGameQbj } from './FinishedGameDownload';

/** How far a saved game got, for the resume card. */
export function progressLabel(record: IStoredGameRecord): string {
  try {
    const game = deriveGame(record.package.scorekeeperFormat, record.setup, record.events);
    if (game.tossupsRead === 0) return 'Not started';
    return `After tossup ${game.tossupsRead}`;
  } catch {
    // A record the engine cannot read still deserves a resume button; the scorer will say more.
    return 'In progress';
  }
}

/**
 * What to say about a saved game this build will not open.
 *
 * Said out loud, and specifically, because the alternative is a scorekeeper who reloaded mid-round and
 * is looking at a screen with no unfinished game on it. That is the same picture as data loss and it
 * would send somebody hunting for a paper scoresheet. The game is still in storage and the fix is
 * ordinary — get this device onto the build the rest of the venue is running — so the message names the
 * cause and stops there rather than offering a repair that would risk the record.
 */
export function unreadableNotice(unreadable: IUnreadableRecord[]): string | null {
  if (unreadable.length === 0) return null;
  const count = unreadable.length;
  const games = count === 1 ? 'A game' : `${count} games`;
  const tooNew = unreadable.filter((record) => record.readability === 'too-new').length;
  if (tooNew === count) {
    return `${games} on this device ${count === 1 ? 'was' : 'were'} saved by a newer version of QBSheet than the one running now. Nothing has been deleted. Update this device, or open it on the device that saved it.`;
  }
  if (tooNew === 0) {
    return `${games} on this device ${count === 1 ? 'is' : 'are'} in a format this version of QBSheet cannot read. Nothing has been deleted. Ask tournament control before scoring on this device.`;
  }
  return `${games} on this device cannot be opened by this version of QBSheet. Nothing has been deleted. Update this device or ask tournament control before scoring on it.`;
}

/**
 * What to call the scorekeeper in the greeting.
 *
 * The first word of whatever they typed. A scoresheet that says "Hello, Gibson Bell." is reading a
 * roster entry out loud; the greeting is there to confirm which person this device thinks it is,
 * and a first name does that in less space. The full name is still what goes out with the result.
 */
export function greetingName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? '';
}

export default function WelcomeScreen(
  props: PortableGameActions & {
    records: IStoredGameRecord[];
    /** Games found in storage that this build declined to open. Never empty silently. */
    unreadable: IUnreadableRecord[];
    notice: string;
    durable: boolean;
    storageDegraded?: boolean;
    storageError?: string;
    /** Optional device identity carried into results and connected presence. */
    operatorName?: string;
    onOperatorNameChange?: (value: string) => void;
    /** The room this device is paired with, when a pairing is held. */
    pairedRoom: IPairedRoom | null;
    /** Display-safe connection facts for Settings. Contains no ids, tokens, codes, or credentials. */
    settingsConnection: ISettingsConnection | null;
    pairingProtection?: string;
    onForgetPairing: () => void;
    onResetDevicePreferences: () => void;
    practiceInProgress: boolean;
    onReadiness: () => void;
    recovery?: IRecoveryUi;
    onRecovery: () => void;
    onPractice: () => void;
    /** Into the hand-entered setup form. Creates nothing until that form is submitted. */
    onCreateGame: () => void;
    /** Type the code on a room's desk card, on a device that cannot scan. */
    onTypeCode?: () => void;
    /** Back into the room this device is already paired with. No address, no code. */
    onOpenRoom: () => void;
    onConnect: (baseUrl: string) => Promise<ControlOpenResult>;
    /**
     * A pairing link this device just read off a QR code.
     *
     * Carries a short bootstrap code, so it goes straight out of this component to the connection flow
     * and is never held in state here, never rendered, and never written anywhere. See `PairingLaunch`.
     */
    onPairingLaunch: (intent: IPairingLaunchIntent) => void;
    onOpenPackage: (packageValue: IGamePackage, attempt?: number) => void | Promise<void>;
    onOpenBackup: (backup: IQbsheetBackup) => void | Promise<void>;
    onOpenRecord: (record: IStoredGameRecord) => void | Promise<void>;
    /** Remove an unfinished game nobody wants, such as one started by mistake. */
    /** Save a finished game some other way than as a plain download. */
    onDownload?: (record: IStoredGameRecord) => boolean;
    onDeleteGame?: (record: IStoredGameRecord) => Promise<void>;
    onRetryResult: (recordId: string) => void | Promise<void>;
    canRetryResult: (record: IStoredGameRecord) => boolean;
    onFindExisting: (identity: string) => Promise<IStoredGameRecord[]>;
  },
) {
  const {
    records,
    unreadable,
    notice,
    durable,
    storageDegraded = false,
    storageError,
    operatorName = '',
    onOperatorNameChange,
    pairedRoom,
    settingsConnection,
    pairingProtection,
    onForgetPairing,
    onResetDevicePreferences,
    practiceInProgress,
    onReadiness,
    recovery,
    onTypeCode,
    onPractice,
    onCreateGame,
    onOpenRoom,
    onConnect,
    onPairingLaunch,
    onOpenPackage,
    onOpenBackup,
    onOpenRecord,
    onDownload,
    onDeleteGame,
    onRetryResult,
    canRetryResult,
    onFindExisting,
  } = props;
  const [address, setAddress] = useState('');
  const [addressError, setAddressError] = useState('');
  const [addressUnreachable, setAddressUnreachable] = useState(false);
  const [addressBusy, setAddressBusy] = useState(false);
  const [alreadyPlayed, setAlreadyPlayed] = useState<{
    record: IStoredGameRecord;
    opened: IGamePackage;
  } | null>(null);
  const [settingsView, setSettingsView] = useState<'settings' | 'scorekeeper' | null>(null);
  const [scanning, setScanning] = useState(false);
  const [deleting, setDeleting] = useState<IStoredGameRecord | null>(null);
  const [portableInput, setPortableInput] = useState<IManualGameInput | null>(null);
  const unfinished = records.filter(isActive);
  const completed = records.filter((record) => !isActive(record));

  const closeSettings = () => setSettingsView(null);

  const submitAddress = async (event: FormEvent) => {
    event.preventDefault();
    if (addressBusy) return;
    const trimmed = address.trim();
    if (trimmed === '') {
      setAddressError('Enter the address tournament control gave you.');
      return;
    }
    setAddressError('');
    setAddressUnreachable(false);
    setAddressBusy(true);
    try {
      const result = await onConnect(trimmed);
      if (!result.ok) {
        setAddressError(result.error);
        setAddressUnreachable(result.unreachable);
      }
    } catch {
      setAddressError('Tournament control could not be reached. Check the connection and try again.');
      setAddressUnreachable(true);
    } finally {
      setAddressBusy(false);
    }
  };

  /** Keep the primary action disabled until there is an address worth connecting to. */
  const addressEmpty = address.trim() === '';

  /**
   * Opening a file for a game this device has already completed.
   *
   * Not refused, because there are legitimate reasons — a game genuinely replayed, a result thrown
   * out. But not silent either: starting a second scoresheet for a game that already has a result
   * is how two different answers reach tournament control, so it takes a deliberate second press
   * and the previous result is offered first.
   */
  const openPackage = async (packageValue: IGamePackage) => {
    const existing = await onFindExisting(gamePackageIdentity(packageValue));
    const finished = existing.find((record) => !isActive(record));
    if (finished && !existing.some(isActive)) {
      setAlreadyPlayed({ record: finished, opened: packageValue });
      return;
    }
    await onOpenPackage(packageValue);
  };

  return (
    <main className="shell welcome-shell">
      <header className="shell-header shell-header-row">
        <div>
          <h1 className="shell-title shell-brand-title">
            <BrandLogo className="shell-brand-logo" />
          </h1>
          {onOperatorNameChange && operatorName.trim() !== '' && (
            <div className="welcome-greeting">
              <p className="welcome-greeting-line">Hello, {greetingName(operatorName)}.</p>
              <button
                type="button"
                className="welcome-greeting-link"
                onClick={() => setSettingsView('scorekeeper')}
              >
                Not you?
              </button>
            </div>
          )}
        </div>
        <div className="shell-header-actions">
          {onOperatorNameChange && operatorName.trim() === '' && (
            <button
              type="button"
              className="shell-button shell-button-quiet"
              onClick={() => setSettingsView('scorekeeper')}
            >
              <ControlIcon name="pencil" />
              Add your name
            </button>
          )}
          {onOperatorNameChange && (
            <button
              type="button"
              className="shell-button shell-button-quiet shell-button-icon"
              onClick={() => setSettingsView('settings')}
              title="Settings"
              aria-label="Settings"
            >
              <ControlIcon name="settings" />
              <span className="shell-button-label">Settings</span>
            </button>
          )}
        </div>
      </header>

      {(!durable || storageDegraded) && (
        <p className="shell-warning" role="alert">
          {!durable
            ? 'This browser will not let the scoresheet save anything. A game scored here will be lost if the tab closes.'
            : 'The local game database is temporarily unavailable. Do not close an active game; download a QBJ backup now.'}{' '}
          {storageError}
        </p>
      )}
      {unreadableNotice(unreadable) !== null && (
        <p className="shell-warning" role="alert">
          {unreadableNotice(unreadable)}
        </p>
      )}
      {notice !== '' && (
        <p className="shell-notice" role="status">
          {notice}
        </p>
      )}

      <UpdateNotice presentation={unfinished.length === 0 ? 'hero' : 'compact'} />

      {unfinished.length > 0 && (
        <section className="shell-section">
          <h2 className="shell-heading">Unfinished game</h2>
          {unfinished.map((record) => (
            <div key={record.id} className="resume-card">
              <div>
                <p className="resume-context">{gamePackageLabel(record.package)}</p>
                <p className="resume-matchup">{gamePackageMatchup(record.package)}</p>
                <p className="resume-progress">{progressLabel(record)}</p>
              </div>
              <div className="resume-actions">
                {onDeleteGame && !record.connected && (
                  <button
                    type="button"
                    className="shell-button shell-button-quiet"
                    aria-label={`Delete ${gamePackageMatchup(record.package)}`}
                    onClick={() => setDeleting(record)}
                  >
                    Delete
                  </button>
                )}
                <button
                  type="button"
                  className="shell-button is-primary"
                  onClick={() => void onOpenRecord(record)}
                >
                  <ControlIcon name="play" />
                  Resume
                </button>
              </div>
            </div>
          ))}
        </section>
      )}

      {pairedRoom && (
        <section className="shell-section resume-card welcome-room">
          <div>
            <p className="resume-context">{pairedRoom.roomName} · Paired</p>
            <p className="welcome-option-copy">
              This device scores for this room. Its next game appears there.
            </p>
          </div>
          <button type="button" className="shell-button is-primary" onClick={onOpenRoom}>
            <ControlIcon name="next" />
            Return to {pairedRoom.roomName}
          </button>
        </section>
      )}

      <section className="shell-section welcome-start" aria-labelledby="welcome-start-heading">
        <h2 id="welcome-start-heading" className="shell-heading">
          {pairedRoom ? 'Score a different game' : 'Start scoring'}
        </h2>
        <ul className="welcome-choices">
          {!pairedRoom && (
            <Choice
              title="Join your tournament"
              icon="qr"
              action={
                <button
                  type="button"
                  className="shell-button is-primary"
                  onClick={() => setScanning(true)}
                  disabled={addressBusy}
                >
                  <ControlIcon name="qr" />
                  Scan code
                </button>
              }
              more={
                <>
                  {onTypeCode && (
                    <button type="button" className="welcome-type" onClick={onTypeCode}>
                      <ControlIcon name="keyboard" />
                      No camera? Type a code or your name
                    </button>
                  )}
                  <details className="welcome-address" open={addressError !== '' || undefined}>
                    <summary>Type an address instead</summary>
                    <form className="connect-form" onSubmit={submitAddress}>
                      <label className="shell-label" htmlFor="control-address">
                        Address from the tournament director
                      </label>
                      <div className="welcome-connect-fields">
                        <input
                          id="control-address"
                          className="shell-input"
                          type="text"
                          inputMode="url"
                          autoComplete="off"
                          spellCheck={false}
                          placeholder="192.168.1.50:8787"
                          value={address}
                          required
                          disabled={addressBusy}
                          onChange={(event) => {
                            setAddress(event.target.value);
                            if (event.target.value.trim() !== '') setAddressError('');
                            setAddressUnreachable(false);
                          }}
                        />
                        <button type="submit" className="shell-button" disabled={addressBusy || addressEmpty}>
                          {addressBusy ? 'Connecting…' : 'Connect'}
                        </button>
                      </div>
                      {addressError !== '' && (
                        <div className="shell-errors" role="alert">
                          <p>{addressError}</p>
                          {addressUnreachable && <p>You can still score with a game file.</p>}
                        </div>
                      )}
                    </form>
                  </details>
                </>
              }
            >
              Scan the code for your room. It gets the room’s games and sends the scores back.
            </Choice>
          )}
          <Choice
            title="Start a new game"
            icon="pencil"
            action={
              <button type="button" className="shell-button" onClick={onCreateGame}>
                New game
              </button>
            }
          >
            For a practice, a scrimmage, or when nothing else works. You type in the teams.
          </Choice>
          <Choice
            title="Open a game file"
            icon="folder"
            action={<GameFileOpen onOpen={openPackage} onOpenBackup={onOpenBackup} />}
          >
            If the tournament gave you a file, or you saved one from another device.
          </Choice>
          <Choice
            icon="play"
            title={practiceInProgress ? 'Practice game in progress' : 'Learn how to score'}
            action={
              <button type="button" className="shell-button" onClick={onPractice}>
                {practiceInProgress ? 'Resume practice' : 'Practice scoring'}
              </button>
            }
          >
            {practiceInProgress
              ? 'Carry on where you left off.'
              : 'A short guided game on the real scoresheet.'}
          </Choice>
        </ul>
      </section>

      <RecentGames
        records={completed}
        onOpen={(record) => void onOpenRecord(record)}
        onDownload={onDownload ?? downloadStoredGameQbj}
        onRetry={(record) => onRetryResult(record.id)}
        canRetry={canRetryResult}
      />

      <footer className="welcome-footer">
        <a href="about/">About QBSheet</a>
      </footer>

      {onOperatorNameChange && settingsView !== null && (
        <SettingsDialog
          initialView={settingsView}
          operatorName={operatorName}
          onOperatorNameChange={onOperatorNameChange}
          connection={settingsConnection}
          pairingProtection={pairingProtection}
          onForgetPairing={onForgetPairing}
          onResetDevicePreferences={onResetDevicePreferences}
          onReadiness={onReadiness}
          recovery={recovery}
          onClose={closeSettings}
        />
      )}

      {portableInput && (
        <PortableGameReview
          input={portableInput}
          onCancel={() => setPortableInput(null)}
          onStartManualGame={props.onStartManualGame}
          onEditManualGame={props.onEditManualGame}
        />
      )}
      {deleting && onDeleteGame && (
        <NativeDialog title="Delete this game?" onClose={() => setDeleting(null)}>
          <p>
            {gamePackageMatchup(deleting.package)}. {progressLabel(deleting)}.
          </p>
          <p>The game and everything scored in it are removed from this device. This cannot be undone.</p>
          <div className="shell-actions">
            <button
              type="button"
              className="shell-button"
              data-dialog-autofocus
              onClick={() => setDeleting(null)}
            >
              Keep it
            </button>
            <button
              type="button"
              className="shell-button is-destructive"
              onClick={() => void onDeleteGame(deleting).finally(() => setDeleting(null))}
            >
              Delete the game
            </button>
          </div>
        </NativeDialog>
      )}
      {scanning && (
        <QrScannerDialog
          onClose={() => setScanning(false)}
          onType={onTypeCode}
          onDecoded={(text) => readScannedQbsheetCode(text, setScanning, onPairingLaunch, setPortableInput)}
        />
      )}

      {alreadyPlayed && (
        <NativeDialog
          title="Game already completed"
          onClose={() => setAlreadyPlayed(null)}
          className="welcome-dialog"
          bodyClassName="shell-modal-body"
        >
          <p>This game has already been completed on this device.</p>
          <p>
            {gamePackageLabel(alreadyPlayed.record.package)} ·{' '}
            {gamePackageMatchup(alreadyPlayed.record.package)}
          </p>
          <div className="shell-modal-actions">
            <button
              type="button"
              className="shell-button is-primary"
              onClick={() => {
                const record = alreadyPlayed.record;
                setAlreadyPlayed(null);
                downloadStoredGameQbj(record);
              }}
            >
              Download previous QBJ
            </button>
            <button
              type="button"
              className="shell-button is-destructive"
              onClick={() => {
                const opened = alreadyPlayed.opened;
                const attempt = alreadyPlayed.record.attempt + 1;
                setAlreadyPlayed(null);
                void onOpenPackage(opened, attempt);
              }}
            >
              Open as new attempt…
            </button>
            <button type="button" className="shell-button" onClick={() => setAlreadyPlayed(null)}>
              Cancel
            </button>
          </div>
        </NativeDialog>
      )}
    </main>
  );
}

/** One way to start: what it is, when it is the right one, and the button that does it. */
function Choice(props: {
  title: string;
  icon: ControlIconName;
  children: ReactNode;
  action: ReactNode;
  more?: ReactNode;
}) {
  return (
    <li className="welcome-choice">
      <span className="welcome-choice-icon">
        <ControlIcon name={props.icon} />
      </span>
      <div className="welcome-choice-text">
        <h3>{props.title}</h3>
        <p>{props.children}</p>
      </div>
      <div className="welcome-choice-action">{props.action}</div>
      {props.more}
    </li>
  );
}
