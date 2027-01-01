/**
 * Games this device has finished, and what became of each copy of them.
 *
 * # Three claims, kept separate
 *
 * A finished game has up to three independent copies: the one this device is holding, the one the
 * director received, and the file somebody handed over. The list says which of the three are true,
 * individually, because they fail independently and a summary that collapsed them would hide exactly
 * the case that matters.
 *
 * Nothing here deletes a game. `Download game file` stays available for as long as the record does,
 * because the second most common thing that goes wrong with a downloads folder is that somebody
 * cleared it. It is a repeat action on a list, so it is drawn quietly; the screen's own primary
 * actions are the ones above this section.
 */
import { scorePair } from '../scoring/signedPoints';
import { IStoredGameRecord, isDelivered, retentionMsFor } from '../game/GameStore';
import { gamePackageLabel, gamePackageMatchup } from '../game/GamePackage';
import { isManualGame } from '../game/GameDefinition';
import { useState } from 'react';
import ControlIcon from '../scorer/ControlIcon';
import { downloadStoredGameQbj } from './FinishedGameDownload';

function timeOfDay(iso: string | undefined): string {
  if (!iso) return '';
  const at = new Date(iso);
  if (!Number.isFinite(at.getTime())) return '';
  return at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

/**
 * Month and day, with a year whenever the date's year differs from any
 * reference year. Shared by completion and retention labels so the two cannot
 * drift into different disambiguation rules.
 */
function monthDayLabel(date: Date, references: Date[]): string {
  const includeYear = references.some((reference) => reference.getFullYear() !== date.getFullYear());
  return date.toLocaleDateString([], {
    month: 'short',
    day: 'numeric',
    ...(includeYear ? { year: 'numeric' } : {}),
  });
}

function completedLabel(iso: string | undefined): string {
  if (!iso) return '';
  const at = new Date(iso);
  if (!Number.isFinite(at.getTime())) return '';
  const time = timeOfDay(iso);
  const today = new Date();
  const sameDay =
    at.getFullYear() === today.getFullYear() &&
    at.getMonth() === today.getMonth() &&
    at.getDate() === today.getDate();
  return sameDay ? `today at ${time}` : `${monthDayLabel(at, [today])} at ${time}`;
}

function primaryState(record: IStoredGameRecord): { label: string; tone: 'success' | 'warning' | 'local' } {
  if (record.unsubmittedChange) return { label: 'Changed since it was finished', tone: 'warning' };
  if (record.serverDelivery === 'none' || isManualGame(record.package)) {
    return { label: 'Saved on this device', tone: 'local' };
  }
  if (isDelivered(record)) return { label: 'Delivered', tone: 'success' };
  return { label: 'Needs attention', tone: 'warning' };
}

function retentionDate(record: IStoredGameRecord): string {
  const completed = new Date(record.completedAt ?? '');
  if (!Number.isFinite(completed.getTime())) return '';
  const deadline = new Date(completed.getTime() + retentionMsFor(record.package));
  // A late-December completion keeps into January, so the deadline needs a
  // year whenever it differs from either the completion year or this year.
  return monthDayLabel(deadline, [completed, new Date()]);
}

export function ScoreLine(props: { record: IStoredGameRecord }) {
  const { record } = props;
  const { finalScore, package: gamePackage } = record;
  if (!finalScore) return <span className="recent-matchup">{gamePackageMatchup(gamePackage)}</span>;
  return (
    <span className="recent-matchup">
      {gamePackage.left.name} {scorePair(finalScore.left, finalScore.right)} {gamePackage.right.name}
    </span>
  );
}

export default function RecentGames(props: {
  records: IStoredGameRecord[];
  onDownload?: (record: IStoredGameRecord) => boolean;
  /** Look at the finished game, and fix it from there. */
  onOpen?: (record: IStoredGameRecord) => void;
}) {
  const { records, onDownload, onOpen } = props;
  const download = (record: IStoredGameRecord) => {
    if (onDownload) return onDownload(record);
    return downloadStoredGameQbj(record);
  };
  const [downloadErrors, setDownloadErrors] = useState<Readonly<Record<string, string>>>({});
  if (records.length === 0) return null;

  return (
    <section className="shell-section" style={{ marginTop: '-1px', backgroundColor: 'var(--room-surface)' }}>
      <h2 className="shell-heading">Recent</h2>
      <ul className="recent-list">
        {records.map((record) => (
          <li key={record.id} className="recent-item">
            <div className="recent-main">
              <p className="recent-context">{gamePackageLabel(record.package)}</p>
              <p className="recent-primary">
                <span className={`recent-state is-${primaryState(record).tone}`}>
                  {primaryState(record).label}
                </span>
                <span className="recent-primary-separator">·</span>
                <ScoreLine record={record} />
              </p>
              <p className="recent-when">
                Completed {completedLabel(record.completedAt)}
                {retentionDate(record) && <> · Kept on this device until {retentionDate(record)}</>}
              </p>
            </div>
            <details className="recent-details">
              <summary>Details</summary>
              <dl className="recent-status">
                {record.serverDelivery === 'sent' && (
                  <div>
                    <dt>Director</dt>
                    <dd>Received</dd>
                  </div>
                )}
                <div>
                  <dt>QBJ</dt>
                  <dd>
                    {record.qbjDownloadedAt
                      ? `Downloaded · ${timeOfDay(record.qbjDownloadedAt)}`
                      : record.qbjBackupDownloadedAt
                        ? `Backup saved · ${timeOfDay(record.qbjBackupDownloadedAt)}`
                        : 'Not downloaded'}
                  </dd>
                </div>
                <div>
                  <dt>Handoff</dt>
                  <dd>
                    {record.handoffAcknowledgedAt
                      ? `Confirmed · ${timeOfDay(record.handoffAcknowledgedAt)}`
                      : 'Not confirmed'}
                  </dd>
                </div>
              </dl>
            </details>
            <div className="recent-actions">
              {onOpen && (
                <button
                  type="button"
                  className="shell-button"
                  aria-label={`Open ${gamePackageMatchup(record.package)}`}
                  onClick={() => onOpen(record)}
                >
                  Open
                </button>
              )}
              <button
                type="button"
                className="recent-download"
                onClick={() => {
                  let ok = false;
                  try {
                    ok = download(record);
                  } catch {
                    ok = false;
                  }
                  setDownloadErrors((prev) => {
                    if (ok) {
                      if (!(record.id in prev)) return prev;
                      const next = { ...prev };
                      delete next[record.id];
                      return next;
                    }
                    if (prev[record.id] === 'That game file could not be made.') return prev;
                    return { ...prev, [record.id]: 'That game file could not be made.' };
                  });
                }}
              >
                <ControlIcon name="download" />
                Download game file
              </button>
              {downloadErrors[record.id] && (
                <p className="recent-status-detail" role="alert">
                  {downloadErrors[record.id]}
                </p>
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
