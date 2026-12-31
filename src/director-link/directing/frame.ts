/**
 * Director's pages, running here in a frame that is cut off from the rest of this site. They came from the laptop,
 * so they get a port to ask through and cannot reach the games that Scorer keeps in this browser.
 */
import { NotDone, type Directing } from '@qbsheet/link-client';

/** Must match apps/director-v2/src/away.ts. */
type ToPage =
  | { t: 'ask'; n: number; route: string; body?: unknown }
  | { t: 'look'; n: number; what: unknown }
  | { t: 'leave' };
type FromPage =
  | { t: 'answer'; n: number; ok: boolean; body: unknown }
  | { t: 'shown'; n: number; text: string; at: number; kept?: boolean }
  | { t: 'there'; there: boolean };

/** It waits for its script, which comes with the port. */
export const SHELL = `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>QBSheet Director</title>
</head>
<body>
<div id="root"></div>
<script>
addEventListener('message', (e) => {
  if (e.source !== parent) return;
  window.qbsheet = { port: e.ports[0] };
  for (const [kind, text] of [['style', e.data.style], ['script', e.data.script]]) {
    const part = document.createElement(kind);
    part.textContent = text;
    document.head.append(part);
  }
}, { once: true });
</script>
</body>
</html>`;

/** Answer what the pages ask. Returns how to stop. */
export function serve(port: MessagePort, directing: Directing, onLeave: () => void): () => void {
  const say = (m: FromPage) => port.postMessage(m);
  const views = new Set<number>();
  port.onmessage = ({ data: m }: MessageEvent<ToPage>) => {
    if (m.t === 'leave') return onLeave();
    if (m.t === 'ask') {
      directing.ask(m.route, m.body).then(
        (body) => say({ t: 'answer', n: m.n, ok: true, body }),
        (e: unknown) => {
          const refusal =
            e instanceof NotDone ? e.refusal : { message: String(e), can_force: false, newer: null };
          say({ t: 'answer', n: m.n, ok: false, body: refusal });
        },
      );
      return;
    }
    if (m.what === null) {
      views.delete(m.n);
      return directing.lookAway(m.n);
    }
    views.add(m.n);
    directing.look(m.n, m.what, (seen) => say({ t: 'shown', n: m.n, ...seen }));
  };
  const there = () => say({ t: 'there', there: directing.getState().status === 'connected' });
  const stop = directing.subscribe(there);
  there();
  return () => {
    stop();
    port.close();
    views.forEach((n) => directing.lookAway(n));
  };
}
