import { useState, type FormEvent } from 'react';
import { Label, Radio, RadioGroup, Text } from 'react-aria-components';
import type { RoomCard, RoomsView, SetupView, Way } from '@qbsheet/hub-types';
import { Button } from '@qbsheet/ui';
import { useGo } from '../Answers';
import { AWAY, HERE } from '../away';
import { hub } from '../hub';
import { useImport } from '../import/Import';
import { Paper, usePrint } from '../print/Paper';
import { DeskCards, DoorSigns } from '../print/RoomPaper';
import { Code } from '../ui/Code';
import { NeedLettingIn } from '../run/NeedsYou';
import { Icon, type IconName } from '../ui/Icon';
import { PageHead } from '../ui/PageHead';
import { Print } from '../ui/Print';
import { Sheet } from '../ui/Sheet';
import { useFocus } from '../ui/useFocus';
import { count, joinPage } from '../ui/words';
import { ConnectModes, CONNECTED } from './Connect';
import { NeedNewLinks, RoomLinks } from './RoomLinks';
import { ResultsIn } from './ResultsIn';
import { ScoreSheets } from './ScoreSheets';
import { InternetConnection, LivePage, Service } from './Services';

const WAYS: { way: Way; name: string; short: string; icon: IconName; about: string }[] = [
  {
    way: 'qbsheet',
    name: 'QBSheet',
    short: 'QBSheet',
    icon: 'device',
    about: 'Score on an iPad, phone or laptop. Results are sent here.',
  },
  {
    way: 'paper',
    name: 'Paper',
    short: 'paper',
    icon: 'paper',
    about: 'Print scoresheets, then type in scores and player stats.',
  },
  { way: 'app', name: 'Another app', short: 'another app', icon: 'app', about: 'Any app that exports QBJ.' },
];

const WINDOW = AWAY ? 'Director on the laptop' : 'this window';

/** How each room keeps score, and everything that room needs to do it. */
export function Rooms({
  view,
  setup,
  first,
  onNext,
}: {
  view: RoomsView;
  setup: SetupView;
  first: number | null;
  onNext: () => void;
}) {
  const { go, run } = useGo();
  const [picked, setPicked] = useState(first);
  const [renaming, setRenaming] = useState(false);
  const [printing, print] = usePrint<'desk' | 'door' | 'sheets'>('desk');
  const room = view.rooms.find((r) => r.id === picked) ?? view.rooms[0];
  if (!room) return <PageHead title="No rooms yet">Choose how many rooms you have under Format.</PageHead>;
  const open = view.rooms.filter((r) => !r.closed);
  const using = (way: Way) => open.filter((r) => r.way === way);
  const chosen = WAYS.find((w) => w.way === view.way) ?? WAYS[0];
  const settle = (on: boolean) => void run(() => hub.settled(on));
  const mixed = open.some((r) => r.way !== view.way);
  return (
    <>
      <PageHead
        title="Rooms"
        actions={
          <>
            {using('qbsheet').length > 0 && view.connect !== 'links' && (
              <Print onPress={() => print('desk')}>Desk cards</Print>
            )}
            {using('paper').length > 0 && <Print onPress={() => print('sheets')}>Scoresheets</Print>}
            <Print onPress={() => print('door')}>Door signs</Print>
            <Button variant="primary" onPress={onNext}>
              Next: Run the day
            </Button>
          </>
        }
      />
      <NeedLettingIn joining={view.joining} />
      <NeedNewLinks rooms={open} />
      {view.settled ? (
        <Service
          id="ways"
          status="on"
          icon={chosen.icon}
          title={`Rooms use ${chosen.short}.`}
          about={
            (view.way === 'qbsheet' ? CONNECTED[view.connect] : '') +
            (mixed ? ' Some rooms are different.' : '')
          }
          action="Change"
          onPress={() => settle(false)}
        />
      ) : (
        <RadioGroup
          className="ways"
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
      )}
      {using('qbsheet').length > 0 && (
        <>
          {/* One of these could cut this device off. */}
          {!AWAY && !view.settled && <ConnectModes view={view} />}
          {!AWAY && <InternetConnection view={view} />}
          <ResultsIn view={view} guided={!view.settled} />
        </>
      )}
      {!view.settled && (
        <div className="actions">
          <Button onPress={() => settle(true)}>
            <Icon name="check" /> Done choosing
          </Button>
        </div>
      )}
      <div className="rooms">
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
            <button
              type="button"
              className="link"
              onClick={() => void go({ do: 'close-room', room: room.id, closed: !room.closed, force: false })}
            >
              {room.closed ? 'Use this room again' : 'Close this room'}
            </button>
            {!room.closed && (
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
            )}
          </header>
          {room.closed && <p>This room is closed. It gets no more games.</p>}
          {!room.closed && room.way === 'qbsheet' && <WithQbsheet view={view} room={room} />}
          {!room.closed && room.way === 'paper' && <OnPaper room={room} />}
          {!room.closed && room.way === 'app' && <WithAnotherApp />}
          <Devices room={room} />
        </section>
      </div>
      {!AWAY && <LivePage view={view} />}
      {renaming && <Rename key={room.id} room={room} onClose={() => setRenaming(false)} />}
      {printing === 'desk' && <DeskCards view={view} rooms={using('qbsheet')} setup={setup} />}
      {printing === 'door' && <DoorSigns rooms={view} setup={setup} />}
      {printing === 'sheets' && (
        <Paper title={`${view.name} - Scoresheets`}>
          <ScoreSheets rooms={using('paper')} />
        </Paper>
      )}
    </>
  );
}

