import { useState, type FormEvent } from 'react';
import type { LiveView, RoomCard, RunMessage } from '@qbsheet/hub-types';
import { Button } from '@qbsheet/ui';
import { useGo } from '../Answers';
import { AWAY } from '../away';
import { hub } from '../hub';
import { Sheet } from '../ui/Sheet';
import { useFocus } from '../ui/useFocus';
import { count, list, timeOf } from '../ui/words';

/** The hub refuses anything longer. */
const LONGEST = 200;

const readBy = ({ to, seen, waiting }: RunMessage) => {
  if (to) return seen ? 'Read.' : 'Not read yet.';
  return [
    seen > 0 && `Read in ${count(seen, 'room')}.`,
    waiting.length > 0 &&
      `Not read yet in ${waiting.length > 4 ? count(waiting.length, 'room') : list(waiting)}.`,
  ]
    .filter(Boolean)
    .join(' ');
};

/** The newest message, until every room that has it has read it. */
export function LastMessage({ messages, onOpen }: { messages: RunMessage[]; onOpen: () => void }) {
  const last = messages.at(0);
  if (!last?.waiting.length) return null;
  return (
    <p className="muted screen-only">
      You told {last.to ?? 'every room'}, “{last.text}” {readBy(last)}{' '}
      <button type="button" className="link" onClick={onOpen}>
        See messages
      </button>
    </p>
  );
}

/** The Live page, among the rooms to choose from. */
const LIVE = 'live';

/** Tell every room something, or one of them, or everyone who follows the Live page. */
export function Messages({
  rooms,
  live,
  messages,
  onClose,
}: {
  rooms: RoomCard[];
  live: LiveView;
  messages: RunMessage[];
  onClose: () => void;
}) {
  const { run } = useGo();
  const field = useFocus<HTMLInputElement>();
  // A phone leaves Live to the laptop, which refuses it.
  const onLive = !AWAY && live.status !== 'off';
  const [chosen, setTo] = useState<number | typeof LIVE | null>(rooms.length > 0 ? null : LIVE);
  // Live may have been turned off since.
  const to = chosen === LIVE && !onLive ? null : chosen;
  const [text, setText] = useState('');
  const without = rooms.filter(
    (r) => to !== LIVE && (to === null || r.id === to) && !r.devices.some((d) => !d.waiting),
  );
  const send = async (e: FormEvent) => {
    e.preventDefault();
    const ask = () => (to === LIVE ? hub.liveShows({ set: 'say', text }) : hub.tell(text, to));
    if (text.trim() && (await run(ask))) onClose();
  };
  return (
    <Sheet title="Send a message" onClose={onClose}>
      <form className="fields" onSubmit={(e) => void send(e)}>
        <label className="narrow">
          To
          <select
            className="input"
            value={to ?? ''}
            onChange={({ target: { value } }) => setTo(value === LIVE ? LIVE : value ? Number(value) : null)}
          >
            {rooms.length > 0 && <option value="">Every room</option>}
            {onLive && <option value={LIVE}>Everyone on QBSheet Live</option>}
            {rooms.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Message
          <input
            className="input"
            ref={field}
            maxLength={LONGEST}
            value={text}
            placeholder="Lunch is now at 12:30."
            onChange={(e) => setText(e.target.value)}
          />
        </label>
        {without.length > 0 && (
          <p className="muted">
            {without.length > 4 ? count(without.length, 'room') : list(without.map((r) => r.name))}{' '}
            {without.length === 1 ? 'has' : 'have'} no device, so {without.length === 1 ? 'it' : 'they'} will
            not see this.
          </p>
        )}
        {to === LIVE && <p className="muted">Anyone with the link to the page can read this.</p>}
        <footer>
          <Button type="submit" variant="primary" isDisabled={!text.trim()}>
            Send
          </Button>
        </footer>
      </form>
      {onLive && live.notes.length > 0 && (
        <section className="sent" aria-labelledby="on-live-title">
          <h3 id="on-live-title">On QBSheet Live</h3>
          <ul>
            {live.notes.map((n) => (
              <li key={n.at}>
                <div>
                  <p>{n.text}</p>
                  <small>{timeOf(n.at)}</small>
                </div>
                <Button
                  variant="quiet"
                  onPress={() => {
                    field.current?.focus();
                    void run(() => hub.liveShows({ set: 'take-back', at: n.at }));
                  }}
                >
                  Take back
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {messages.length > 0 && (
        <section className="sent" aria-labelledby="sent-title">
          <h3 id="sent-title">Sent</h3>
          <ul>
            {messages.map((m) => (
              <li key={m.at}>
                <div>
                  <p>{m.text}</p>
                  <small>
                    {timeOf(m.at)}, to {m.to ?? 'every room'}. {readBy(m)}
                  </small>
                </div>
                <Button
                  variant="quiet"
                  onPress={() => {
                    // This button is about to go, and the keyboard needs somewhere to be.
                    field.current?.focus();
                    void run(() => hub.takeBack(m.at));
                  }}
                >
                  Take back
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </Sheet>
  );
}
