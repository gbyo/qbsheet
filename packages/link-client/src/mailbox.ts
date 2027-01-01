/**
 * The internet mailbox, for networks that keep this device and Director apart.
 *
 * Both sides connect out to it, and it carries the same messages as the other routes, sealed with a key
 * made from the room's card. The sealing must match crates/qb-link/src/seal.rs, and the frames must match
 * apps/mailbox/src/messages.ts.
 */
import type { Left } from '@qbsheet/hub-types';
import type { Card } from './card';
import { sha256 } from './hash';
import type { Pipe } from './routes';

export const MAILBOX_URL =
  (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_MAILBOX_URL ??
  'wss://mailbox.qbsheet.com';

/** Whether the mailbox answers at all. Scorer says so when it does not. */
export async function mailboxAnswers(url = MAILBOX_URL): Promise<boolean> {
  try {
    const signal = AbortSignal.timeout(8000);
    return (await fetch(`${url.replace(/^ws/, 'http')}/`, { cache: 'no-store', signal })).ok;
  } catch {
    return false;
  }
}

/** What this device wants Director to have when it returns. */
export interface Parcel {
  /** This device's id. A new parcel replaces its last one. */
  from: string;
  texts: string[];
}
/**
 * Called with the room state Director left, if any. Resolves to what to leave for Director. Call `renew`
 * when there is more to leave, for as long as this connection lasts.
 */
export type WhileAway = (left: Left | null, renew: () => void) => Promise<Parcel | null>;

type Purpose = 'to-director' | 'to-room' | 'state' | 'parcel' | 'name' | 'card' | 'me';

const utf8 = new TextEncoder();
const bytesOf = (hex: string) => Uint8Array.from(hex.match(/../g) ?? [], (h) => parseInt(h, 16));

export function toText(b: Uint8Array): string {
  let raw = '';
  // In pieces, because a call can only take so many arguments.
  for (let i = 0; i < b.length; i += 8192) raw += String.fromCharCode(...b.subarray(i, i + 8192));
  return btoa(raw).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export const fromText = (t: string) =>
  Uint8Array.from(atob(t.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

export interface Sealer {
  close(purpose: Purpose, text: string): Promise<string>;
  open(purpose: Purpose, sealed: string): Promise<string>;
}
export interface Seal extends Sealer {
  slot: string;
}

export async function sealFor(secret: string): Promise<Seal> {
  const raw = bytesOf(secret);
  const slotName = utf8.encode('qbsheet mailbox slot v1/');
  const slot = await crypto.subtle.digest('SHA-256', new Uint8Array([...slotName, ...raw]));
  return {
    slot: Array.from(new Uint8Array(slot, 0, 16), (x) => x.toString(16).padStart(2, '0')).join(''),
    ...(await sealWith(raw, new Uint8Array(), 'qbsheet mailbox key v1')),
  };
}

export async function sealWith(raw: BufferSource, salt: BufferSource, info: string): Promise<Sealer> {
  const base = await crypto.subtle.importKey('raw', raw, 'HKDF', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt, info: utf8.encode(info) },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
  const how = (purpose: Purpose, iv: Uint8Array<ArrayBuffer>) => ({
    name: 'AES-GCM',
    iv,
    additionalData: utf8.encode(purpose),
  });
  return {
    async close(purpose, text) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const sealed = new Uint8Array(await crypto.subtle.encrypt(how(purpose, iv), key, utf8.encode(text)));
      const out = new Uint8Array(12 + sealed.length);
      out.set(iv);
      out.set(sealed, 12);
      return toText(out);
    },
    async open(purpose, sealed) {
      const b = fromText(sealed);
      const plain = await crypto.subtle.decrypt(how(purpose, b.slice(0, 12)), key, b.slice(12));
      return new TextDecoder().decode(plain);
    },
  };
}

/** How long the director's own copy has before the usual one is tried as well. */
const OWN_FIRST_MS = 2000;

/** Use whichever copy of the mailbox Director answers in. Either one is enough. */
export async function openMailboxes(card: Card, signal: AbortSignal, away: WhileAway): Promise<Pipe> {
  if (!card.host) return openMailbox(card, signal, away);
  // Stops the slower one, or both.
  const stop = new AbortController();
  const halt = () => stop.abort();
  signal.addEventListener('abort', halt, { once: true });
  const renewals = new Set<() => void>();
  let hurry = () => {};
  const soon = new Promise<void>((ok) => (hurry = ok));
  const both: WhileAway = (left, renew) => {
    renewals.add(renew);
    hurry();
    return away(left, () => renewals.forEach((r) => r()));
  };
  const local = /^(localhost|127\.0\.0\.1)(:|$)/.test(card.host);
  const own = openMailbox(card, stop.signal, both, `${local ? 'ws' : 'wss'}://${card.host}`);
  own.catch(hurry);
  const usual = (async () => {
    await Promise.race([soon, new Promise((ok) => setTimeout(ok, OWN_FIRST_MS))]);
    if (stop.signal.aborted) throw new Error('Stopped.');
    return openMailbox(card, stop.signal, both);
  })();
  try {
    const pipe = await Promise.any([own, usual]);
    for (const t of [own, usual]) t.then((p) => p !== pipe && p.close()).catch(() => {});
    return pipe;
  } finally {
    signal.removeEventListener('abort', halt);
    halt();
  }
}

/** Resolves once Director is there to talk to. Until then, `away` is called each time the mailbox says so. */
export async function openMailbox(
  card: Card,
  signal: AbortSignal,
  away: WhileAway,
  url = MAILBOX_URL,
): Promise<Pipe> {
  if (!card.mailbox) throw new Error('This card has no mailbox.');
  // Missing on the plain http:// copy that Director serves, which is only used where there is no internet.
  if (!globalThis.crypto?.subtle) throw new Error('This page cannot seal messages.');
  const seal = await sealFor(card.secret);
  if (signal.aborted) throw new Error('Stopped.');
  const ws = new WebSocket(`${url}/v1/${card.mailbox}/${seal.slot}`);

  return new Promise<Pipe>((ok, no) => {
    let open = false;
    let over = false;
    // Sealing takes a moment, and messages must keep their order.
    let sending: Promise<unknown> = Promise.resolve();
    let hearing: Promise<unknown> = Promise.resolve();
    const pipe: Pipe = {
      route: 'mailbox',
      send: (text) => {
        sending = sending
          .then(async () => ws.send(`m${await seal.close('to-director', text)}`))
          .catch(() => end());
      },
      close: () => {
        over = true;
        ws.close();
      },
      onText: () => {},
      onClose: () => {},
    };
    let queued = false;
    const leave = async (left: Left | null) => {
      const parcel = await away(left, renew);
      if (!parcel || over || open) return;
      const tag = sha256(`parcel/${parcel.from}`).slice(0, 32);
      ws.send(`d${tag}.${await seal.close('parcel', JSON.stringify(parcel.texts))}`);
    };
    const renew = () => {
      if (queued || over || open) return;
      queued = true;
      hearing = hearing
        .then(() => {
          queued = false;
          return leave(null);
        })
        .catch(() => end());
    };
    const end = () => {
      if (over) return;
      over = true;
      ws.close();
      if (open) pipe.onClose();
      else no(new Error('The mailbox did not open.'));
    };
    signal.addEventListener('abort', () => !open && end(), { once: true });
    ws.onclose = ws.onerror = end;
    ws.onmessage = (e: MessageEvent<string>) => {
      const [kind, rest] = [e.data[0], e.data.slice(1)];
      if (kind === 'h' && !open) {
        open = true;
        ok(pipe);
      } else if (kind === 'a' && open) {
        // Director went away. Start again, which leaves a parcel for it.
        end();
      } else if (kind === 'a') {
        hearing = hearing
          .then(async () => leave(rest ? (JSON.parse(await seal.open('state', rest)) as Left) : null))
          .catch(end);
      } else if (kind === 'm') {
        hearing = hearing
          .then(async () => {
            const text = await seal.open('to-room', rest);
            if (!over) pipe.onText(text);
          })
          .catch(end);
      }
    };
  });
}
