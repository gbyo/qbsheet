/** The opening screen. If opening takes too long or fails, it offers the way out instead of waiting. */
import { useEffect, useState } from 'react';
import { recoveryModeHref } from './recoveryModeRequest';

const SLOW_MS = 8000;

export default function SlowStart(props: { failed: boolean }) {
  const { failed } = props;
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), SLOW_MS);
    return () => clearTimeout(timer);
  }, []);
  if (!failed && !slow) return <p className="shell-loading">Opening the scoresheet…</p>;
  return (
    <div role="alert">
      <p>
        {failed ? 'The scoresheet did not open.' : 'This is taking longer than it should.'} Your games are
        still saved. Close other QBSheet tabs, then reload this page.
      </p>
      <div className="shell-actions">
        <button type="button" className="shell-button is-primary" onClick={() => window.location.reload()}>
          Reload
        </button>
        <a className="shell-button" href={recoveryModeHref()}>
          Get my games off this device
        </a>
      </div>
    </div>
  );
}
