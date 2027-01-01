/**
 * Joining a tournament on a device that cannot scan. Everyone says who they are. Somebody with a code types it;
 * without one, this looks for a tournament on the same network. Either way the director compares a number and
 * lets them in. See packages/link-client/src/join.ts for why there is a number.
 */
import { useEffect, useRef, useState, type FormEvent } from 'react';
import BrandLogo from '../BrandLogo';
import ControlIcon from '../scorer/ControlIcon';
import MailboxWarning from './MailboxWarning';
import { myName, rememberName } from './staff/myName';
import type { NoWay, Room } from './useRoomLink';
import './director-room.css';
import './staff/staff.css';

const WHY: Record<NoWay, string> = {
  code: 'No tournament has that code. Check it against your card, or ask the director.',
  none: 'No tournament was found on this network. Join the Wi-Fi that the director’s computer uses, or ask the director for a code.',
  several: 'More than one tournament is on this network. Ask the director for a code, and type it here.',
  away: 'The director’s computer is not connected to the internet right now. Tell the director, then try again.',
  busy: 'Other devices are already asking to join. Tell the director.',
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
  const [name, setName] = useState(myName);
  const [code, setCode] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [number, setNumber] = useState<string | null>(null);
  const first = useRef<HTMLInputElement>(null);
  const second = useRef<HTMLInputElement>(null);
  const stop = useRef<AbortController | null>(null);
  useEffect(() => () => stop.current?.abort(), []);
  useEffect(() => {
    if (!asking) (first.current?.value ? second : first).current?.focus();
  }, [asking]);

  const ask = async (e: FormEvent) => {
    e.preventDefault();
    const mine = (stop.current = new AbortController());
    setProblem(null);
    setAsking(true);
    rememberName(name);
    const why = await room.join({ name: name.trim(), code }, setNumber, mine.signal);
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
      <h1>{number ? 'Tell the director this number' : 'Join a tournament'}</h1>
      <MailboxWarning />
      {number ? (
        <>
          <div className="room-card">
            <p className="join-number">{number}</p>
            <p role="status" className="room-title">
              <ControlIcon name="clock" />
              This page opens the tournament when the director presses Allow.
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
          <label className="shell-label" htmlFor="my-name">
            Your name
          </label>
          <input
            id="my-name"
            ref={first}
            className="shell-input"
            value={name}
            disabled={asking}
            autoComplete="name"
            autoCapitalize="words"
            maxLength={60}
            onChange={(e) => {
              setName(e.target.value);
              setProblem(null);
            }}
          />
          <label className="shell-label" htmlFor="room-code">
            Code
          </label>
          <input
            id="room-code"
            ref={second}
            className="shell-input join-code"
            value={code}
            disabled={asking}
            autoComplete="off"
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="go"
            maxLength={12}
            aria-describedby={problem ? 'join-problem' : 'join-help'}
            onChange={(e) => {
              setCode(e.target.value.toUpperCase());
              setProblem(null);
            }}
          />
          {problem ? (
            <p id="join-problem" className="room-problem" role="alert">
              {problem}
            </p>
          ) : (
            <p id="join-help" className="join-help">
              It is on your desk card or staff card. If you do not have one, leave this empty.
            </p>
          )}
          <div className="room-buttons">
            <button
              type="submit"
              className="shell-button room-button is-primary"
              disabled={asking || !(code.trim() || name.trim())}
            >
              <ControlIcon name="next" />
              {asking ? 'Looking for your tournament…' : 'Join'}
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
