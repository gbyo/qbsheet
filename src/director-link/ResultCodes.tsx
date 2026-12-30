/** A game as codes for another camera to read: the director's computer, or a device in another room. */
import { useEffect, useMemo, useState } from 'react';
import { renderSVG } from 'uqr';
import ControlIcon from '../scorer/ControlIcon';

/** Long enough for a slow camera to catch one, and under three changes a second. */
const EACH_MS = 350;

export default function ResultCodes(props: { codes: string[]; done: boolean; onScanned: () => void }) {
  const { codes, done, onScanned } = props;
  // Always black on white: some cameras cannot read an inverted code.
  const pictures = useMemo(() => codes.map((c) => renderSVG(c, { border: 3, ecc: 'L' })), [codes]);
  const [at, setAt] = useState(0);
  useEffect(() => {
    if (codes.length < 2) return;
    const timer = setInterval(() => setAt((n) => (n + 1) % codes.length), EACH_MS);
    return () => clearInterval(timer);
  }, [codes.length]);
  return (
    <div className="room-task room-codes">
      <p>
        On the director’s computer, or on another room’s device, press <b>Scan a result</b>. Point its camera
        at this screen{codes.length > 1 && ' and hold still until it says it is done'}.
      </p>
      <div
        role="img"
        aria-label={`Code for this game, in ${codes.length} ${codes.length === 1 ? 'part' : 'parts that take turns'}`}
        dangerouslySetInnerHTML={{ __html: pictures[at % codes.length] }}
      />
      <button
        type="button"
        className={`shell-button room-button${done ? '' : ' is-primary'}`}
        disabled={done}
        onClick={onScanned}
      >
        <ControlIcon name="check" />
        {done ? 'Scanned' : 'It was scanned'}
      </button>
    </div>
  );
}
