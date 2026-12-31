/** A tournament's own screens, for somebody the director lets direct from this device. */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Directing, readCard, type DirectingState } from '@qbsheet/link-client';
import BrandLogo from '../../BrandLogo';
import { rememberDirecting, takeCode } from './capture';
import { serve, SHELL } from './frame';
import './directing.css';

const STARTING: DirectingState = { status: 'connecting', tournament: null, pages: null };

async function begin(): Promise<Directing> {
  const directing = await Directing.start();
  const code = takeCode();
  const card = code === null ? null : readCard(code);
  if (card) {
    rememberDirecting(true);
    await directing.join(card);
  }
  return directing;
}
let started: Promise<Directing> | null = null;

export default function DirectingPage() {
  const [directing, setDirecting] = useState<Directing | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    started ??= begin();
    started.then(setDirecting, () => setFailed(true));
  }, []);
  const state = useSyncExternalStore(
    directing?.subscribe ?? (() => () => {}),
    directing?.getState ?? (() => STARTING),
  );
  const leave = useCallback(() => {
    rememberDirecting(false);
    void (directing?.leave() ?? Promise.resolve()).finally(() => window.location.reload());
  }, [directing]);

  const { status, tournament, pages } = state;
  const over = status === 'refused' || status === 'none';
  if (directing && pages && !over && status !== 'version')
    return <Frame key={pages.name} directing={directing} state={state} onLeave={leave} />;
  const reload = (
    <button type="button" className="shell-button is-primary" onClick={() => window.location.reload()}>
      Reload
    </button>
  );
  const out = (words: string) => (
    <button type="button" className="shell-button is-primary" onClick={leave}>
      {words}
    </button>
  );
  if (failed) return <Say title="This page did not load">{reload}</Say>;
  if (over)
    return (
      <Say
        title="This device cannot direct"
        about="The code was already used or ran out, or the director removed this device. Ask the director for a new code."
      >
        {out('Go to the scoresheet')}
      </Say>
    );
  if (status === 'version')
    return (
      <Say title="This page is out of date" about="Reload it to get the version that the laptop uses.">
        {reload}
      </Say>
    );
  if (status === 'director-old')
    return (
      <Say
        title="Director needs an update"
        about="The version on the laptop cannot be used from another device."
      >
        {out('Leave')}
      </Say>
    );
  return (
    <Say
      title={tournament ?? 'Connecting'}
      about={
        status === 'away'
          ? 'The laptop cannot be reached. Check that it is on and connected to the internet. Trying again…'
          : 'Connecting to the laptop…'
      }
    >
      {status === 'away' && out('Leave')}
    </Say>
  );
}

function Say({ title, about, children }: { title: string; about?: string; children?: ReactNode }) {
  return (
    <main className="shell directing-say">
      <BrandLogo className="shell-brand-logo" />
      <h1>{title}</h1>
      {about && <p role="status">{about}</p>}
      {children}
    </main>
  );
}

function Frame({
  directing,
  state,
  onLeave,
}: {
  directing: Directing;
  state: DirectingState;
  onLeave: () => void;
}) {
  const stop = useRef<(() => void) | null>(null);
  const { tournament, pages } = state;
  useEffect(() => {
    if (tournament) document.title = tournament;
  }, [tournament]);
  useEffect(() => () => stop.current?.(), []);
  return (
    <iframe
      className="directing-frame"
      title={tournament ?? 'QBSheet Director'}
      // Without allow-same-origin it has a site of its own, and nothing stored there or here is shared.
      sandbox="allow-scripts allow-forms"
      // Copying a room's link.
      allow="clipboard-write *"
      srcDoc={SHELL}
      onLoad={(e) => {
        if (!pages) return;
        stop.current?.();
        const { port1, port2 } = new MessageChannel();
        stop.current = serve(port1, directing, onLeave);
        // It has no origin to name. The port goes to this frame and nowhere else.
        e.currentTarget.contentWindow?.postMessage({ script: pages.script, style: pages.style }, '*', [
          port2,
        ]);
      }}
    />
  );
}
