import { useMemo, useState, type FormEvent } from 'react';
import { Label, Radio, RadioGroup, Text } from 'react-aria-components';
import { flushSync } from 'react-dom';
import { renderSVG } from 'uqr';
import type { RoomCard, RoomsView, Way } from '@qbsheet/hub-types';
import { Button } from '@qbsheet/ui';
import { useGo } from '../Answers';
import { hub } from '../hub';
import { useImport } from '../import/Import';
import { Icon, type IconName } from '../ui/Icon';
import { PageHead } from '../ui/PageHead';
import { Sheet } from '../ui/Sheet';
import { useFocus } from '../ui/useFocus';
import { count } from '../ui/words';
import { AfterEachGame, ResultsIn } from './ResultsIn';
import { ScoreSheets } from './ScoreSheets';
import { BackupConnection, LivePage } from './Services';

const WAYS: { way: Way; name: string; icon: IconName; about: string }[] = [
  {
    way: 'qbsheet',
    name: 'QBSheet',
    icon: 'device',
    about: 'Score on an iPad, phone or laptop. Results are sent here.',
  },
  { way: 'paper', name: 'Paper', icon: 'paper', about: 'Print scoresheets, then type in each final score.' },
  { way: 'app', name: 'Another app', icon: 'app', about: 'Any app that exports QBJ.' },
];

