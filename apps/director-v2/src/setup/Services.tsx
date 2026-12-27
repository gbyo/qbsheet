import { useState, type FormEvent, type ReactNode } from 'react';
import type { LiveStatus, MailboxStatus, RoomsView } from '@qbsheet/hub-types';
import { Button } from '@qbsheet/ui';
import { useGo } from '../Answers';
import { hub } from '../hub';
import { Icon, type IconName } from '../ui/Icon';
import { Sheet } from '../ui/Sheet';

const BACKUP: Record<MailboxStatus, string> = {
  on: 'Rooms switch to this if the Wi-Fi fails.',
  connecting: 'Connecting to the internet…',
  unreachable: 'No internet. Rooms must be on the same Wi-Fi as this computer.',
  elsewhere: 'This tournament is also open on another computer, which has the backup connection.',
  off: 'Rooms must be on the same Wi-Fi as this computer.',
};
const LIVE: Record<LiveStatus, string> = {
  off: 'A public page where anyone can follow scores and standings.',
  connecting: 'Connecting…',
  on: 'New scores appear within about 10 seconds.',
  behind: 'The page cannot be reached, so it is out of date.',
  'over-limit': 'The page has used up its Cloudflare allowance and may stop until tomorrow.',
  refused: 'The page does not accept this tournament any more. Set it up again.',
};

/** One line about something that uses the internet, with the way to change it at the end. */
export function Service({
  id,
  status,
  icon,
  title,
  about,
  action,
  onPress,
}: {
  id: string;
  status: string;
  icon: IconName;
  title: string;
  about: string;
  action: string;
  onPress: () => void;
}) {
  return (
    <div className="service screen-only" data-service={id} data-status={status}>
      <Icon name={icon} />
      <p>
        <span role="status">
          <b>{title}</b> {about}
        </span>{' '}
        <button type="button" className="link" onClick={onPress}>
          {action}
        </button>
      </p>
    </div>
  );
}

/** The connection rooms switch to by themselves. It needs no setting up. */
export function BackupConnection({ view }: { view: RoomsView }) {
  const { run } = useGo();
  const [open, setOpen] = useState(false);
  const { mailbox, own_mailbox: own } = view;
  if (!mailbox) return null;
  const spare = mailbox === 'on' && own !== null && own.status !== 'on';
  return (
    <>
      <Service
        id="backup"
        status={mailbox}
        icon="cloud"
        title={`Backup connection: ${mailbox === 'off' ? 'Off' : 'On'}.`}
        about={BACKUP[mailbox] + (spare ? ' Your own copy is not answering, so rooms use QBSheet’s.' : '')}
        action={mailbox === 'elsewhere' ? 'Use it here' : 'Change'}
        onPress={() => (mailbox === 'elsewhere' ? void run(() => hub.mailbox(true)) : setOpen(true))}
      />
      {open && <Backup view={view} onClose={() => setOpen(false)} />}
    </>
  );
}

/** The page for spectators, which has nothing to do with how rooms keep score. */
export function LivePage({ view }: { view: RoomsView }) {
  const [open, setOpen] = useState(false);
  const { status, host } = view.live;
  return (
    <section className="for-spectators screen-only" aria-labelledby="live-title">
      <h2 id="live-title">For spectators</h2>
      <Service
        id="live"
        status={status}
        icon="live"
        title={`QBSheet Live: ${status === 'off' ? 'Off' : 'On'}.`}
        about={LIVE[status]}
        action={host ? 'Change' : 'Set up'}
        onPress={() => setOpen(true)}
      />
      {open && <Live view={view} onClose={() => setOpen(false)} />}
    </section>
  );
}

function Backup({ view, onClose }: { view: RoomsView; onClose: () => void }) {
  const { run } = useGo();
  const [deploying, setDeploying] = useState(false);
  const own = view.own_mailbox;
  const off = view.mailbox === 'off';
  const then = async (ask: () => Promise<unknown>) => {
    if (await run(ask)) onClose();
  };
  if (deploying)
    return (
      <Sheet title="Use my own backup connection" onClose={onClose}>
        <Deploy
          app="mailbox"
          secretName="SETUP_SECRET"
          action="Use it"
          onDone={(address, secret) => then(() => hub.ownMailbox({ address, secret }))}
        >
          Rooms will use your copy first, and QBSheet’s if yours fails. Room cards you have already printed
          still work.
        </Deploy>
      </Sheet>
    );
  return (
    <Sheet title="Backup connection" onClose={onClose}>
      <div className="fields">
        <p>
          If a room cannot connect to this computer directly, it connects over the internet instead. Scores
          and names are encrypted on the way.
        </p>
        {own && (
          <p>
            Rooms use your own copy first, at <b>{own.host}</b>, and QBSheet’s if it fails.
          </p>
        )}
        <footer>
          {own ? (
            <Button variant="quiet" onPress={() => void then(() => hub.ownMailbox(null))}>
              Stop using my own
            </Button>
          ) : (
            <Button variant="quiet" onPress={() => setDeploying(true)}>
              Use my own
            </Button>
          )}
          <Button onPress={() => void then(() => hub.mailbox(off))}>{off ? 'Turn on' : 'Turn off'}</Button>
        </footer>
      </div>
    </Sheet>
  );
}

