/**
 * Joining a room by typing the code on its desk card.
 *
 * The code only finds the right Director. The service in between can read and change what is said here, so
 * both sides make fresh keys and show a number made from everything that was said. The director compares
 * them, and only then is the room's card sent, sealed. The steps must match crates/qb-link/src/asking.rs.
 */
import { readCard, type Card } from './card';
import { fromText, MAILBOX_URL, sealWith, toText } from './mailbox';

/** Must match CODE in apps/mailbox/src/messages.ts. */
const CODE = /^[2346789BCDFGHJKMPQRTVWXY]{6}$/;
/** Must match VERSION and OLDEST in crates/qb-link/src/asking.rs. */
const VERSION = 1;
const OLDEST = 1;
/** How long to wait for a program to answer. */
const PATIENCE_MS = 15_000;
/** Networks forget a connection that says nothing. The service answers this without waking up. */
const PING_MS = 25_000;

export type NotJoined =
  /** No room has this code. */
  | 'code'
  /** Director is closed, or has no internet. */
  | 'away'
  /** Others are asking for the same room. */
  | 'busy'
  /** Too many tries from this network. */
  | 'many'
  | 'declined'
  /** Nobody answered. */
  | 'late'
  | 'version'
  /** This device cannot reach the internet, or lost it. */
  | 'offline'
  /** The page came over plain http, where browsers have no encryption. */
  | 'page';

export class JoinError extends Error {
  constructor(readonly why: NotJoined) {
    super(`Not joined: ${why}`);
  }
}

/** Who this device is, once it knows which tournament it is joining. */
export interface Me {
  device: string;
  key: string | null;
}

export interface JoinOptions {
  name: string;
  /** The director has to see the same number. */
  onNumber: (number: string) => void;
  who: (card: Card) => Me;
  signal: AbortSignal;
  url?: string;
}

type Heard =
  | { t: 'key'; key: string; nonce: string }
  | { t: 'card'; card: string }
  | { t: 'no'; why: string }
  | { t: 'done' };

const REASONS: Record<string, NotJoined> = {
  declined: 'declined',
  late: 'late',
  busy: 'busy',
  gone: 'code',
  version: 'version',
};
/** The service's close codes. */
const CLOSED: Record<number, NotJoined> = { 4004: 'code', 4009: 'many', 4010: 'away', 4011: 'busy' };

const utf8 = new TextEncoder();
async function digest(...parts: (string | Uint8Array)[]) {
  const all = parts.flatMap((p) => [...(typeof p === 'string' ? utf8.encode(p) : p)]);
  return new Uint8Array(await crypto.subtle.digest('SHA-256', Uint8Array.from(all)));
}

/** Six digits from everything that was said. */
export async function numberFor(said: Uint8Array): Promise<string> {
  const d = await digest('qbsheet join number v1/', said);
  const n = d.subarray(0, 6).reduce((sum, b) => sum * 256 + b, 0) % 1_000_000;
  const text = String(n).padStart(6, '0');
  return `${text.slice(0, 3)} ${text.slice(3)}`;
}

/** The code as it was probably meant: any case, with or without spaces. Null if it cannot be one. */
export function readCode(typed: string): string | null {
  const code = typed.replace(/[\s-]/g, '').toUpperCase();
  return CODE.test(code) ? code : null;
}

/** How a device says who holds it. Must match `names` in crates/qb-hub/src/staff.rs. */
export const introduce = (who: string, device: string) => (who.trim() ? `${who.trim()} / ${device}` : device);

/**
 * The staff codes of tournaments whose director is on this device's own network. Empty when there is none, or
 * no way to know: a phone on mobile data is on another network.
 */
export async function nearby(url = MAILBOX_URL): Promise<string[]> {
  try {
    const signal = AbortSignal.timeout(PATIENCE_MS);
    const answer = await fetch(`${url.replace(/^ws/, 'http')}/v1/near`, { signal });
    const codes: unknown = answer.ok ? await answer.json() : [];
    return Array.isArray(codes)
      ? codes.filter((c): c is string => typeof c === 'string' && CODE.test(c))
      : [];
  } catch {
    return [];
  }
}

