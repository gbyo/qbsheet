/** How requests reach the hub: straight to it from its own window, or through the page around this one. */
import type { Refusal } from '@qbsheet/hub-types';
import { AWAY, port, type FromPage, type ToPage } from './away';

export class Refused extends Error {
  constructor(readonly refusal: Refusal) {
    super(refusal.message);
  }
}
const no = (message: string): Refusal => ({ message, can_force: false, newer: null });

export interface Watching {
  /**
   * A frame as the hub sent it, and when that was if it may be old. `kept` is one this device saved, which the
   * hub has not yet sent again.
   */
  onFrame: (text: string, at: number | null, kept: boolean) => void;
  /** The hub has stopped answering. */
  onLost: () => void;
}
export interface Watcher {
  look(what: string): void;
  stop(): void;
}

// ---- From the hub's own window.

/** The hub opens this page with its token after the `#`. Keep it for reloads and take it out of sight. */
function takeToken(): string {
  const given = /[#&]token=([\w-]+)/.exec(location.hash)?.[1];
  if (given) {
    sessionStorage.setItem('hub-token', given);
    history.replaceState(null, '', location.pathname);
  }
  return sessionStorage.getItem('hub-token') ?? '';
}
const TOKEN = AWAY ? '' : takeToken();

/** The whole response, for a request that only the hub's own window makes. */
export async function fetchHere(route: string, body?: unknown): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(`api${route}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
      body: body === undefined || body instanceof Blob ? body : JSON.stringify(body),
    });
  } catch {
    throw new Refused(no('Director stopped responding. Nothing was changed.'));
  }
  if (response.ok) return response;
  const refusal = (await response.json().catch(() => null)) as Refusal | null;
  throw new Refused(refusal ?? no('Director could not do that.'));
}

function watchHere(first: string, { onFrame, onLost }: Watching): Watcher {
  let [what, over] = [first, false];
  let socket: WebSocket;
  let retry: ReturnType<typeof setTimeout>;
  const connect = () => {
    const address = new URL(`api/watch?token=${TOKEN}`, location.href);
    address.protocol = address.protocol === 'https:' ? 'wss:' : 'ws:';
    address.hash = '';
    socket = new WebSocket(address);
    socket.onopen = () => socket.send(what);
    socket.onmessage = (e: MessageEvent<string>) => !over && onFrame(e.data, null, false);
    socket.onclose = () => {
      if (over) return;
      onLost();
      retry = setTimeout(connect, 700);
    };
  };
  connect();
  return {
    look(next) {
      what = next;
      if (socket.readyState === WebSocket.OPEN) socket.send(what);
    },
    stop() {
      over = true;
      clearTimeout(retry);
      socket.close();
    },
  };
}

// ---- From a device somewhere else.

let count = 0;
let there = true;
const asked = new Map<number, { ok: (body: unknown) => void; no: (why: Refused) => void }>();
const watchers = new Map<number, Watching>();

function hear(m: FromPage) {
  if (m.t === 'shown') watchers.get(m.n)?.onFrame(m.text, m.at, m.kept === true);
  else if (m.t === 'there') {
    there = m.there;
    if (!there) watchers.forEach((w) => w.onLost());
  } else {
    const waiting = asked.get(m.n);
    asked.delete(m.n);
    if (m.ok) waiting?.ok(m.body);
    else waiting?.no(new Refused(m.body as Refusal));
  }
}
const outside = AWAY ? port() : undefined;
if (outside) outside.onmessage = (e: MessageEvent<FromPage>) => hear(e.data);
const say = (m: ToPage) => outside?.postMessage(m);

const askAway = (route: string, body?: unknown) =>
  new Promise<unknown>((ok, no) => {
    const n = (count += 1);
    asked.set(n, { ok, no });
    say({ t: 'ask', n, route, body });
  });

/** A number is never used again, so what is still on its way to a screen that closed reaches no other one. */
let views = 0;

function watchAway(first: string, watching: Watching): Watcher {
  const n = (views += 1);
  const { onFrame, onLost } = watching;
  watchers.set(n, {
    onFrame: (text, at, kept) => {
      onFrame(text, at, kept);
      if (!there) onLost();
    },
    onLost,
  });
  const look = (what: string) => say({ t: 'look', n, what: JSON.parse(what) });
  look(first);
  if (!there) onLost();
  return {
    look,
    stop() {
      watchers.delete(n);
      say({ t: 'look', n, what: null });
    },
  };
}

/** Stop directing from this device. */
export const leave = () => say({ t: 'leave' });

export const request: (route: string, body?: unknown) => Promise<unknown> = AWAY
  ? askAway
  : async (route, body) => (await fetchHere(route, body)).json();
export const watchHub = AWAY ? watchAway : watchHere;