function Live({ view, onClose }: { view: RoomsView; onClose: () => void }) {
  const { run } = useGo();
  const { host, link, status } = view.live;
  const [again, setAgain] = useState(false);
  const [copied, setCopied] = useState(false);
  if (!host || !link || again)
    return (
      <Sheet title="Set up QBSheet Live" onClose={onClose}>
        <Deploy
          app="qblive-backend-cloudflare"
          secretName="QBLIVE_SETUP_TOKEN"
          action="Turn on"
          onDone={async (address, secret) => {
            if (await run(() => hub.setUpLive({ address, secret }))) setAgain(false);
          }}
        >
          Anyone with the link can see team names, rooms, scores and standings, but not player names.
        </Deploy>
      </Sheet>
    );
  return (
    <Sheet title="QBSheet Live" onClose={onClose}>
      <div className="fields">
        <p>{LIVE[status]}</p>
        <label>
          Link to share
          <input className="input" readOnly value={link} onFocus={(e) => e.target.select()} />
        </label>
        <footer>
          <Button variant="quiet" onPress={() => setAgain(true)}>
            Set up again
          </Button>
          <Button onPress={() => void run(() => hub.live(status === 'off'))}>
            {status === 'off' ? 'Turn on' : 'Turn off'}
          </Button>
          <Button
            variant="primary"
            onPress={() => void navigator.clipboard.writeText(link).then(() => setCopied(true))}
          >
            {copied ? 'Copied' : 'Copy link'}
          </Button>
        </footer>
      </div>
    </Sheet>
  );
}

const newSecret = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(20)), (b) => (b % 32).toString(32)).join('');

/** Put a copy of a service in the director's own Cloudflare account, and tell Director where it is. */
function Deploy({
  app,
  secretName,
  action,
  onDone,
  children,
}: {
  app: string;
  secretName: string;
  action: string;
  onDone: (address: string, secret: string) => Promise<void>;
  children: ReactNode;
}) {
  const [secret, setSecret] = useState(newSecret);
  const [address, setAddress] = useState('');
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const repository = `https://github.com/gbyo/qbsheet/tree/main/apps/${app}`;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    await onDone(address, secret);
    setBusy(false);
  };
  return (
    <form className="fields deploy" onSubmit={(e) => void submit(e)}>
      <p>{children}</p>
      <ol>
        <li>
          <label>
            Copy this secret. You need it again to use the same copy for another tournament.
            <span className="with-button">
              <input
                className="input"
                aria-label="Setup secret"
                value={secret}
                onChange={(e) => {
                  setSecret(e.target.value);
                  setCopied(false);
                }}
              />
              <Button onPress={() => void navigator.clipboard.writeText(secret).then(() => setCopied(true))}>
                {copied ? 'Copied' : 'Copy'}
              </Button>
            </span>
          </label>
        </li>
        <li>
          <a
            className="link"
            href={`https://deploy.workers.cloudflare.com/?url=${repository}`}
            target="_blank"
            rel="noreferrer"
          >
            Deploy to Cloudflare
          </a>
          . You need a free Cloudflare account and a GitHub account. Paste the secret where it asks for{' '}
          <code>{secretName}</code>.
        </li>
        <li>
          <label>
            Paste the address it gives you.
            <input
              className="input"
              value={address}
              placeholder="https://….workers.dev"
              onChange={(e) => setAddress(e.target.value)}
            />
          </label>
        </li>
      </ol>
      <footer>
        <Button type="submit" variant="primary" isDisabled={busy || !address.trim() || !secret.trim()}>
          {busy ? 'Checking…' : action}
        </Button>
      </footer>
    </form>
  );
}