/** Ask to join, and wait for the director. Resolves to the room's card, or rejects with a {@link JoinError}. */
export async function askToJoin(typed: string, options: JoinOptions): Promise<Card> {
  const { name, onNumber, who, signal, url = MAILBOX_URL } = options;
  if (!globalThis.crypto?.subtle) throw new JoinError('page');
  const code = readCode(typed);
  if (!code) throw new JoinError('code');

  const mine = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
  const key = new Uint8Array(await crypto.subtle.exportKey('raw', mine.publicKey));
  const nonce = crypto.getRandomValues(new Uint8Array(16));
  const commit = await digest('qbsheet join commit v1/', key, nonce);
  signal.throwIfAborted();

  const ws = new WebSocket(`${url}/v1/join/${code}`);
  const heard: string[] = [];
  let ended: JoinError | null = null;
  let wake = () => {};
  const end = (why: NotJoined) => {
    ended ??= new JoinError(why);
    wake();
  };
  ws.onmessage = (e: MessageEvent<string>) => {
    // Anything else is the answer to a ping.
    if (e.data[0] === 'm') heard.push(e.data.slice(1));
    wake();
  };
  ws.onclose = (e) => end(CLOSED[e.code] ?? 'offline');
  const abort = () => end('declined');
  signal.addEventListener('abort', abort, { once: true });
  const ping = setInterval(() => ws.readyState === ws.OPEN && ws.send('ping'), PING_MS);

  const say = (message: object) => ws.send(`m${JSON.stringify(message)}`);
  const hear = async <T extends Heard['t']>(t: T, ms?: number): Promise<Extract<Heard, { t: T }>> => {
    const timer = ms === undefined ? undefined : setTimeout(() => end('offline'), ms);
    try {
      while (!heard.length) {
        if (ended) throw ended;
        await new Promise<void>((ok) => (wake = ok));
      }
      const m = JSON.parse(heard.shift() as string) as Heard;
      if (m.t === 'no') throw new JoinError(REASONS[m.why] ?? 'declined');
      if (m.t !== t) throw new JoinError('version');
      return m as Extract<Heard, { t: T }>;
    } finally {
      clearTimeout(timer);
    }
  };

  try {
    await new Promise<void>((ok) => {
      const timer = setTimeout(() => end('offline'), PATIENCE_MS);
      wake = () => {
        clearTimeout(timer);
        ok();
      };
      ws.onopen = wake;
    });
    if (ended) throw ended;
    say({ t: 'ask', v: VERSION, oldest: OLDEST, commit: toText(commit) });
    const theirs = await hear('key', PATIENCE_MS);
    const [theirKey, theirNonce] = [fromText(theirs.key), fromText(theirs.nonce)];
    if (theirKey.length !== 65 || theirNonce.length !== 16) throw new JoinError('version');

    const said = await digest('qbsheet join v1/', code, key, theirKey, nonce, theirNonce);
    const imported = { name: 'ECDH', namedCurve: 'P-256' };
    const them = await crypto.subtle.importKey('raw', theirKey, imported, false, []);
    const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: them }, mine.privateKey, 256);
    const seal = await sealWith(shared, said, 'qbsheet join key v1');
    // The number is fixed from here on, so it is safe to show the key.
    say({ t: 'show', key: toText(key), nonce: toText(nonce), name: await seal.close('name', name) });
    onNumber(await numberFor(said));

    const sent = await hear('card');
    const card = readCard(await seal.open('card', sent.card));
    if (!card) throw new JoinError('version');
    say({ t: 'me', me: await seal.close('me', JSON.stringify(who(card))) });
    // Without this answer the device can still join. The director may be asked once more.
    await hear('done', 5000).catch(() => {});
    return card;
  } catch (e) {
    throw e instanceof JoinError ? e : new JoinError('version');
  } finally {
    clearInterval(ping);
    signal.removeEventListener('abort', abort);
    ws.onclose = ws.onmessage = null;
    ws.close();
  }
}
