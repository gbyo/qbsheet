/**
 * What the staff code opens: who you are, where you work, and the jobs the director shares. Everything here
 * works without a connection, except going into a room. See docs/director-v2/SPEC.md, section 6.15.
 */
import { useState, type FormEvent } from 'react';
import type { StaffState } from '@qbsheet/hub-types';
import type { RoomLink } from '@qbsheet/link-client';
import BrandLogo from '../../BrandLogo';
import NativeDialog from '../../app/NativeDialog';
import QrScannerDialog from '../../app/QrScannerDialog';
import { parseScannedQbsheetCode, readScannedQbsheetCode } from '../../app/ScannedQbsheetCode';
import ControlIcon, { type ControlIconName } from '../../scorer/ControlIcon';
import { clockTime } from '../directorGame';
import RoomStatus from '../RoomStatus';
import type { Room } from '../useRoomLink';
import CheckInJob from './CheckInJob';
import { useChime } from '@qbsheet/ui/chime';
import { callSound, rememberCallSound } from './callSound';
import HelpJob from './HelpJob';
import { myName, rememberName } from './myName';
import PaperJob from './PaperJob';
import WhoAreYou from './WhoAreYou';
import '../director-room.css';
import './staff.css';

type Job = 'check-in' | 'help' | 'paper' | 'rooms';
export type Act = RoomLink['act'];

const TITLES: Record<Job, string> = {
  'check-in': 'Check in',
  help: 'Help rooms',
  paper: 'Type paper scores',
  rooms: 'Score a room',
};

