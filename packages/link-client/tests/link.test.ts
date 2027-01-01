import 'fake-indexeddb/auto';
import { createHash } from 'node:crypto';
import type {
  FromDirector,
  FromScorer,
  Left,
  Op,
  RoomCopy,
  RoomMessage,
  RoomState,
} from '@qbsheet/hub-types';
import { describe, expect, it, vi } from 'vitest';
import { entryHash, Outbox, RoomLink, sha256, type Card, type Pipe, type WhileAway } from '../src';

const card: Card = {
  identity: 'aa'.repeat(32),
  certificate: 'bb'.repeat(32),
  rtcPort: 1,
  wtPort: 2,
  name: 'x.local',
  room: 1,
  secret: 'cc',
  addresses: ['10.0.0.1'],
};
const room: RoomState = {
  tournament: 'Day',
  room: 'Room 1',
  rules: {
    tossups: 20,
    tossup: 10,
    power: 15,
    super_power: null,
    neg: -5,
    bonuses: true,
    bouncebacks: false,
    bonus_parts: 3,
    bonus_part: 10,
    overtime: 1,
    overtime_bonuses: false,
    lightning: false,
    players: 4,
    timed: false,
  },
  games: [],
};
const op = (n: number): Op[] => [{ op: 'summary', points: [n, 0], question: n }];
const wait = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

/** Behaves like the real hub's rules in crates/qb-link/src/sync.rs, over a connection that breaks. */
class FakeDirector {
  logs = new Map<string, { hash: string; body: string }[]>();
  up = true;
  /** Chance that any message, either way, kills the connection instead of arriving. */
  drop = 0;
  pipes: Pipe[] = [];
  /** Whether this Director takes calls, and the one it has from this room. */
  takesCalls = false;
  calling: RoomState['call'];
  ruling: boolean | undefined;
  /** What it has told the room, and whether it is too old or too new for the page. */
  messages: RoomMessage[] | undefined;
  version: number | null = null;
  hellos: FromScorer[] = [];
  /** Which computer it says it is, as the higher of two that took the tournament over. */
  term: number | undefined;
  private seen = () => ({ ...this.base(), ...(this.messages ? { messages: this.messages } : {}) });
  private base = () => (this.takesCalls ? { ...room, calls: true, call: this.calling } : room);
  open = async (): Promise<Pipe> => {
    await wait(0);
    if (!this.up) throw new Error('down');
    let alive = true;
    const pipe: Pipe = {
      route: 'webrtc',
      onText: () => {},
      onClose: () => {},
      close: () => (alive = false),
      send: (t) => void wait(0).then(() => alive && pass(() => this.hear(JSON.parse(t) as FromScorer, say))),
    };
    const pass = (f: () => void) => {
      if (this.up && Math.random() >= this.drop) return f();
      alive = false;
      pipe.onClose();
    };
    const say = (m: FromDirector) =>
      void wait(0).then(() => alive && pass(() => pipe.onText(JSON.stringify(m))));
    this.pipes.push(pipe);
    return pipe;
  };
  head(log: string) {
    const l = this.logs.get(log) ?? [];
    return { log, seq: l.length, hash: l.at(-1)?.hash ?? '' };
  }
  hear(m: FromScorer, say: (m: FromDirector) => void) {
    if (m.t === 'ping') say({ t: 'pong' });
    if (m.t === 'hand') say({ t: 'handed', title: m.text, score: null, text: 'Counted.', kept: true });
    if (m.t === 'copy') {
      const all = [...this.logs.values()].sort((a, b) => b.length - a.length);
      say({ t: 'copy', game: m.game, entries: (all[0] ?? []).map((e) => e.body) });
    }
    if (m.t === 'seen') {
      this.messages = this.messages?.map((x) => (x.at === m.at ? { ...x, seen: true } : x));
      say({ t: 'room', room: this.seen(), at: 11 });
    }
    if (m.t === 'hello') this.hellos.push(m);
    if (m.t === 'hello' && this.version !== null) return say({ t: 'no', why: 'version', v: this.version });
    if (m.t === 'hello') {
      const logs = m.logs.map((h) => this.head(h.log));
      say({
        t: 'welcome',
        key: 'k',
        logs,
        addresses: [],
        certificate: card.certificate,
        room: this.seen(),
        at: 10,
        ...(this.term ? { term: this.term } : {}),
      });
    }
    if (m.t === 'call') {
      this.calling = { reason: m.reason, at: m.at, coming: false };
      this.ruling = m.ruling;
    }
    if (m.t === 'call-off') this.calling = undefined;
    if (m.t === 'push') {
      const l = this.logs.get(m.log) ?? [];
      this.logs.set(m.log, l);
      for (const e of m.entries) {
        const have = l[e.seq - 1];
        if (have) {
          if (have.hash !== e.hash) return say({ t: 'fork', log: m.log, seq: e.seq });
          continue;
        }
        expect(e.seq).toBe(l.length + 1);
        if (entryHash(l.at(-1)?.hash ?? '', m.log, e.seq, e.body) !== e.hash) {
          return say({ t: 'fork', log: m.log, seq: e.seq });
        }
        l.push(e);
      }
      say({ t: 'ack', ...this.head(m.log) });
    }
  }
}

