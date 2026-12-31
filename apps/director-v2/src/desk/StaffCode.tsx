/** The one code for everybody who helps: what it opens, what they may do, and who has used it. */
import { useState } from 'react';
import type { DeskPage, StaffDevice, StaffJobs } from '@qbsheet/hub-types';
import { Button } from '@qbsheet/ui';
import { useGo } from '../Answers';
import { hub } from '../hub';
import { StaffCard } from '../print/DeskPaper';
import { NeedLettingIn } from '../run/NeedsYou';
import { Code } from '../ui/Code';
import { Icon, type IconName } from '../ui/Icon';
import { Sheet } from '../ui/Sheet';
import { joinPage } from '../ui/words';

const JOBS: { job: keyof StaffJobs; icon: IconName; name: string; about: string }[] = [
  {
    job: 'check_in',
    icon: 'arrive',
    name: 'Check in teams and staff',
    about: 'Several people can do this at once.',
  },
  {
    job: 'help',
    icon: 'buzzer',
    name: 'Help rooms',
    about: 'Answer rooms that ask for you, and move buzzers.',
  },
  {
    job: 'scores',
    icon: 'paper',
    name: 'Type scores from paper',
    about: 'They count at once. Only for games that have no score yet.',
  },
  { job: 'phones', icon: 'phone', name: 'See each school’s contact', about: 'Names and phone numbers.' },
  { job: 'fees', icon: 'tasks', name: 'See what schools owe', about: 'And mark it paid at check-in.' },
  {
    job: 'near',
    icon: 'cloud',
    name: 'Ask to join without the code',
    about: 'For people on the same network as this computer. They type their name, and you press Allow.',
  },
];

export function StaffCodeButton({ view, children }: { view: DeskPage; children: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onPress={() => setOpen(true)}>
        <Icon name="code" /> {children}
      </Button>
      {open && <StaffCode view={view} onClose={() => setOpen(false)} />}
    </>
  );
}

function StaffCode({ view, onClose }: { view: DeskPage; onClose: () => void }) {
  const { run } = useGo();
  const [renewing, setRenewing] = useState(false);
  const { link, code, jobs, devices, joining } = view.sign_in;
  const change = (job: keyof StaffJobs, on: boolean) =>
    void run(() => hub.staff({ set: 'jobs', jobs: { ...jobs, [job]: on } }));
  return (
    <Sheet title="Staff code" wide onClose={onClose}>
      <StaffCard view={view} />
      <div className="staff-code">
        <NeedLettingIn joining={joining} />
        <div className="room-code">
          <Code link={link} />
          <div>
            <p>
              Staff scan this with a phone and pick their name. Then they can check in teams, help rooms or
              keep score.
            </p>
            {code && (
              <p>
                No camera? Go to <b>{joinPage(link)}</b> and type <b className="typed-code">{code}</b>
              </p>
            )}
            <p className="muted">Anyone who scans it gets in, so give it to staff only.</p>
            <div className="actions">
              <Button onPress={() => window.print()}>
                <Icon name="print" /> Print
              </Button>
              <Button onPress={() => setRenewing(true)}>New code</Button>
            </div>
          </div>
        </div>
        {renewing && (
          <div className="staff-renew" role="alert">
            <p>
              Every staff device is signed out, printed staff codes stop working, and nobody can direct from
              another device. Rooms that are keeping score carry on.
            </p>
            <div className="actions">
              <Button
                variant="primary"
                onPress={() =>
                  void run(() => hub.staff({ set: 'new-code' })).then((ok) => ok && setRenewing(false))
                }
              >
                Make a new code
              </Button>
              <Button onPress={() => setRenewing(false)}>Cancel</Button>
            </div>
          </div>
        )}
        <h3>What staff can do</h3>
        <ul className="staff-options">
          {JOBS.map(({ job, icon, name, about }) => (
            <li key={job}>
              <label>
                <input type="checkbox" checked={jobs[job]} onChange={(e) => change(job, e.target.checked)} />
                <Icon name={icon} />
                <span>
                  {name}
                  <small>{about}</small>
                </span>
              </label>
            </li>
          ))}
        </ul>
        {devices.length > 0 && <Devices view={view} devices={devices} />}
      </div>
    </Sheet>
  );
}

function Devices({ view, devices }: { view: DeskPage; devices: StaffDevice[] }) {
  const { run } = useGo();
  const name = (d: StaffDevice) => view.staff.find((p) => p.id === d.person)?.name ?? 'No name yet';
  return (
    <>
      <h3>Signed in</h3>
      <table className="desk-table">
        <thead>
          <tr>
            <th scope="col">Who</th>
            <th scope="col">Can let others in</th>
            <td />
          </tr>
        </thead>
        <tbody>
          {devices.map((d) => (
            <tr key={d.id}>
              <th scope="row">
                {name(d)}
                <small>
                  {d.name}
                  {d.room && `, scoring in ${d.room}`}
                  {!d.connected && ', not connected'}
                </small>
              </th>
              <td>
                <input
                  type="checkbox"
                  aria-label={`${name(d)} can let others in`}
                  checked={d.lead}
                  onChange={(e) =>
                    void run(() => hub.staff({ set: 'lead', device: d.id, on: e.target.checked }))
                  }
                />
              </td>
              <td>
                <Button onPress={() => void run(() => hub.device(d.id, false))}>Sign out</Button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