/** How each room keeps score, and everything that room needs to do it. */
export function Rooms({
  view,
  first,
  onNext,
}: {
  view: RoomsView;
  first: number | null;
  onNext: () => void;
}) {
  const { run } = useGo();
  const [picked, setPicked] = useState(first);
  const [renaming, setRenaming] = useState(false);
  const [printing, setPrinting] = useState<'cards' | 'sheets'>('cards');
  const room = view.rooms.find((r) => r.id === picked) ?? view.rooms[0];
  if (!room) return <PageHead title="No rooms yet">Choose how many rooms you have under Format.</PageHead>;
  const using = (way: Way) => view.rooms.filter((r) => r.way === way);
  const mixed = view.rooms.some((r) => r.way !== view.way);
  const print = (what: typeof printing) => {
    // The page has to hold the right thing before the printer looks at it.
    flushSync(() => setPrinting(what));
    window.print();
  };
  return (
    <>
      <PageHead
        title="Rooms"
        actions={
          <>
            {using('qbsheet').length > 0 && (
              <Button onPress={() => print('cards')}>
                <Icon name="print" /> Print room cards
              </Button>
            )}
            {using('paper').length > 0 && (
              <Button onPress={() => print('sheets')}>
                <Icon name="print" /> Print scoresheets
              </Button>
            )}
            <Button variant="primary" onPress={onNext}>
              Next: Run the day
            </Button>
          </>
        }
      />
      <RadioGroup
        className="ways screen-only"
        value={view.way}
        onChange={(way) => void run(() => hub.keepScore(null, way as Way))}
      >
        <Label>How will rooms keep score?</Label>
        <Text slot="description">
          {mixed
            ? 'Some rooms below are different. Choosing here changes every room.'
            : 'This applies to every room. You can change one room below.'}
        </Text>
        <div>
          {WAYS.map(({ way, name, icon, about }) => (
            <Radio key={way} value={way} className="way">
              <Icon name={icon} />
              <span className="way-name">
                {name}
                {way === 'qbsheet' && <em>Recommended</em>}
              </span>
              <span className="way-about">{about}</span>
            </Radio>
          ))}
        </div>
      </RadioGroup>
      {using('qbsheet').length > 0 && (
        <>
          <ResultsIn view={view} />
          <BackupConnection view={view} />
        </>
      )}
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
        <section className="room" aria-labelledby="room-title">
          <header>
            <h2 id="room-title">{room.name}</h2>
            <button type="button" className="link" onClick={() => setRenaming(true)}>
              Rename
            </button>
            <label>
              Keeps score with
              <select
                className="input"
                value={room.way}
                onChange={(e) => void run(() => hub.keepScore(room.id, e.target.value as Way))}
              >
                {WAYS.map(({ way, name }) => (
                  <option key={way} value={way}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
          </header>
          {room.way === 'qbsheet' && <WithQbsheet view={view} room={room} />}
          {room.way === 'paper' && <OnPaper room={room} />}
          {room.way === 'app' && <WithAnotherApp />}
          <Devices room={room} />
        </section>
      </div>
      <LivePage view={view} />
      {renaming && <Rename key={room.id} room={room} onClose={() => setRenaming(false)} />}
      <div className="print-only">
        {printing === 'sheets' ? (
          <ScoreSheets rooms={using('paper')} />
        ) : (
          using('qbsheet').map((r) => (
            <article key={r.id} className="room-card">
              <p>{view.name}</p>
              <h1>{r.name}</h1>
              <Code link={r.link} />
              <p>
                Scorekeeper: point your camera at this code to open the scoresheet for this room.
                {view.address && ` No camera? Join the same Wi-Fi and go to ${view.address} in a browser.`}
              </p>
              <AfterEachGame send={view.send} />
            </article>
          ))
        )}
      </div>
    </>
  );
}

function WithQbsheet({ view, room }: { view: RoomsView; room: RoomCard }) {
  const importing = useImport();
  return (
    <>
      <div className="room-code">
        <Code link={room.link} />
        <div>
          <ol className="how">
            <li>Open the camera on the device that will keep score.</li>
            <li>Point it at this code and open the link.</li>
            <li>The scoresheet for {room.name} appears.</li>
          </ol>
          {view.address && (
            <p>
              No camera? Open a browser on the same Wi-Fi, go to <b>{view.address}</b> and choose {room.name}.
            </p>
          )}
        </div>
      </div>
      <details className="cannot-connect">
        <summary>If a room can’t connect</summary>
        <h3>During a game</h3>
        <p>Keep scoring. The device saves every tossup and sends it all when it reconnects.</p>
        <h3>After a game</h3>
        <ol className="how">
          <li>
            In QBSheet, the scorekeeper presses <b>Send file</b> beside the game.
          </li>
          <li>They send it to you by email, AirDrop or any way that works.</li>
          <li>
            Drop the file anywhere on this window, or paste a result they copied. You can also press{' '}
            <button type="button" className="link" onClick={importing.open}>
              Import results
            </button>
            .
          </li>
        </ol>
        <h3>No device at all</h3>
        <p>Change this room to Paper above, and print its scoresheets.</p>
      </details>
    </>
  );
}

function OnPaper({ room }: { room: RoomCard }) {
  const games = room.paper?.games.filter((g) => g.state === 'later' || g.state === 'ready').length ?? 0;
  return (
    <ol className="how">
      <li>
        Press <b>Print scoresheets</b> above. {room.name} gets {count(games, 'game')} and one blank sheet.
      </li>
      <li>The scorekeeper writes down each tossup and bonus, then brings you the sheet.</li>
      <li>
        On the <b>Run</b> screen, choose {room.name}’s game and type in the final score.
      </li>
    </ol>
  );
}

function WithAnotherApp() {
  const importing = useImport();
  return (
    <>
      <ol className="how">
        <li>Set up the game in the other app with the same team names as here.</li>
        <li>After the game, choose Export and then QBJ. The file’s name ends in .qbj.</li>
        <li>The scorekeeper sends you that file.</li>
        <li>Drop it anywhere on this window, then check the score and accept it.</li>
      </ol>
      <Button onPress={importing.open}>
        <Icon name="import" /> Import results
      </Button>
    </>
  );
}

function status(r: RoomCard): { words: string; tone?: string } {
  if (r.devices.some((d) => d.waiting)) return { words: 'Asking to join', tone: 'danger' };
  if (r.devices.some((d) => d.connected)) return { words: 'Connected', tone: 'good' };
  if (r.way !== 'qbsheet') return { words: r.way === 'paper' ? 'Paper' : 'Another app' };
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