let n = 0;
const fresh = () => `test-${n++}`;
const settle = async (link: RoomLink) => {
  for (let i = 0; i < 2000 && (link.getState().unsent || link.getState().status !== 'connected'); i++)
    await wait(5);
};

describe('hashing', () => {
  it('matches the standard for every length around a block', () => {
    for (let i = 0; i < 200; i++) {
      const text = 'é'.repeat(i % 3) + 'x'.repeat(i);
      expect(sha256(text)).toBe(createHash('sha256').update(text).digest('hex'));
    }
  });
});

describe('RoomLink', () => {
  it('ignores a computer older than one it has heard, and keeps what it scored for the newer one', async () => {
    const director = new FakeDirector();
    director.term = 9;
    const name = fresh();
    let link = await RoomLink.start({ outbox: await Outbox.open(name), open: director.open });
    await link.join(card);
    await settle(link);
    link.close();

    // The laptop it was on before comes back.
    const old = new FakeDirector();
    old.term = 5;
    const asked: boolean[] = [];
    link = await RoomLink.start({
      outbox: await Outbox.open(name),
      open: (_card, _first, _away, direct) => {
        asked.push(direct);
        return old.open();
      },
    });
    await link.record(7, op(1));
    for (let i = 0; i < 200 && asked.length < 2; i++) await wait(5);
    expect(asked.slice(0, 2), 'it looks past a direct connection next').toEqual([true, false]);
    expect(old.logs.size, 'the old one is sent nothing').toBe(0);
    expect(link.getState()).toMatchObject({ unsent: 1 });
    expect(old.hellos[0]).toMatchObject({ t: 'hello', term: 9 });
    link.close();
  });

  it('delivers what was scored while Director was away, after the page was reloaded', async () => {
    const director = new FakeDirector();
    const name = fresh();
    let link = await RoomLink.start({ outbox: await Outbox.open(name), open: director.open });
    await link.join(card);
    await settle(link);
    director.up = false;
    director.pipes.at(-1)?.onClose();
    for (let i = 1; i <= 30; i++) await link.record(7, op(i));
    expect(link.getState()).toMatchObject({ status: 'offline', unsent: 30, room });
    link.close();

    director.up = true;
    link = await RoomLink.start({ outbox: await Outbox.open(name), open: director.open });
    expect(link.getState().room, 'the schedule is there before any connection').toEqual(room);
    await settle(link);
    expect(link.getState()).toMatchObject({ status: 'connected', unsent: 0 });
    const [log] = [...director.logs.values()];
    expect(log.map((e) => e.body)).toEqual(Array.from({ length: 30 }, (_, i) => JSON.stringify(op(i + 1))));
    link.close();
  });

  it('loses and repeats nothing when connections keep breaking', async () => {
    const director = new FakeDirector();
    director.drop = 0.12;
    const link = await RoomLink.start({ outbox: await Outbox.open(fresh()), open: director.open });
    await link.join(card);
    for (let i = 1; i <= 60; i++) {
      await link.record(7, op(i));
      if (i % 3 === 0) await wait(2);
    }
    director.drop = 0.03;
    await settle(link);
    expect([...director.logs.values()].map((l) => l.length)).toEqual([60]);
    link.close();
  }, 30_000);

  it('sends its own version again when Director has a different one', async () => {
    const director = new FakeDirector();
    const link = await RoomLink.start({ outbox: await Outbox.open(fresh()), open: director.open });
    await link.join(card);
    await link.record(7, op(1));
    await settle(link);
    const [first] = [...director.logs.keys()];
    director.logs.set(first, [{ hash: 'someone else', body: '[]' }]);
    await link.record(7, op(2));
    for (let i = 0; i < 200 && director.logs.size < 2; i++) await wait(5);
    await settle(link);
    const second = [...director.logs.entries()].find(([id]) => id !== first)?.[1];
    expect(second?.map((e) => e.body)).toEqual([JSON.stringify(op(1)), JSON.stringify(op(2))]);
    link.close();
  });

  it('keeps a replayed game apart from the first attempt', async () => {
    const director = new FakeDirector();
    const link = await RoomLink.start({ outbox: await Outbox.open(fresh()), open: director.open });
    await link.join(card);
    await link.record(7, op(1));
    await wait(3);
    link.begin(7);
    await link.record(7, op(2));
    await settle(link);
    expect([...director.logs.values()].map((l) => l.length)).toEqual([1, 1]);
    link.close();
  });

  it('sends everything again when Director comes back from an older copy of its file', async () => {
    const director = new FakeDirector();
    const link = await RoomLink.start({ outbox: await Outbox.open(fresh()), open: director.open });
    await link.join(card);
    await link.record(7, op(1));
    await settle(link);
    const copy = new Map([...director.logs].map(([id, log]) => [id, [...log]]));
    await link.record(7, op(2));
    await link.record(8, op(20));
    await settle(link);
    director.logs = copy;
    director.pipes.at(-1)?.onClose();
    await link.join(card);
    const lengths = () => [...director.logs.values()].map((l) => l.length);
    for (let i = 0; i < 400 && lengths().length < 2; i++) await wait(5);
    await settle(link);
    expect(lengths()).toEqual([2, 1]);
    link.close();
  });

  it('says which side is out of date, and gets in once the director has updated', async () => {
    const director = new FakeDirector();
    director.version = 0;
    const link = await RoomLink.start({ outbox: await Outbox.open(fresh()), open: director.open });
    const status = () => link.getState().status;
    await link.join(card);
    await vi.waitFor(() => expect(status()).toBe('director-old'));
    expect(director.hellos[0]).toMatchObject({ v: 1, oldest: 1 });
    // What is scored meanwhile is kept, and the screen does not flicker while it asks again.
    await link.record(7, op(1));
    const said = new Set<string>();
    link.subscribe(() => said.add(status()));
    link.takeOver();
    await vi.waitFor(() => expect(director.hellos).toHaveLength(2));
    await wait(20);
    expect([...said].filter((s) => s !== 'director-old')).toEqual([]);
    director.version = null;
    link.takeOver();
    await settle(link);
    expect(link.getState()).toMatchObject({ status: 'connected', unsent: 0 });

    // A page that is older than Director has to be reloaded, so asking again is no use.
    director.version = 9;
    director.pipes.at(-1)?.onClose();
    await vi.waitFor(() => expect(status()).toBe('version'), { timeout: 5000 });
    link.close();
  });

  it('tells Director what was read here, even if it was read with no connection', async () => {
    const director = new FakeDirector();
    director.messages = [
      { at: 1, text: 'Lunch is at 12:30.', seen: false },
      { at: 2, text: 'Skip tossup 14.', seen: false },
    ];
    const name = fresh();
    let link = await RoomLink.start({ outbox: await Outbox.open(name), open: director.open });
    const unread = () =>
      link
        .getState()
        .room?.messages?.filter((m) => !m.seen)
        .map((m) => m.at);
    await link.join(card);
    await settle(link);
    expect(unread()).toEqual([1, 2]);
    await link.read(1);
    expect(unread()).toEqual([2]);
    await vi.waitFor(() => expect(director.messages?.map((m) => m.seen)).toEqual([true, false]));
    director.up = false;
    director.pipes.at(-1)?.onClose();
    await link.read(2);
    link.close();
    director.up = true;
    link = await RoomLink.start({ outbox: await Outbox.open(name), open: director.open });
    expect(unread(), 'a reload does not bring it back').toEqual([]);
    await settle(link);
    expect(unread()).toEqual([]);
    await vi.waitFor(() => expect(director.messages?.every((m) => m.seen)).toBe(true));
    link.close();
  });

  it('takes a message down after three hours, with or without Director', async () => {
    const director = new FakeDirector();
    // Sent two hours before Director said so, by Director's clock, which this device need not share.
    director.messages = [{ at: -2 * 60 * 60 * 1000, text: 'Skip tossup 2.', seen: false }];
    const name = fresh();
    let link = await RoomLink.start({ outbox: await Outbox.open(name), open: director.open });
    const shown = () => link.getState().room?.messages?.length;
    await link.join(card);
    await settle(link);
    expect(shown()).toBe(1);
    director.up = false;
    director.pipes.at(-1)?.onClose();
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now');
    try {
      clock.mockReturnValue(now + 59 * 60 * 1000);
      await wait(1100);
      expect(shown()).toBe(1);
      clock.mockReturnValue(now + 61 * 60 * 1000);
      await vi.waitFor(() => expect(shown()).toBe(0), { timeout: 3000 });
      link.close();
      link = await RoomLink.start({ outbox: await Outbox.open(name), open: director.open });
      expect(shown(), 'a reload does not bring it back').toBe(0);
      link.close();
    } finally {
      clock.mockRestore();
    }
  }, 15_000);

  it('still works when the browser will not save anything', async () => {
    const director = new FakeDirector();
    const real = globalThis.indexedDB;
    Object.defineProperty(globalThis, 'indexedDB', { value: undefined, configurable: true });
    const outbox = await Outbox.open();
    Object.defineProperty(globalThis, 'indexedDB', { value: real, configurable: true });
    const link = await RoomLink.start({ outbox, open: director.open });
    await link.join(card);
    await link.record(7, op(1));
    await settle(link);
    expect(link.getState().durable).toBe(false);
    expect([...director.logs.values()][0]).toHaveLength(1);
    link.close();
  });

  it('hands a new device what the first one recorded, and says when it cannot', async () => {
    const director = new FakeDirector();
    const first = await RoomLink.start({ outbox: await Outbox.open(fresh()), open: director.open });
    await first.join(card);
    await first.record(7, op(1));
    await first.record(7, op(2));
    await settle(first);
    first.close();
    const second = await RoomLink.start({ outbox: await Outbox.open(fresh()), open: director.open });
    await second.join(card);
    await settle(second);
    expect(await second.copy(7)).toEqual([...op(1), ...op(2)]);
    director.up = false;
    director.pipes.at(-1)?.onClose();
    expect(await second.copy(7)).toBeNull();
    second.close();
  });

  it('hands over another device’s result, and says when Director is out of reach', async () => {
    const director = new FakeDirector();
    const link = await RoomLink.start({ outbox: await Outbox.open(fresh()), open: director.open });
    expect(await link.hand('one')).toBeNull();
    await link.join(card);
    await settle(link);
    expect(await link.hand('one')).toEqual({ title: 'one', score: null, text: 'Counted.', kept: true });
    director.up = false;
    director.pipes.at(-1)?.onClose();
    expect(await link.hand('two')).toBeNull();
    link.close();
  });

  describe('with a room link', () => {
    const team = (id: number, name: string) => ({ id, name, players: [] });
    const copy = (version: number, at: number, names = ['A', 'B'], room_id = 1): RoomCopy => ({
      v: 1,
      tournament: card.identity,
      room_id,
      version,
      at,
      room: {
        ...room,
        room: `Room ${room_id}`,
        games: [
          {
            id: 7,
            round: 1,
            teams: [team(1, names[0]), team(2, names[1])],
            state: 'ready',
            packet: null,
            points: null,
            begun: false,
            rules: null,
          },
        ],
      },
    });
    const start = async (name: string, director: FakeDirector) =>
      RoomLink.start({ outbox: await Outbox.open(name), open: director.open });

    it('scores without ever trying to reach Director, and gives everything over after joining', async () => {
      const director = new FakeDirector();
      const name = fresh();
      let link = await start(name, director);
      expect(await link.openLink(copy(1, 5))).toBe('opened');
      await link.record(7, op(1));
      link.close();
      link = await start(name, director);
      expect(link.getState()).toMatchObject({ status: 'link', unsent: 1, version: 1, room: copy(1, 5).room });
      const packed = await link.pack(7, {
        tournamentName: 'Day',
        room: 'Room 1',
        round: 1,
        teams: ['A', 'B'],
      });
      expect(packed?.entries).toHaveLength(1);
      expect(packed, 'nobody has let this device in').not.toHaveProperty('sign');
      await wait(20);
      expect(director.pipes).toHaveLength(0);

      await link.join(card);
      expect(link.getState().room, 'the games stay on screen while it joins').toEqual(copy(1, 5).room);
      await settle(link);
      expect(link.getState()).toMatchObject({ status: 'connected', unsent: 0, version: null });
      expect(director.logs.size).toBe(1);
      link.close();
    });

    it('takes a newer link and never an older one', async () => {
      const link = await start(fresh(), new FakeDirector());
      await link.openLink(copy(1, 5));
      expect(await link.openLink(copy(2, 9, ['A', 'C']))).toBe('opened');
      expect(await link.openLink(copy(1, 5))).toBe('older');
      expect(link.getState()).toMatchObject({ version: 2, room: copy(2, 9, ['A', 'C']).room });
      expect(await link.openLink(copy(2, 9, ['A', 'C'])), 'the same one again').toBe('opened');
      link.close();
    });

    it('leaves a device that already joined as it was, and brings it news when it is cut off', async () => {
      const director = new FakeDirector();
      const link = await start(fresh(), director);
      await link.join(card);
      await settle(link);
      // Director last wrote at 10.
      expect(await link.openLink(copy(1, 5))).toBe('older');
      await settle(link);
      expect(link.getState()).toMatchObject({ status: 'connected', room, version: null });
      director.up = false;
      director.pipes.at(-1)?.onClose();
      expect(await link.openLink(copy(2, 20))).toBe('opened');
      await wait(20);
      expect(link.getState()).toMatchObject({ status: 'offline', room: copy(2, 20).room, version: 2 });
      await link.record(7, op(1));
      const labels = {
        tournamentName: 'Day',
        room: 'Room 1',
        round: 1,
        teams: ['A', 'B'] as [string, string],
      };
      expect(await link.pack(7, labels), 'it is still let in').toHaveProperty('sign');
      link.close();
    });

    it('asks before changing rooms, and then stays there', async () => {
      const director = new FakeDirector();
      const link = await start(fresh(), director);
      await link.join(card);
      await settle(link);
      expect(await link.openLink(copy(1, 5, ['A', 'B'], 2))).toBe('another-room');
      expect(link.getState()).toMatchObject({ status: 'connected', room });
      expect(await link.openLink(copy(1, 5, ['A', 'B'], 2), true)).toBe('opened');
      await wait(20);
      expect(link.getState()).toMatchObject({ status: 'link', room: { room: 'Room 2' }, version: 1 });
      link.close();
    });

    it('asks before changing to another tournament, even one this device has never been in', async () => {
      const link = await start(fresh(), new FakeDirector());
      await link.join(card);
      await settle(link);
      const other = { ...copy(1, 5), tournament: 'cd34'.repeat(16) };
      expect(await link.openLink(other)).toBe('another-room');
      expect(link.getState()).toMatchObject({ status: 'connected', room });
      expect(await link.openLink(other, true)).toBe('opened');
      await wait(20);
      expect(link.getState()).toMatchObject({ status: 'link', room: other.room });
      link.close();
    });
  });

  describe('while only the internet mailbox answers', () => {
    const later = (name: string) => ({ ...room, room: name });
    /** What each parcel held, and a mailbox with `left` in it. */
    function mailbox(left: Left | null) {
      const parcels: FromScorer[][] = [];
      const open = async (_: Card, __: string, away: WhileAway): Promise<Pipe> => {
        const leave = async () => {
          const parcel = await away(left, () => void leave());
          if (parcel) parcels.push(parcel.texts.map((t) => JSON.parse(t) as FromScorer));
        };
        await leave();
        return new Promise(() => {});
      };
      return { parcels, open };
    }
    const until = async (done: () => boolean) => {
      for (let i = 0; i < 400 && !done(); i++) await wait(5);
    };

    it('gives a new device its games and lets it score', async () => {
      const { open, parcels } = mailbox({ at: 5, room });
      const link = await RoomLink.start({ outbox: await Outbox.open(fresh()), open });
      await link.join(card);
      await until(() => link.getState().room !== null);
      expect(link.getState()).toMatchObject({ room, status: 'offline' });
      await link.record(7, op(1));
      await until(() => parcels.length > 0);
      const [hello, push] = parcels[0];
      // It has no key yet, so Director will need the card's secret to let it in.
      expect(hello).toMatchObject({ t: 'hello', secret: card.secret, key: null });
      expect(push).toMatchObject({ t: 'push', game: 7, entries: [{ seq: 1, body: JSON.stringify(op(1)) }] });
      expect(link.getState().unsent, 'a copy in the mailbox is not delivery').toBe(1);
      // The rest of the game follows without waiting for another attempt.
      await link.record(7, op(2));
      await until(() => parcels.length > 1);
      expect(parcels.at(-1)?.[1]).toMatchObject({ entries: [{ seq: 1 }, { seq: 2 }] });
      link.close();
    });

    it('leaves only what Director has not confirmed, and does not mention the card', async () => {
      const director = new FakeDirector();
      const { open, parcels } = mailbox(null);
      let away = false;
      let giveUp = () => {};
      const link = await RoomLink.start({
        outbox: await Outbox.open(fresh()),
        open: (to, first, whileAway) =>
          away
            ? Promise.race([
                open(to, first, whileAway),
                new Promise<Pipe>((_, no) => (giveUp = () => no(new Error('away')))),
              ])
            : director.open(),
      });
      await link.join(card);
      await link.record(7, op(1));
      await settle(link);
      away = true;
      director.pipes.at(-1)?.close();
      director.pipes.at(-1)?.onClose();
      await link.record(7, op(2));
      await until(() => parcels.length > 0);
      expect(parcels[0][0]).toMatchObject({ t: 'hello', secret: null, key: 'k' });
      // Director has the first entry, but may come back from a copy that does not.
      expect(parcels[0][1]).toMatchObject({ t: 'push', entries: [{ seq: 1 }, { seq: 2 }] });
      away = false;
      giveUp();
      await settle(link);
      expect([...director.logs.values()].map((l) => l.length)).toEqual([2]);
      link.close();
    });

    it('keeps the newer state, whichever way it came', async () => {
      const director = new FakeDirector();
      const name = fresh();
      const first = await RoomLink.start({ outbox: await Outbox.open(name), open: director.open });
      await first.join(card);
      await settle(first);
      first.close();
      for (const [at, shown] of [
        [9, 'Room 1'],
        [11, 'Moved'],
      ] as const) {
        const box = mailbox({ at, room: later('Moved') });
        const link = await RoomLink.start({ outbox: await Outbox.open(name), open: box.open });
        await wait(60);
        expect(link.getState().room?.room).toBe(shown);
        link.close();
      }
    });
  });

  it('moves from the mailbox to a direct connection once there is one, and loses nothing', async () => {
    // The parts of a page that say the network changed.
    vi.stubGlobal('window', new EventTarget());
    vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }));
    const director = new FakeDirector();
    let near = false;
    let looks = 0;
    const link = await RoomLink.start({
      outbox: await Outbox.open(fresh()),
      open: async () => Object.assign(await director.open(), { route: 'mailbox' as const }),
      direct: async () => {
        looks += 1;
        if (!near) throw new Error('This network keeps devices apart.');
        return director.open();
      },
    });
    await link.join(card);
    await link.record(7, op(1));
    await settle(link);
    for (let i = 0; i < 400 && !looks; i++) await wait(5);
    expect([looks, director.pipes.length], 'it stays in the mailbox').toEqual([1, 1]);

    near = true;
    // Another network, so it looks again at once and not after the usual wait.
    window.dispatchEvent(new Event('online'));
    const statuses = new Set<string>();
    link.subscribe(() => statuses.add(link.getState().status));
    for (let i = 2; director.pipes.length < 2 && i < 600; i++) {
      await link.record(7, op(i));
      await wait(5);
    }
    expect(director.pipes.map((p) => p.route)).toEqual(['mailbox', 'webrtc']);
    // The mailbox hanging up afterwards is not news.
    director.pipes[0].onClose();
    await link.record(7, op(999));
    await settle(link);
    const [log, ...others] = [...director.logs.values()];
    expect(others).toEqual([]);
    expect(log.at(-1)?.body).toBe(JSON.stringify(op(999)));
    expect([...statuses], 'nobody was told anything was wrong').toEqual(['connected']);
    await wait(1200);
    expect(looks, 'it stops looking').toBe(2);
    link.close();
    vi.unstubAllGlobals();
  }, 15_000);

  it('calls a game delivered only once Director has its final score', async () => {
    const director = new FakeDirector();
    const link = await RoomLink.start({ outbox: await Outbox.open(fresh()), open: director.open });
    await link.join(card);
    await link.record(7, op(1));
    await settle(link);
    expect(link.delivered(7)).toBe(false);
    await link.record(7, [{ op: 'final', points: [10, 0], tossups: 1, protest: false, qbj: {} }]);
    await settle(link);
    expect(link.delivered(7)).toBe(true);
    await link.record(7, [{ op: 'remove', id: 'e1' }]);
    await settle(link);
    expect(link.delivered(7)).toBe(false);
    link.close();
  });

  it('takes back a call made before the connection was lost', async () => {
    const director = new FakeDirector();
    director.takesCalls = true;
    const name = fresh();
    let link = await RoomLink.start({ outbox: await Outbox.open(name), open: director.open });
    await link.join(card);
    await settle(link);
    await link.call('A protest', { packet: false, ruling: true, game: 7 });
    for (let i = 0; i < 200 && !director.calling; i++) await wait(5);
    director.up = false;
    director.pipes.at(-1)?.onClose();
    await link.callOff();
    link.close();
    expect(director.calling?.reason).toBe('A protest');
    expect(director.ruling).toBe(true);

    // It is kept on the device, so a reload does not lose it.
    director.up = true;
    link = await RoomLink.start({ outbox: await Outbox.open(name), open: director.open });
    for (let i = 0; i < 200 && director.calling; i++) await wait(5);
    expect(director.calling).toBeUndefined();
    expect(link.getState().call).toBeNull();
    link.close();
  });

  it('moves the room to the tab that asks for it', async () => {
    const page = new EventTarget();
    vi.stubGlobal('window', page);
    vi.stubGlobal('document', new EventTarget());
    const director = new FakeDirector();
    const name = fresh();
    const one = await RoomLink.start({ outbox: await Outbox.open(name), open: director.open });
    await one.join(card);
    await settle(one);
    const two = await RoomLink.start({ outbox: await Outbox.open(name), open: director.open });
    for (let i = 0; i < 200 && one.getState().status !== 'elsewhere'; i++) await wait(5);
    expect(one.getState().status).toBe('elsewhere');
    // Showing the old tab again must not take the room back.
    page.dispatchEvent(new Event('online'));
    await wait(50);
    expect([one, two].map((l) => l.getState().status)).toEqual(['elsewhere', 'connected']);
    one.takeOver();
    for (let i = 0; i < 200 && two.getState().status !== 'elsewhere'; i++) await wait(5);
    await settle(one);
    expect([one, two].map((l) => l.getState().status)).toEqual(['connected', 'elsewhere']);
    one.close();
    two.close();
    vi.unstubAllGlobals();
  });
});

describe('a device in a room', () => {
  it('asks the browser not to clear its saved games', async () => {
    const persist = vi.fn(async () => true);
    vi.stubGlobal('navigator', { storage: { persist } });
    try {
      expect((await Outbox.open('keeps')).durable).toBe(true);
      expect(persist).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