export default function StaffPage(props: {
  room: Room;
  onOther: () => void;
  onTypeCode: () => void;
  onLeave: () => void;
}) {
  const { room, onOther, onTypeCode, onLeave } = props;
  const { link, state } = room;
  const { staff } = state;
  const [job, setJob] = useState<Job | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [sound, setSound] = useState(callSound);
  useChime(staff?.jobs.help ? staff.calls.map((c) => `${c.room} ${c.at}`) : null, sound);
  const act: Act = async (a) => link?.act(a);
  const open = (next: Job | null) => {
    setJob(next);
    window.scrollTo?.({ top: 0 });
  };
  // The director can take a job away while it is on the screen.
  const jobs = staff ? jobsOf(staff) : [];
  const shown = job && jobs.some((j) => j.job === job) ? job : null;
  // Signed out, so nothing done here would be sent.
  const out = state.status === 'refused';
  const naming = !out && staff !== null && (staff.me === null || renaming);
  const me = staff?.people.find((p) => p.id === staff.me);

  return (
    <main className="shell director-room staff-page">
      <header className="director-room-head">
        <BrandLogo className="shell-brand-logo" />
        <div>
          <h1>{staff?.tournament ?? 'Joining the tournament'}</h1>
          <p>{me ? me.name : 'Staff'}</p>
        </div>
        <RoomStatus room={room} onScan={() => setScanning(true)} onTypeCode={onTypeCode} />
      </header>
      {state.problem && (
        <p className="room-notice room-problem" role="alert">
          {state.problem}
        </p>
      )}
      {!staff && state.status === 'waiting' && <Waiting onName={(name) => void link?.introduce(name)} />}
      {naming && (
        <WhoAreYou
          staff={staff}
          onDone={(a) => {
            void act(a);
            setRenaming(false);
          }}
          onCancel={renaming ? () => setRenaming(false) : undefined}
        />
      )}
      {staff && !naming && !out && (
        <>
          <Joining staff={staff} act={act} />
          {shown ? (
            <>
              <div className="staff-job-head">
                <h2>{TITLES[shown]}</h2>
                <button type="button" className="shell-button" onClick={() => open(null)}>
                  <ControlIcon name="undo" />
                  All jobs
                </button>
              </div>
              {shown === 'check-in' && <CheckInJob staff={staff} act={act} />}
              {shown === 'help' && (
                <HelpJob
                  staff={staff}
                  act={act}
                  sound={sound}
                  onSound={(on) => {
                    rememberCallSound(on);
                    setSound(on);
                  }}
                />
              )}
              {shown === 'paper' && <PaperJob staff={staff} act={act} />}
              {shown === 'rooms' && <Rooms room={room} staff={staff} />}
            </>
          ) : (
            <>
              <Duties room={room} staff={staff} />
              <ul className="room-ways staff-jobs">
                {jobs.map((j) => (
                  <li key={j.job}>
                    <button type="button" onClick={() => open(j.job)}>
                      <ControlIcon name={j.icon} />
                      <span>
                        <b>{TITLES[j.job]}</b>
                        <small>{j.about}</small>
                      </span>
                      <ControlIcon name="next" />
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
      <footer>
        {staff && !naming && !out && (
          <button type="button" className="shell-button shell-button-quiet" onClick={() => setRenaming(true)}>
            <ControlIcon name="pencil" />
            Change who you are
          </button>
        )}
        <button type="button" className="shell-button shell-button-quiet" onClick={onOther}>
          <ControlIcon name="play" />
          Score a different game
        </button>
        <button type="button" className="shell-button shell-button-quiet" onClick={() => setLeaving(true)}>
          <ControlIcon name="leave" />
          Sign out
        </button>
      </footer>
      {leaving && (
        <NativeDialog title="Sign out?" onClose={() => setLeaving(false)} className="room-dialog">
          {state.acts + state.unsent > 0 && (
            <p className="room-problem">
              The director does not have everything done here yet. If you sign out now, it will not be sent.
            </p>
          )}
          <p>To come back, scan the staff code again.</p>
          <div className="room-buttons">
            <button
              type="button"
              className="shell-button room-button"
              data-dialog-autofocus
              onClick={() => setLeaving(false)}
            >
              Stay signed in
            </button>
            <button type="button" className="shell-button room-button is-destructive" onClick={onLeave}>
              <ControlIcon name="leave" />
              Sign out
            </button>
          </div>
        </NativeDialog>
      )}
      {scanning && (
        <QrScannerDialog
          onClose={() => setScanning(false)}
          onType={onTypeCode}
          onDecoded={(text) =>
            parseScannedQbsheetCode(text).kind === 'room-card'
              ? readScannedQbsheetCode(text, setScanning, ignore)
              : 'That is not a staff code or a room’s code. Ask the director for the staff code.'
          }
        />
      )}
    </main>
  );
}

const ignore = () => undefined;

function jobsOf(s: StaffState): { job: Job; icon: ControlIconName; about: string }[] {
  const teams = s.schools.flatMap((x) => x.teams);
  const here = teams.filter((t) => t.here).length;
  const waiting = s.calls.filter((c) => !c.coming).length;
  const calls = waiting ? `${count(waiting, 'room needs', 'rooms need')} somebody` : 'No room needs help';
  const round = s.round && `Round ${s.round.round}: ${s.round.done} of ${s.round.games} games finished`;
  const all: { job: Job; icon: ControlIconName; about: string; on: boolean }[] = [
    {
      job: 'check-in',
      icon: 'check',
      about: `${here} of ${count(teams.length, 'team', 'teams')} here`,
      on: s.jobs.check_in,
    },
    {
      job: 'help',
      icon: 'message',
      about: waiting || !round ? calls : round,
      on: s.jobs.help,
    },
    {
      job: 'paper',
      icon: 'keyboard',
      about: s.paper.length ? `${count(s.paper.length, 'score', 'scores')} to type` : 'No scores to type yet',
      on: s.jobs.scores,
    },
    { job: 'rooms', icon: 'form', about: 'Use this device as a room’s scoresheet', on: true },
  ];
  return all.filter((j) => j.on);
}

export const count = (n: number, one: string, more: string) => `${n} ${n === 1 ? one : more}`;

/** The director sees this name beside the request. */
function Waiting({ onName }: { onName: (name: string) => void }) {
  const [name, setName] = useState(myName);
  const [sent, setSent] = useState('');
  const send = (e: FormEvent) => {
    e.preventDefault();
    rememberName(name);
    setSent(name.trim());
    onName(name.trim());
  };
  return (
    <form className="room-card staff-form" onSubmit={send}>
      <label className="shell-label" htmlFor="waiting-name">
        Your name
      </label>
      <input
        id="waiting-name"
        className="shell-input"
        value={name}
        autoComplete="name"
        autoCapitalize="words"
        maxLength={60}
        onChange={(e) => setName(e.target.value)}
      />
      {sent && <p role="status">The director sees that {sent} is asking.</p>}
      <button
        type="submit"
        className="shell-button room-button is-primary"
        disabled={!name.trim() || name.trim() === sent}
      >
        <ControlIcon name="next" />
        Tell the director
      </button>
    </form>
  );
}

/** For somebody the director trusts to let others in. */
function Joining({ staff, act }: { staff: StaffState; act: Act }) {
  if (!staff.lead || !staff.joining.length) return null;
  return (
    <section className="room-card">
      <h2 className="room-title">
        <ControlIcon name="players" />
        Asking to join
      </h2>
      <ul className="staff-list">
        {staff.joining.map((j) => (
          <li key={j.device}>
            <p>
              <b>{j.name}</b>
              <small>{j.room_name || 'Staff'}</small>
              {j.number && (
                <>
                  <span className="staff-number">{j.number}</span>
                  <small>Allow them only if their screen shows this number.</small>
                </>
              )}
            </p>
            <div className="staff-pair">
              <button
                type="button"
                className="shell-button is-primary"
                onClick={() => void act({ do: 'join', device: j.device, allow: true })}
              >
                Allow
              </button>
              <button
                type="button"
                className="shell-button"
                onClick={() => void act({ do: 'join', device: j.device, allow: false })}
              >
                Don’t allow
              </button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Going to a room needs Director, because it says whether another device is there. */
function useGo(room: Room) {
  const [going, setGoing] = useState<number | null>(null);
  const [lost, setLost] = useState(false);
  const go = async (id: number) => {
    setGoing(id);
    setLost(false);
    const went = await room.link?.go(id);
    setGoing(null);
    setLost(!went);
  };
  const problem = lost && (
    <p className="room-problem" role="alert">
      This device is not connected, so it cannot open the room. Scan the code on the room’s desk card, or try
      again.
    </p>
  );
  return { go, going, problem };
}

/** Where this person works, the next one first. */
function Duties({ room, staff }: { room: Room; staff: StaffState }) {
  const { go, going, problem } = useGo(room);
  const left = staff.duties.filter((d) => !d.done);
  if (!left.length) return null;
  const [next, ...later] = left;
  const place = staff.rooms.find((r) => r.id === next.room);
  return (
    <section className="room-card staff-duty">
      <h2>
        {next.room_name}
        <small>
          Round {next.round}
          {next.planned !== null && `, ${clockTime(next.planned)}`}
        </small>
      </h2>
      <p>
        You are the {next.job.toLowerCase()}
        {next.teams[0] && ` for ${next.teams[0]} and ${next.teams[1]}`}.
      </p>
      {place?.scores && place.taken && <p>Another device is keeping score there.</p>}
      {place?.scores && (
        <button
          type="button"
          className={`shell-button room-button${place.taken ? '' : ' is-primary'}`}
          disabled={going !== null}
          onClick={() => void go(next.room)}
        >
          <ControlIcon name="play" />
          {going !== null
            ? 'Opening…'
            : place.taken
              ? 'Score on this device instead'
              : `Score in ${next.room_name}`}
        </button>
      )}
      {problem}
      {later.length > 0 && (
        <details>
          <summary>Later rounds</summary>
          <ul>
            {later.map((d) => (
              <li key={`${d.round} ${d.room} ${d.job}`}>
                Round {d.round}: {d.room_name}, {d.job.toLowerCase()}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

function Rooms({ room, staff }: { room: Room; staff: StaffState }) {
  const { go, going, problem } = useGo(room);
  return (
    <>
      {problem}
      <ul className="room-ways">
        {staff.rooms.map((r) => (
          <li key={r.id}>
            <button type="button" disabled={!r.scores || going !== null} onClick={() => void go(r.id)}>
              <ControlIcon name={r.scores ? 'form' : 'file'} />
              <span>
                <b>{r.name}</b>
                {!r.scores && <small>Keeps score on paper</small>}
                {r.scores && r.taken && <small>Has a device. The director is asked first.</small>}
              </span>
              {r.scores && <ControlIcon name="next" />}
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}
