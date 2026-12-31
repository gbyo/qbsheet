import { zlibSync } from 'fflate';
import type { FromDirector, FromScorer } from '@qbsheet/hub-types';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Directing, type Card, type Keeper, type Pipe, type RouteName, type WhileAway } from '../src';

const card: Card = {
  identity: 'aa'.repeat(32),
  certificate: 'bb'.repeat(32),
  rtcPort: 1,
  wtPort: 2,
  name: 'x.local',
  room: 2 ** 31 + 1,
  secret: 'cc',
  addresses: ['10.0.0.1'],
};
const squeeze = (text: string) => btoa(String.fromCharCode(...zlibSync(new TextEncoder().encode(text))));

/** The laptop: it keeps what it was asked, and answers when a test says so. */
class Laptop {
  up = true;
  /** It is there, but this route goes nowhere. */
  silent = false;
  term = 1;
  route: RouteName = 'webrtc';
  heard: FromScorer[] = [];
  done = new Set<string>();
  answering = true;
  private pipe: Pipe | null = null;
  opens = 0;

  open = (_: Card, __: RouteName, away: WhileAway): Promise<Pipe> => {
    this.opens += 1;
    if (!this.up) return away(null, () => {}).then(() => Promise.reject(new Error('away')));
    const pipe: Pipe = {
      route: this.route,
      send: (text) => this.hear(JSON.parse(text) as FromScorer),
      close: () => {
        if (this.pipe === pipe) this.pipe = null;
      },
      onText: () => {},
      onClose: () => {},
    };
    this.pipe = pipe;
    return Promise.resolve(pipe);
  };
  say(m: FromDirector) {
    const { pipe } = this;
    queueMicrotask(() => pipe?.onText?.(JSON.stringify(m)));
  }
  hangUp() {
    const { pipe } = this;
    this.pipe = null;
    pipe?.onClose?.();
  }
  private hear(m: FromScorer) {
    this.heard.push(m);
    if (this.silent) return;
    if (m.t === 'hello')
      this.say({
        t: 'directing',
        name: 'Sam',
        tournament: 'Day',
        pages: 'p1',
        addresses: [],
        certificate: card.certificate,
        term: this.term,
      });
    if (m.t === 'ping') this.say({ t: 'pong' });
    if (m.t === 'was-done') this.say({ t: 'done', id: m.id, done: this.done.has(m.id) });
    if (m.t === 'ask') {
      this.done.add(m.id);
      if (this.answering) this.say({ t: 'answer', id: m.id, ok: true, body: { ok: true } });
    }
    if (m.t === 'look' && m.what) this.say({ t: 'shown', view: m.view, z: squeeze('{"seq":1}') });
  }
  asks = () => this.heard.filter((m) => m.t === 'ask');
}

function keeper() {
  const kept = new Map<string, unknown>();
  const it: Keeper = {
    get: <T>(name: string) => Promise.resolve(kept.get(name) as T | undefined),
    set: async (name, value) => void kept.set(name, structuredClone(value)),
    clear: async () => kept.clear(),
  };
  return it;
}
const settle = () => vi.advanceTimersByTimeAsync(5);

let laptop: Laptop;
let open: Directing[];
beforeEach(() => {
  vi.useFakeTimers();
  laptop = new Laptop();
  open = [];
});
afterEach(() => {
  open.forEach((d) => d.close());
  vi.useRealTimers();
});
async function begin(kept = keeper()) {
  const d = await Directing.start({
    keeper: kept,
    open: laptop.open,
    direct: () => Promise.reject(new Error('apart')),
  });
  open.push(d);
  return d;
}
async function joined(kept = keeper()) {
  const d = await begin(kept);
  await d.join(card);
  await settle();
  expect(d.getState().status).toBe('connected');
  return d;
}

