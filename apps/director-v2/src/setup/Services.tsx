import { useState, type FormEvent, type ReactNode } from 'react';
import type { LiveStatus, MailboxStatus, RoomsView } from '@qbsheet/hub-types';
import { Button } from '@qbsheet/ui';
import { useGo } from '../Answers';
import { hub } from '../hub';
import { LiveCard } from '../print/LivePaper';
import { Code } from '../ui/Code';
import { Icon, type IconName } from '../ui/Icon';
import { Sheet } from '../ui/Sheet';

const INTERNET: Record<MailboxStatus, string> = {
  on: 'on. Rooms switch to a direct connection where the Wi-Fi allows it.',
  connecting: 'starting…',
  unreachable: 'the QBSheet mailbox cannot be reached. Rooms must be on the same Wi-Fi as this computer.',
  elsewhere:
    'in use elsewhere. This tournament is also open on another computer, and rooms connect to that one.',
  off: 'off.',
};
const LIVE: Record<LiveStatus, string> = {
  off: 'A public page where anyone can follow scores and standings.',
  connecting: 'Connecting…',
  on: 'New scores appear within about 10 seconds.',
  behind: 'The page cannot be reached, so it is out of date.',
  'over-limit': 'The page has used up its Cloudflare allowance and may stop until tomorrow.',
  refused: 'The page does not accept this tournament any more. Set it up again.',
  removed: 'This page was taken down by whoever runs it.',
};
const STATUS_PAGE = 'https://status.qbsheet.com/';
const OLD = 'Your copy of QBSheet Live is out of date. Deploy a new one, then set it up again.';

/** One line about something that uses the internet, with the way to change it at the end. */
export function Service({
  id,
  status,
  icon,
  title,
  about,
  more,
  action,
  onPress,
}: {
  id: string;
  status: string;
  icon: IconName;
  title: string;
  about: string;
  more?: ReactNode;
  action?: string;
  onPress?: () => void;
}) {
  return (
    <div className="service" data-service={id} data-status={status}>
      <Icon name={icon} />
      <p>
        <span role="status">
          <b>{title}</b> {about}
        </span>{' '}
        {more}
        {action && (
          <button type="button" className="link" onClick={onPress}>
            {action}
          </button>
        )}
      </p>
    </div>
  );
}

const Status = () => (
  <>
    <a className="link" href={STATUS_PAGE} target="_blank" rel="noreferrer">
      Check its status
    </a>{' '}
  </>
);

/** During the day, only when rooms on other networks cannot get through. */
export function MailboxDown({ view }: { view: RoomsView | null | undefined }) {
  if (view?.mailbox !== 'unreachable' || view.connect !== 'automatic') return null;
  if (!view.rooms.some((r) => r.way === 'qbsheet')) return null;
  return (
    <Service
      id="internet"
      status="unreachable"
      icon="cloud"
      title="Internet connection:"
      about={INTERNET.unreachable}
      more={<Status />}
    />
  );
}

/** How rooms reach this computer from any network. It needs no setting up. */
export function InternetConnection({ view }: { view: RoomsView }) {
  const { run } = useGo();
  const [open, setOpen] = useState(false);
  const { mailbox, own_mailbox: own } = view;
  if (!mailbox || view.connect !== 'automatic') return null;
  const spare = mailbox === 'on' && own !== null && own.status !== 'on';
  return (
    <>
      <Service
        id="internet"
        status={mailbox}
        icon="cloud"
        title="Internet connection:"
        about={INTERNET[mailbox] + (spare ? ' Your own copy is not answering, so rooms use QBSheet’s.' : '')}
        more={mailbox === 'unreachable' && <Status />}
        action={mailbox === 'elsewhere' ? 'Use it here' : 'Change'}
        onPress={() => (mailbox === 'elsewhere' ? void run(() => hub.mailbox(true)) : setOpen(true))}
      />
      {open && <Internet view={view} onClose={() => setOpen(false)} />}
    </>
  );
}

/** The page for spectators, which has nothing to do with how rooms keep score. */
export function LivePage({ view }: { view: RoomsView }) {
  const { run } = useGo();
  const [open, setOpen] = useState(false);
  const { status, host, old } = view.live;
  // The first time, there is nothing to choose. Without QBSheet's copy it is refused, and the sheet has the other way.
  const start = () => void run(() => hub.live(true)).then(() => setOpen(true));
  return (
    <section className="for-spectators" aria-labelledby="live-title">
      <h2 id="live-title">For spectators</h2>
      <Service
        id="live"
        status={status}
        icon="live"
        title={`QBSheet Live: ${status === 'off' ? 'Off' : 'On'}.`}
        about={old && status === 'on' ? OLD : LIVE[status]}
        action={host ? 'Change' : 'Turn on'}
        onPress={host ? () => setOpen(true) : start}
      />
      {open && <Live view={view} onClose={() => setOpen(false)} />}
    </section>
  );
}

