/**
 * The same game, open twice on the same device.
 *
 * Two tabs writing to one journal is a quiet failure: the last write wins and half the questions
 * disappear without anybody being told. So the second tab stands down.
 *
 * It stands down without deleting anything, and it offers a read-only view rather than nothing,
 * because the case where this appears wrongly — the other tab was closed a moment ago and its
 * heartbeat had not stopped — must not leave a room stuck. See `TabClaim` for why this is a
 * convenience rather than a lock.
 */
import { useState } from 'react';
import { IStoredGameRecord } from '../game/GameStore';
import { gamePackageLabel, gamePackageMatchup } from '../game/GamePackage';
import { progressLabel } from './WelcomeScreen';

const recoveryViewId = 'duplicate-tab-recovery-view';

export default function DuplicateTabNotice(props: {
  record: IStoredGameRecord;
  /** Score here instead. The other tab stops. */
  onTakeOver: () => void | Promise<void>;
  onHome: () => void | Promise<void>;
}) {
  const { record, onTakeOver, onHome } = props;
  const [showing, setShowing] = useState(false);

  return (
    <main className="shell shell-centered">
      <h1 className="shell-title">This game is already open in another tab.</h1>
      <p className="shell-hint">
        {gamePackageLabel(record.package)} · {gamePackageMatchup(record.package)}
      </p>
      <p>
        Score it in that tab. If you cannot find that tab, score here instead. Nothing is lost, and the other
        tab stops.
      </p>

      <div className="shell-actions">
        <button type="button" className="shell-button is-primary" onClick={() => void onTakeOver()}>
          Score here instead
        </button>
        <button type="button" className="shell-button" onClick={() => void onHome()}>
          Go back
        </button>
        <button
          type="button"
          className="shell-button"
          aria-expanded={showing}
          aria-controls={recoveryViewId}
          onClick={() => setShowing((open) => !open)}
        >
          {showing ? 'Hide what is saved' : 'Show what is saved'}
        </button>
      </div>

      {showing && (
        <section id={recoveryViewId} className="shell-section">
          <h2 className="shell-heading">What is saved</h2>
          <p className="shell-hint">
            What this device has saved for this game. Nothing here can be edited, and opening it changes
            nothing in the tab that is scoring.
          </p>
          <dl className="recent-status">
            <div>
              <dt>Progress</dt>
              <dd>{progressLabel(record)}</dd>
            </div>
            <div>
              <dt>Actions recorded</dt>
              <dd>{record.events.length}</dd>
            </div>
            <div>
              <dt>Last saved</dt>
              <dd>
                {new Date(record.updatedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
              </dd>
            </div>
          </dl>
        </section>
      )}
    </main>
  );
}
