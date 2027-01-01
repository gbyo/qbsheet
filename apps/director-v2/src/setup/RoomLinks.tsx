/** A room's games in a link, for a device that can reach neither this computer nor the internet connection. */
import { useState } from 'react';
import type { RoomCard } from '@qbsheet/hub-types';
import { Button } from '@qbsheet/ui';
import { useGo } from '../Answers';
import { hub } from '../hub';
import { Icon } from '../ui/Icon';

/** GroupMe is said to cut a message at 1,000 letters. Discord allows 2,000. */
const LONG = 1000;

type Linked = RoomCard & { copy: NonNullable<RoomCard['copy']> };
const linked = (rooms: RoomCard[]) => rooms.filter((r): r is Linked => r.copy !== null);
const isOld = (r: Linked) => r.copy.given !== null && r.copy.given !== r.copy.version;

function CopyLinks({ rooms, label }: { rooms: Linked[]; label: string }) {
  const { run } = useGo();
  const text = rooms.map((r) => (rooms.length > 1 ? `${r.name}: ${r.copy.link}` : r.copy.link)).join('\n\n');
  const [copied, setCopied] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      return setFailed(true);
    }
    setFailed(false);
    setCopied(text);
    await run(() => hub.gaveLinks(rooms.map((r) => [r.id, r.copy.at])));
  };
  return (
    <>
      <Button onPress={() => void copy()}>
        <Icon name={copied === text ? 'check' : 'link'} />
        {copied === text ? 'Copied' : label}
      </Button>
      {failed && <span role="alert">The link could not be copied. Click this window, then try again.</span>}
    </>
  );
}

/** `main` when links are how every room gets its games, rather than the last resort. */
export function RoomLinks(props: { room: RoomCard; rooms: RoomCard[]; main?: boolean; form?: boolean }) {
  const { room, rooms, main, form } = props;
  const all = linked(rooms);
  const mine = all.find((r) => r.id === room.id);
  if (!mine) return null;
  const { version, given } = mine.copy;
  return (
    <>
      {!main && <h3>No connection at all</h3>}
      <ol className="how">
        <li>
          Copy {room.name}’s link and send it by email or text.
          {mine.copy.link.length > LONG && ' It is long, and some chat apps cut it off. Email works best.'}
        </li>
        <li>The scorekeeper opens it. It has all of the room’s games, teams and players.</li>
        <li>
          {!main
            ? 'After each game, they send you the result as above. '
            : form
              ? 'After each game, they submit your Google Form. Import its responses here. '
              : 'After each game, they send you the result. Import it here. '}
          It waits for you to accept it.
        </li>
      </ol>
      <div className="actions">
        <CopyLinks key={room.id} rooms={[mine]} label="Copy link" />
        {all.length > 1 && <CopyLinks rooms={all} label="Copy every room’s link" />}
      </div>
      <p className="muted">
        {given === null
          ? 'A link does not update itself. '
          : given === version
            ? `You copied version ${given}, which is up to date. `
            : `You copied version ${given}, which is out of date. `}
        Anyone who has it can see the players’ names.
      </p>
    </>
  );
}

/** Rooms that only have an old link to go by. */
export function NeedNewLinks({ rooms }: { rooms: RoomCard[] }) {
  const old = linked(rooms).filter((r) => isOld(r) && !r.devices.some((d) => d.connected && !d.waiting));
  if (!old.length) return null;
  return (
    <section className="needs" aria-labelledby="links-title">
      <h2 id="links-title">
        <Icon name="alert" /> Needs a new link
      </h2>
      <ul>
        {old.map((r) => (
          <li key={r.id}>
            <strong>{r.name}</strong>
            <p>Its games changed after you copied the last link.</p>
            <div className="actions">
              <CopyLinks rooms={[r]} label="Copy link" />
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