it('gets the pages once, and shows the last screen again when the laptop is away', async () => {
  const kept = keeper();
  const first = await joined(kept);
  expect(laptop.heard.at(-1)).toEqual({ t: 'send-pages' });
  const z = squeeze(JSON.stringify({ script: 'run()', style: 'b{}' }));
  laptop.say({ t: 'pages', name: 'p1', part: 0, parts: 2, z: z.slice(0, 10) });
  laptop.say({ t: 'pages', name: 'p1', part: 1, parts: 2, z: z.slice(10) });
  await settle();
  expect(first.getState().pages).toEqual({ name: 'p1', script: 'run()', style: 'b{}' });
  first.look(0, { screen: 'run' }, () => {});
  await settle();
  const at = Date.now();
  await vi.advanceTimersByTimeAsync(6000);
  first.close();

  laptop.up = false;
  const again = await begin(kept);
  await settle();
  expect(again.getState()).toMatchObject({ status: 'away', tournament: 'Day', pages: { name: 'p1' } });
  const shown = vi.fn();
  again.look(0, { screen: 'run' }, shown);
  expect(shown).toHaveBeenCalledWith({ text: '{"seq":1}', at: expect.any(Number), kept: true });
  expect(Math.abs((shown.mock.calls[0][0] as { at: number }).at - at)).toBeLessThan(100);

  // Coming back needs no code, and the pages have not changed.
  laptop.up = true;
  laptop.heard = [];
  await vi.advanceTimersByTimeAsync(3000);
  expect(again.getState().status).toBe('connected');
  expect(laptop.heard.some((m) => m.t === 'send-pages')).toBe(false);
  expect(laptop.heard.some((m) => m.t === 'look')).toBe(true);
});

it('refuses at once while the laptop is away, and sends nothing later', async () => {
  const d = await joined();
  laptop.up = false;
  laptop.hangUp();
  await settle();
  await expect(d.ask('/commands', { command: 1 })).rejects.toThrow('Nothing was changed.');
  laptop.up = true;
  await vi.advanceTimersByTimeAsync(5000);
  expect(d.getState().status).toBe('connected');
  expect(laptop.asks()).toEqual([]);
});

it.each([true, false])('asks once whether it was done when the answer is lost (%s)', async (reached) => {
  const d = await joined();
  laptop.answering = false;
  const answer = d.ask('/commands', { command: 1 }).then(
    () => 'done',
    (e: Error) => e.message,
  );
  if (!reached) laptop.done.clear();
  laptop.hangUp();
  await vi.advanceTimersByTimeAsync(3000);
  expect(await answer).toBe(
    reached ? 'done' : 'The connection was lost before the laptop had this. Nothing was changed.',
  );
  expect(laptop.asks()).toHaveLength(1);
});

it('takes eight seconds without an answer for a lost connection', async () => {
  const d = await joined();
  laptop.silent = true;
  void d.ask('/commands', { command: 1 }).catch(() => {});
  await vi.advanceTimersByTimeAsync(3000);
  expect(d.getState().status).toBe('connected');
  await vi.advanceTimersByTimeAsync(6000);
  expect(d.getState().status).toBe('away');
});

it('checks through the mailbox every 15 seconds, and notices a dead one soon after', async () => {
  laptop.route = 'mailbox';
  const d = await joined();
  laptop.heard = [];
  await vi.advanceTimersByTimeAsync(60_000);
  const pings = laptop.heard.filter((m) => m.t === 'ping').length;
  expect(pings).toBeGreaterThanOrEqual(3);
  expect(pings).toBeLessThanOrEqual(4);
  laptop.silent = true;
  await vi.advanceTimersByTimeAsync(22_000);
  expect(d.getState().status).toBe('away');
});

it('follows the computer that took over, and not the one before it', async () => {
  laptop.term = 2;
  const d = await joined();
  laptop.term = 1;
  laptop.hangUp();
  await vi.advanceTimersByTimeAsync(3000);
  expect(d.getState().status).not.toBe('connected');
  laptop.term = 3;
  await vi.advanceTimersByTimeAsync(20_000);
  expect(d.getState().status).toBe('connected');
});

it('forgets what it showed when the director ends it', async () => {
  const kept = keeper();
  const d = await joined(kept);
  laptop.say({ t: 'no', why: 'not-allowed' });
  await settle();
  expect(d.getState()).toEqual({ status: 'refused', tournament: null, pages: null });
  expect(await kept.get('place')).toBeUndefined();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(laptop.opens).toBe(1);
});
