/**
 * What the scorer says about where this game is, and what it promises about it.
 *
 * # Every line here is a promise the room will be held to
 *
 * So nothing in this file is written from what is likely: it is chosen from whether this browser
 * accepted the last local write and whether the finished result has been written out to a file.
 *
 * # And nothing here is a dashboard
 *
 * The ordinary scoring screen shows one word. The detail is one dialog behind that word, because a
 * room in the middle of a round needs the tossup buttons, not telemetry.
 */
import { buildLabel } from '../pwa/BuildVersion';
import ScorerDialog from './ScorerDialog';

/** One thing the room needs to tell the scorekeeper about, with what they can do about it. */
export interface IScorerAlert {
  /** Stable identity, so a repeated update does not restack the same warning. */
  id: string;
  tone: 'info' | 'warning' | 'error';
  title: string;
  body?: string;
  actions?: { label: string; onSelect: () => void }[];
  /**
   * Offer the scorer's own QBJ download alongside this alert.
   *
   * A flag rather than an action because the room does not hold the game: the live QBJ belongs to
   * the scorer, so the scorer supplies the button and wires it.
   */
  offerDownload?: boolean;
  /** It goes only by its own action, because someone else is waiting to hear about that. */
  mustAnswer?: boolean;
}

/** Where this game currently exists, for the detail dialog. Facts only. */
export interface IScorerRecoveryStatus {
  /** False when the browser refused the last local write. */
  localSaveOk: boolean;
  /** False when the complete game record is not durably stored beyond this tab. */
  recordDurablyStored?: boolean;
  /** Epoch ms of the last accepted local write, or null if there has never been one. */
  localSavedAt?: number | null;
  /** Set once the result has been written to a file that somebody has to hand over. */
  delivery?: 'hand-over';
}

/** "just now", "7 sec ago", "3 min ago" — short enough to sit in a two-column detail row. */
export function describeAge(at: number | null | undefined, now: number): string {
  if (at === null || at === undefined) return 'Not yet';
  const seconds = Math.max(0, Math.round((now - at) / 1000));
  if (seconds < 5) return 'just now';
  if (seconds < 60) return `${seconds} sec ago`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  return `${hours} hr ago`;
}

function DetailRow(props: { label: string; value: string; problem?: boolean }) {
  const { label, value, problem = false } = props;
  return (
    <div className={problem ? 'scorer-detail-row is-problem' : 'scorer-detail-row'}>
      <span className="scorer-detail-label">{label}</span>
      <span className="scorer-detail-value">{value}</span>
    </div>
  );
}

/** The detail behind the status word. Opened deliberately, never on screen by itself. */
export function ConnectionDetailDialog(props: {
  recovery: IScorerRecoveryStatus;
  now: number;
  /** The word the header is showing. */
  statusLabel: string;
  onDownload: () => void;
  onClose: () => void;
}) {
  const { recovery, now, statusLabel, onDownload, onClose } = props;
  const recordDurablyStored = recovery.recordDurablyStored !== false;
  return (
    <ScorerDialog title="Connection" onClose={onClose}>
      {/* The same word as the header pill: a dialog that said something else under a header that
          says "Practice" would be two answers to one question. */}
      <p className="scorer-conn">
        <span className="scorer-dot" aria-hidden="true" />
        {statusLabel}
      </p>
      <div className="scorer-detail-rows">
        <DetailRow
          label="Last saved here"
          value={recovery.localSaveOk ? describeAge(recovery.localSavedAt, now) : 'Saving failed'}
          problem={!recovery.localSaveOk}
        />
        <DetailRow
          label="Kept if this page closes"
          value={recordDurablyStored ? 'Yes' : 'No'}
          problem={!recordDurablyStored}
        />
        <DetailRow
          label="Result"
          value={recovery.delivery === 'hand-over' ? 'Give the file to the director' : 'Stays on this device'}
        />
        {/* Last, because it is the only row here that is not about this game — and present at all
            because the first question about a room that is misbehaving is whether it is running the
            same build as the rooms that are not. */}
        <DetailRow label="App version" value={buildLabel()} />
      </div>
      <div className="scorer-complete-actions">
        <button type="button" className="scorer-action" onClick={onDownload}>
          Download a backup
        </button>
      </div>
    </ScorerDialog>
  );
}