function WithQbsheet({ view, room }: { view: RoomsView; room: RoomCard }) {
  const importing = useImport();
  const code = (
    <div className="room-code">
      <Code link={room.link} />
      <div>
        <ol className="how">
          {view.connect === 'wifi' && <li>Put the device on the same Wi-Fi as {HERE}.</li>}
          <li>Open the camera on the device that will keep score.</li>
          <li>Point it at this code and open the link.</li>
          <li>The scoresheet for {room.name} appears.</li>
        </ol>
        {room.code && (
          <p>
            No camera? Go to <b>{joinPage(room.link)}</b> and type <b>{room.code}</b>
          </p>
        )}
        {view.address && (
          <p>
            No internet? On this Wi-Fi, go to <b>{view.address}</b> and choose {room.name}.
          </p>
        )}
      </div>
    </div>
  );
  if (view.connect === 'links')
    return (
      <>
        <RoomLinks
          room={room}
          rooms={view.rooms.filter((r) => !r.closed)}
          main
          form={view.send.form !== null}
        />
        {importing && (
          <Button onPress={importing.open}>
            <Icon name="import" /> Import results
          </Button>
        )}
        <details className="cannot-connect">
          <summary>If this room can connect after all</summary>
          {code}
        </details>
      </>
    );
  return (
    <>
      {code}
      <details className="cannot-connect">
        <summary>If a room can’t connect</summary>
        <h3>During a game</h3>
        <p>Keep scoring. The device saves every tossup and sends it all when it reconnects.</p>
        <h3>After a game</h3>
        <ol className="how">
          <li>
            The scorekeeper presses <b>Send result</b> beside the game.
          </li>
          <li>
            If they are near you, they choose <b>Show a code</b>. Press{' '}
            {importing ? (
              <button type="button" className="link" onClick={importing.open}>
                Import results
              </button>
            ) : (
              <>
                <b>Import results</b> on the laptop
              </>
            )}
            , then <b>Scan a result</b>. A connected room can scan it for you too.
          </li>
          <li>
            If not, they send the file by email or any other way. Drop it anywhere on {WINDOW}, or paste a
            result they copied.
          </li>
        </ol>
        <RoomLinks room={room} rooms={view.rooms.filter((r) => !r.closed)} />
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
        Press <b>Scoresheets</b> {AWAY ? 'on the laptop' : 'above'}. {room.name} gets {count(games, 'game')}{' '}
        and one blank sheet.
      </li>
      <li>The scorekeeper writes down each tossup and bonus, then brings you the sheet.</li>
      <li>
        On the <b>Run</b> screen, choose {room.name}’s game and type in the final score. For player stats,
        press <b>Add players and bonuses</b>.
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
        <li>Drop it anywhere on {WINDOW}, then check the score and accept it.</li>
      </ol>
      {importing && (
        <Button onPress={importing.open}>
          <Icon name="import" /> Import results
        </Button>
      )}
    </>
  );
}

function status(r: RoomCard): { words: string; tone?: string } {
  if (r.closed) return { words: 'Closed' };
  if (r.devices.some((d) => d.waiting)) return { words: 'Asking to join', tone: 'danger' };
  if (r.devices.some((d) => d.connected)) return { words: 'Connected', tone: 'good' };
  if (r.way !== 'qbsheet') return { words: r.way === 'paper' ? 'Paper' : 'Another app' };
  return { words: r.devices.length ? 'Lost connection' : 'No device yet' };
}

function Rename({ room, onClose }: { room: RoomCard; onClose: () => void }) {
  const { go } = useGo(true);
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
  // Those still asking are at the top of the screen.
  const devices = room.devices.filter((d) => !d.waiting);
  if (!devices.length) return null;
  return (
    <>
      <h3>Devices in this room</h3>
      <ul className="devices">
        {devices.map((d) => (
          <li key={d.id}>
            <span>
              {d.name}
              <small>{d.connected ? 'Connected' : 'Lost connection'}</small>
            </span>
            <Button variant="quiet" onPress={() => void run(() => hub.device(d.id, false))}>
              Remove
            </Button>
          </li>
        ))}
      </ul>
    </>
  );
}
