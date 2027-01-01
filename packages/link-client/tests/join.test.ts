import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Card } from '../src/card';
import { askToJoin, introduce, JoinError, nearby, numberFor, readCode } from '../src/join';
import { fromText, sealWith, toText } from '../src/mailbox';

const utf8 = new TextEncoder();
const hash = async (...parts: (string | Uint8Array)[]) =>
  new Uint8Array(
    await crypto.subtle.digest(
      'SHA-256',
      Uint8Array.from(parts.flatMap((p) => [...(typeof p === 'string' ? utf8.encode(p) : p)])),
    ),
  );
/** A version 2 card for room 4, with a secret of fives. */
const CARD = (() => {
  const b = new Uint8Array(122);
  b[0] = 2;
  b[88] = 4;
  b.fill(5, 89, 105);
  return toText(b);
})();

type Said = Record<string, string>;
/** Director's half of the steps, behind a pretend service. */
class Socket {
  static last: Socket;
  static closeWith: number | null = null;
  static answer: 'allow' | 'decline' | 'nothing' = 'allow';
  static number = '';
  static me: unknown;
  readonly OPEN = 1;
  readyState = 1;
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: ((e: { code: number }) => void) | null = null;
  private keys = crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
  private nonce = new Uint8Array(16).fill(3);
  private commit = '';
  private seal: Awaited<ReturnType<typeof sealWith>> | null = null;
  constructor(readonly url: string) {
    Socket.last = this;
    setTimeout(() => {
      this.onopen?.();
      if (Socket.closeWith) this.onclose?.({ code: Socket.closeWith });
    });
  }
  close() {
    this.readyState = 3;
  }
  say(m: object) {
    this.onmessage?.({ data: `m${JSON.stringify(m)}` });
  }
  send(frame: string) {
    if (!Socket.closeWith) void this.hear(JSON.parse(frame.slice(1)) as Said);
  }
  private async hear(m: Said) {
    const { publicKey, privateKey } = await this.keys;
    const mine = new Uint8Array(await crypto.subtle.exportKey('raw', publicKey));
    if (m.t === 'ask') {
      this.commit = m.commit;
      this.say({ t: 'key', key: toText(mine), nonce: toText(this.nonce) });
    } else if (m.t === 'show') {
      const [key, nonce] = [fromText(m.key), fromText(m.nonce)];
      expect(toText(await hash('qbsheet join commit v1/', key, nonce))).toBe(this.commit);
      const said = await hash('qbsheet join v1/', 'K7M4PX', key, mine, nonce, this.nonce);
      const them = await crypto.subtle.importKey(
        'raw',
        key,
        { name: 'ECDH', namedCurve: 'P-256' },
        false,
        [],
      );
      const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: them }, privateKey, 256);
      this.seal = await sealWith(shared, said, 'qbsheet join key v1');
      expect(await this.seal.open('name', m.name)).toBe('iPad (Safari)');
      Socket.number = await numberFor(said);
      if (Socket.answer === 'decline') this.say({ t: 'no', why: 'declined' });
      if (Socket.answer === 'allow') this.say({ t: 'card', card: await this.seal.close('card', CARD) });
    } else {
      Socket.me = JSON.parse((await this.seal?.open('me', m.me)) ?? '');
      this.say({ t: 'done' });
    }
  }
}

function ask(code = 'K7M4PX', signal = new AbortController().signal) {
  vi.stubGlobal('WebSocket', Socket);
  const onNumber = vi.fn();
  const who = (card: Card) => ({ device: `device-in-${card.room}`, key: null });
  return {
    onNumber,
    joined: askToJoin(code, { name: 'iPad (Safari)', onNumber, who, signal, url: 'ws://m' }),
  };
}
const reason = (joined: Promise<Card>) =>
  joined.then(
    () => 'joined',
    (e: unknown) => (e as JoinError).why,
  );
afterEach(() => {
  vi.unstubAllGlobals();
  Socket.closeWith = null;
  Socket.answer = 'allow';
});

describe('joining with a typed code', () => {
  it('shows the number Director shows, then gets the card and says who it is', async () => {
    const { joined, onNumber } = ask(' k7m-4px ');
    const card = await joined;
    expect(Socket.last.url).toBe('ws://m/v1/join/K7M4PX');
    expect([card.room, card.secret]).toEqual([4, '05'.repeat(16)]);
    expect(onNumber).toHaveBeenCalledExactlyOnceWith(Socket.number);
    expect(Socket.number).toMatch(/^\d{3} \d{3}$/);
    expect(Socket.me).toEqual({ device: 'device-in-4', key: null });
    expect(Socket.last.readyState).toBe(3);
  });
  it('makes the number the way Director does', async () => {
    // From crates/qb-link/src/asking.rs.
    expect(await numberFor(new Uint8Array(32).fill(9))).toBe('482 890');
  });
  it('says why it did not work', async () => {
    for (const [code, why] of [
      [4004, 'code'],
      [4009, 'many'],
      [4010, 'away'],
      [4011, 'busy'],
      [1006, 'offline'],
    ] as const) {
      Socket.closeWith = code;
      expect(await reason(ask().joined)).toBe(why);
    }
    Socket.closeWith = null;
    Socket.answer = 'decline';
    expect(await reason(ask().joined)).toBe('declined');
  });
  it('stops when asked to', async () => {
    Socket.answer = 'nothing';
    const stop = new AbortController();
    const { joined, onNumber } = ask('K7M4PX', stop.signal);
    await vi.waitFor(() => expect(onNumber).toHaveBeenCalled());
    stop.abort();
    expect(await reason(joined)).toBe('declined');
    expect(Socket.last.readyState).toBe(3);
  });
  it('knows a code from a mistake without asking anyone', () => {
    expect(readCode('k7m 4px')).toBe('K7M4PX');
    for (const bad of ['', 'K7M4P', 'K7M4PXX', 'K7M4P0', 'K7M4PO']) expect(readCode(bad)).toBeNull();
  });
});

describe('joining without a code', () => {
  it('says who is asking the way Director reads it', () => {
    // `names` in crates/qb-hub/src/staff.rs.
    expect(introduce(' Jordan Hill ', 'iPad (Safari)')).toBe('Jordan Hill / iPad (Safari)');
    expect(introduce('  ', 'iPad (Safari)')).toBe('iPad (Safari)');
  });
  it('finds only codes, and nothing when the mailbox cannot say', async () => {
    const answers = (body: unknown, ok = true) =>
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => ({ ok, json: async () => body })),
      );
    answers(['K7M4PX', 'nonsense', 5]);
    expect(await nearby('wss://m')).toEqual(['K7M4PX']);
    expect(vi.mocked(fetch).mock.calls[0][0]).toBe('https://m/v1/near');
    for (const [body, ok] of [
      [['K7M4PX'], false],
      ['K7M4PX', true],
      [null, true],
    ] as const) {
      answers(body, ok);
      expect(await nearby('wss://m')).toEqual([]);
    }
    vi.stubGlobal('fetch', () => Promise.reject(new Error('offline')));
    expect(await nearby('wss://m')).toEqual([]);
  });
});
