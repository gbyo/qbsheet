/** Who can direct from another device, and the code that lets one in. See docs/director-v2/SPEC.md, section 6.18. */
import { useEffect, useState, type FormEvent } from 'react';
import type { DeskPage, Director } from '@qbsheet/hub-types';
import { Button } from '@qbsheet/ui';
import { useGo } from '../Answers';
import { hub } from '../hub';
import { Code } from '../ui/Code';
import { Icon } from '../ui/Icon';
import { Sheet } from '../ui/Sheet';
import { useFocus } from '../ui/useFocus';

export function DirectorsButton({ view }: { view: DeskPage }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onPress={() => setOpen(true)}>
        <Icon name="phone" /> Let someone direct
      </Button>
      {open && <Directors view={view} onClose={() => setOpen(false)} />}
    </>
  );
}

function Directors({ view, onClose }: { view: DeskPage; onClose: () => void }) {
  const { run } = useGo();
  const field = useFocus<HTMLInputElement>();
  const [name, setName] = useState('');
  const all = view.sign_in.directors;
  const waiting = all.find((d) => d.link !== null);
  const make = (e: FormEvent) => {
    e.preventDefault();
    if (name.trim()) void run(() => hub.staff({ set: 'direct', name })).then((ok) => ok && setName(''));
  };
  return (
    <Sheet title="Let someone direct" wide onClose={onClose}>
      <div className="staff-code">
        <p>
          They can do what you can from their own phone or computer, except files, printing and how rooms
          connect.
        </p>
        <form className="direct-who" onSubmit={make}>
          <label>
            Who
            <input
              ref={field}
              className="input"
              list="direct-staff"
              maxLength={60}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <datalist id="direct-staff">
            {view.staff.map((p) => (
              <option key={p.id} value={p.name} />
            ))}
          </datalist>
          <Button type="submit" variant={waiting ? 'secondary' : 'primary'} isDisabled={!name.trim()}>
            Make a code
          </Button>
        </form>
        {waiting?.link && <OneUse key={waiting.place} director={waiting} link={waiting.link} />}
        {all.some((d) => d.device !== null) && <Allowed all={all.filter((d) => d.device !== null)} />}
      </div>
    </Sheet>
  );
}

function OneUse({ director, link }: { director: Director; link: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <div className="room-code direct-code">
      <Code link={link} />
      <div>
        <p>
          Scan this with <b>{director.name}</b>’s phone. It works once, for 10 minutes.
        </p>
        <p>For a computer without a camera, send this link. Whoever opens it first can direct.</p>
        <div className="actions">
          <Button onPress={() => void navigator.clipboard.writeText(link).then(() => setCopied(true))}>
            <Icon name={copied ? 'check' : 'link'} /> {copied ? 'Copied' : 'Copy link'}
          </Button>
        </div>
      </div>
    </div>
  );
}

function Allowed({ all }: { all: Director[] }) {
  const { run } = useGo();
  return (
    <>
      <h3>Can direct</h3>
      <table className="desk-table">
        <thead>
          <tr>
            <th scope="col">Who</th>
            <td />
          </tr>
        </thead>
        <tbody>
          {all.map((d) => (
            <tr key={d.place}>
              <th scope="row">
                {d.name}
                <small>
                  {d.device}
                  {!d.connected && ', not connected'}
                </small>
              </th>
              <td>
                <Button
                  aria-label={`Remove ${d.name}`}
                  onPress={() => void run(() => hub.staff({ set: 'end-direct', place: d.place }))}
                >
                  Remove
                </Button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