function Internet({ view, onClose }: { view: RoomsView; onClose: () => void }) {
  const { run } = useGo();
  const [deploying, setDeploying] = useState(false);
  const own = view.own_mailbox;
  const then = async (ask: () => Promise<unknown>) => {
    if (await run(ask)) onClose();
  };
  if (deploying)
    return (
      <Sheet title="Use my own connection service" onClose={onClose}>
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
    <Sheet title="Internet connection" onClose={onClose}>
      <div className="fields">
        <p>
          Rooms connect over the internet, and switch to a direct connection where the Wi-Fi allows it. Scores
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
        </footer>
      </div>
    </Sheet>
  );
}

function Live({ view, onClose }: { view: RoomsView; onClose: () => void }) {
  const { run } = useGo();
  const { host, link, status, hosted, ahead, players, over, old } = view.live;
  const [deploying, setDeploying] = useState(false);
  /** The link that was copied. Another one since then has not been. */
  const [copied, setCopied] = useState('');
  if (deploying || !link)
    return (
      <Sheet title="Use my own QBSheet Live" onClose={onClose}>
        <Deploy
          app="qblive-backend-cloudflare"
          secretName="QBLIVE_SETUP_TOKEN"
          action="Use it"
          onDone={async (address, secret) => {
            if (await run(() => hub.setUpLive({ address, secret }))) setDeploying(false);
          }}
        >
          {link
            ? 'The page moves to your own Cloudflare account and gets a new link. The old link stops working.'
            : 'The page goes on your own Cloudflare account.'}
        </Deploy>
      </Sheet>
    );
  const tv = `${link}#tv`;
  return (
    <Sheet title="QBSheet Live" onClose={onClose}>
      <div className="fields">
        <p>{old && status === 'on' ? OLD : LIVE[status]}</p>
        {status !== 'off' && !over && (
          <p className="stay-on">
            <Icon name="alert" />
            Keep the computer running Director on, with its lid open. Live stops updating if it sleeps or
            shuts down.
          </p>
        )}
        <label>
          Link to share
          <span className="with-button">
            <input className="input" readOnly value={link} onFocus={(e) => e.target.select()} />
            <Button
              onPress={() => void navigator.clipboard.writeText(link).then(() => setCopied(link))}
              isDisabled={status === 'off'}
            >
              {copied === link ? 'Copied' : 'Copy link'}
            </Button>
          </span>
        </label>
        {status !== 'off' && (
          <div className="live-code">
            <Code link={link} />
            <div className="live-actions">
              <Button onPress={() => window.print()}>
                <Icon name="print" /> Print
              </Button>
              <a className="link" href={`${link}#board`} target="_blank" rel="noreferrer">
                Projector view
              </a>
              <button
                type="button"
                className="link"
                onClick={() => void navigator.clipboard.writeText(tv).then(() => setCopied(tv))}
              >
                {copied === tv ? 'Copied' : 'Copy TV link'}
              </button>
            </div>
            <LiveCard name={view.name} link={link} />
          </div>
        )}
        <p className="muted">
          Anyone with the link can see team names, rooms, scores, standings and team stats
          {players ? ', and players’ names and stats.' : ', but not player names.'}
        </p>
        <div>
          <label className="check">
            <input
              type="checkbox"
              checked={ahead}
              onChange={(e) => void run(() => hub.liveShows({ set: 'ahead', on: e.target.checked }))}
            />
            Show rounds before they start
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={players}
              onChange={(e) => void run(() => hub.liveShows({ set: 'players', on: e.target.checked }))}
            />
            Show players’ names and stats to everyone
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={over}
              onChange={(e) => void run(() => hub.liveShows({ set: 'over', on: e.target.checked }))}
            />
            The tournament is over, and these are the final results
          </label>
        </div>
        <p className="muted">
          {hosted ? 'QBSheet runs this page. ' : `This page is on your own copy, at ${host}. `}
          <button type="button" className="link" onClick={() => setDeploying(true)}>
            {hosted ? 'Use my own' : 'Set up again'}
          </button>
          {!hosted && (
            <>
              {' or '}
              <button type="button" className="link" onClick={() => void run(hub.hostedLive)}>
                use QBSheet’s
              </button>
              . Either one changes the link.
            </>
          )}
        </p>
        <footer>
          <Button
            variant={status === 'off' ? 'primary' : 'quiet'}
            onPress={() => void run(() => hub.live(status === 'off'))}
          >
            {status === 'off' ? 'Turn on' : 'Turn off'}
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
