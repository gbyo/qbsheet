import { useMemo, useState, type FormEvent } from 'react';
import { renderSVG } from 'uqr';
import type { RoomCard, RoomsView } from '@qbsheet/hub-types';
import { Button } from '@qbsheet/ui';
import { useGo } from '../Answers';
import { hub } from '../hub';
import { Icon } from '../ui/Icon';
import { PageHead } from '../ui/PageHead';
import { Sheet } from '../ui/Sheet';
import { useFocus } from '../ui/useFocus';

/** How a room gets its scoresheet: a big code to scan here, or a printed card for each door. */
export function Rooms({
  view,
  first,
  onNext,
}: {
  view: RoomsView;
  first: number | null;
  onNext: () => void;
}) {
  const [picked, setPicked] = useState(first);
  const [renaming, setRenaming] = useState(false);
  const room = view.rooms.find((r) => r.id === picked) ?? view.rooms[0];
  if (!room) return <PageHead title="No rooms yet">Choose how many rooms you have under Format.</PageHead>;
  return (
    <>
      <PageHead
        title="Rooms"
        actions={
          <>
            <Button onPress={() => window.print()}>
              <Icon name="print" /> Print door cards
            </Button>
            <Button variant="primary" onPress={onNext}>
              Next: Run the day
            </Button>
          </>
        }
      >
        Each room needs one iPad, phone or laptop to keep score. If a room has none, you can type its scores
        yourself.
      </PageHead>
      <div className="rooms screen-only">
        <ul className="rooms-list" aria-label="Rooms">
          {view.rooms.map((r) => (
            <li key={r.id}>
              <button
                type="button"
                aria-current={r.id === room.id ? 'true' : undefined}
                onClick={() => setPicked(r.id)}
              >
                <span>{r.name}</span>
                <small className={status(r).tone}>{status(r).words}</small>
              </button>
            </li>
          ))}
        </ul>
        <section className="room-code" aria-labelledby="room-title">
          <Code link={room.link} />
          <div>
            <h2 id="room-title">{room.name}</h2>
            <button type="button" className="link" onClick={() => setRenaming(true)}>
              Rename
            </button>
            <ol className="how">
              <li>Open the camera on the device that will keep score.</li>
              <li>Point it at this code and open the link.</li>
              <li>The scoresheet for {room.name} appears. There is nothing to install.</li>
            </ol>
            {view.address && (
              <p>
                No camera? Open a browser on the same Wi-Fi, go to <b>{view.address}</b> and choose{' '}
                {room.name}.
              </p>
            )}
            <Devices room={room} />
          </div>
        </section>
      </div>
      {renaming && <Rename key={room.id} room={room} onClose={() => setRenaming(false)} />}
      <div className="print-only">
        {view.rooms.map((r) => (
          <article key={r.id} className="door-card">
            <p>{view.name}</p>
            <h1>{r.name}</h1>
            <Code link={r.link} />
            <p>Scorekeeper: point your camera at this code to open the scoresheet for this room.</p>
            {view.address && <p>No camera? Join the same Wi-Fi and go to {view.address} in a browser.</p>}
          </article>
        ))}
      </div>
    </>
  );
}

function status(r: RoomCard): { words: string; tone?: string } {
  if (r.devices.some((d) => d.waiting)) return { words: 'Asking to join', tone: 'danger' };
  if (r.devices.some((d) => d.connected)) return { words: 'Connected', tone: 'good' };
  return { words: r.devices.length ? 'Lost connection' : 'No device yet' };
}

function Rename({ room, onClose }: { room: RoomCard; onClose: () => void }) {
  const { go } = useGo();
  const [name, setName] = useState(room.name);
  const field = useFocus<HTMLInputElement>();
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (name.trim() && (await go({ do: 'rename-room', room: room.id, name: name.trim() }))) onClose();
  };
  return (
    <Sheet title={`Rename ${room.name}`} onClose={onClose}>
      <form className="fields" onSubmit={(e) => void save(e)}>
        <label>
          Room name
          <input className="input" ref={field} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <footer>
          <Button type="submit" variant="primary" isDisabled={!name.trim()}>
            Save
          </Button>
        </footer>
      </form>
    </Sheet>
  );
}

function Devices({ room }: { room: RoomCard }) {
  const { run } = useGo();
  if (!room.devices.length) return null;
  return (
    <>
      <h3>Devices in this room</h3>
      <ul className="devices">
        {room.devices.map((d) => (
          <li key={d.id}>
            <span>
              {d.name}
              <small>{d.waiting ? 'Asking to join' : d.connected ? 'Connected' : 'Lost connection'}</small>
            </span>
            {d.waiting && <Button onPress={() => void run(() => hub.device(d.id, true))}>Allow</Button>}
            <Button variant="quiet" onPress={() => void run(() => hub.device(d.id, false))}>
              {d.waiting ? 'Don’t allow' : 'Remove'}
            </Button>
          </li>
        ))}
      </ul>
    </>
  );
}

function Code({ link }: { link: string }) {
  // Always black on white: some phone cameras cannot read an inverted code.
  const svg = useMemo(() => renderSVG(link, { border: 2, ecc: 'L' }), [link]);
  return (
    <div className="code" role="img" aria-label="Code to scan" dangerouslySetInnerHTML={{ __html: svg }} />
  );
}
