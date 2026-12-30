/**
 * Joining a room on a device that cannot scan: type the code from the desk card, then show the director a
 * number. See packages/link-client/src/join.ts for why there is a number.
 */
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { NotJoined } from '@qbsheet/link-client';
import BrandLogo from '../BrandLogo';
import ControlIcon from '../scorer/ControlIcon';
import type { Room } from './useRoomLink';
import './director-room.css';

const WHY: Record<NotJoined, string> = {
  code: 'No room has that code. Check it against the card on your desk.',
  away: 'The director’s computer is not connected to the internet right now. Tell the director, then try again.',
  busy: 'Other devices are already asking to join this room. Tell the director.',
  many: 'Too many codes were tried from this network. Wait a minute, then try again.',
  declined: 'The director did not let this device in.',
  late: 'The director did not answer. Tell them you are waiting, then try again.',
  version:
    'This page and the director’s computer have different versions of QBSheet. Reload the page, then try again.',
  offline: 'This device cannot reach the internet. Check its Wi-Fi, then try again.',
  page: 'Codes do not work on this page. Open qbsheet.com/join instead.',
};

export default function JoinRoom(props: { room: Room; onJoined: () => void; onCancel: () => void }) {
  const { room, onJoined, onCancel } = props;
  const [code, setCode] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [number, setNumber] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const stop = useRef<AbortController | null>(null);
  useEffect(() => () => stop.current?.abort(), []);
  useEffect(() => {
    if (!asking) field.current?.focus();
  }, [asking]);

  const ask = async (e: FormEvent) => {
    e.preventDefault();
    const mine = (stop.current = new AbortController());
    setProblem(null);
    setAsking(true);
    const why = await room.join(code, setNumber, mine.signal);
    if (mine.signal.aborted) return;
    if (why === null) return onJoined();
    setProblem(WHY[why]);
    typeAgain();
  };
  const typeAgain = () => {
    setNumber(null);
    setAsking(false);
  };
  const cancel = () => {
    stop.current?.abort();
    typeAgain();
  };

  return (
    <main className="shell director-room join-room">
      <header className="director-room-head">
        <BrandLogo className="shell-brand-logo" />
      </header>
      <h1>{number ? 'Tell the director this number' : 'Join your room'}</h1>
      {number ? (
        <>
          <div className="room-card">
            <p className="join-number">{number}</p>
            <p role="status" className="room-title">
              <ControlIcon name="clock" />
              Your room opens here when the director presses Allow.
            </p>
          </div>
          <div className="room-buttons">
            <button type="button" className="shell-button room-button" onClick={cancel}>
              Cancel
            </button>
          </div>
        </>
      ) : (
        <form className="room-card" onSubmit={(e) => void ask(e)}>
          <label className="shell-label" htmlFor="room-code">
            Code on your desk card
          </label>
          <input
            id="room-code"
            ref={field}
            className="shell-input join-code"
            value={code}
            disabled={asking}
            autoComplete="off"
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="go"
            maxLength={12}
            aria-describedby={problem ? 'join-problem' : undefined}
            onChange={(e) => {
              setCode(e.target.value.toUpperCase());
              setProblem(null);
            }}
          />
          {problem && (
            <p id="join-problem" className="room-problem" role="alert">
              {problem}
            </p>
          )}
          <div className="room-buttons">
            <button
              type="submit"
              className="shell-button room-button is-primary"
              disabled={asking || !code.trim()}
            >
              <ControlIcon name="next" />
              {asking ? 'Looking for your room…' : 'Join'}
            </button>
            <button type="button" className="shell-button room-button" onClick={asking ? cancel : onCancel}>
              Cancel
            </button>
          </div>
        </form>
      )}
    </main>
  );
}
