import 'fake-indexeddb/auto';
import type { FromDirector, FromScorer, RoomState, StaffState } from '@qbsheet/hub-types';
import { describe, expect, it, vi } from 'vitest';
import { Outbox, RoomLink, type Card, type Pipe, type WhileAway } from '../src';
import { toText } from '../src/mailbox';
import { queued, withActs } from '../src/staff';

const card = (room: number): Card => ({
  identity: '01'.repeat(32),
  certificate: 'bb'.repeat(32),
  rtcPort: 1,
  wtPort: 2,
  name: 'x.local',
  room,
  secret: '05'.repeat(16),
  addresses: ['10.0.0.1'],
});
const state: StaffState = {
  tournament: 'Day',
  jobs: { check_in: true, help: true, scores: true, phones: false, fees: false, near: true },
  me: 7,
  lead: false,
  people: [
    { id: 7, name: 'Pat Lee', here: true },
    { id: 8, name: 'Sam Ortiz', here: false },
  ],
  duties: [],
  rooms: [{ id: 1, name: 'Room 1', scores: true, taken: false, no_buzzers: false }],
  schools: [
    {
      name: 'Dixie',
      teams: [
        { id: 1, name: 'Dixie A', here: false },
        { id: 2, name: 'Dixie B', here: false },
      ],
    },
  ],
  round: null,
  calls: [{ room: 1, room_name: 'Room 1', reason: 'Help', at: 5, coming: false, who: null }],
  buzzers: [],
  paper: [],
  joining: [],
};
const nowhere = { tournament: 'Day', room: '', rules: {}, games: [] } as unknown as RoomState;

/** A Director that keeps what staff did, over a connection that can be cut. */
class FakeDirector {
  up = true;
  /** Answers acts. When off, they are lost on the way. */
  answers = true;
  refuses: string | null = null;
  done: string[] = [];
  hellos: Extract<FromScorer, { t: 'hello' }>[] = [];
  said: FromScorer[] = [];
  at = 10;
  turnsAway = false;
  here = new Set<number>();
  private pipe: { say: (m: FromDirector) => void; cut: () => void } | null = null;
  open = async (_: Card, __: unknown, ___: WhileAway): Promise<Pipe> => {
    if (!this.up) throw new Error('down');
    let alive = true;
    const pipe: Pipe = {
      route: 'webrtc',
      onText: () => {},
      onClose: () => {},
      close: () => void (alive = false),
      send: (t) => queueMicrotask(() => alive && this.hear(JSON.parse(t) as FromScorer)),
    };
    this.pipe = {
      say: (m) => queueMicrotask(() => alive && pipe.onText(JSON.stringify(m))),
      cut: () => {
        alive = false;
        pipe.onClose();
      },
    };
    return pipe;
  };
  say = (m: FromDirector) => this.pipe?.say(m);
  cut() {
    this.up = false;
    this.pipe?.cut();
  }
  shows(): StaffState {
    const [school] = state.schools;
    const teams = school.teams.map((t) => ({ ...t, here: this.here.has(t.id) }));
    return { ...state, schools: [{ ...school, teams }] };
  }
  private hear(m: FromScorer) {
    this.said.push(m);
    if (m.t === 'hello') {
      this.hellos.push(m);
      if (this.turnsAway && m.room !== 0) return this.say({ t: 'no', why: 'not-allowed' });
      const room = m.room === 0 ? nowhere : { ...nowhere, room: `Room ${m.room}` };
      this.say({ t: 'welcome', key: 'k', logs: [], addresses: [], certificate: '', room, at: this.at });
      if (m.room === 0) this.say({ t: 'staff', staff: this.shows(), at: this.at });
    }
    if (m.t === 'act' && this.answers) {
      if (this.refuses) return this.say({ t: 'did', id: m.id, problem: this.refuses });
      if (!this.done.includes(m.id)) {
        this.done.push(m.id);
        if (m.act.do === 'team') this.here[m.act.here ? 'add' : 'delete'](m.act.team);
      }
      this.say({ t: 'staff', staff: this.shows(), at: ++this.at });
      this.say({ t: 'did', id: m.id, problem: null });
    }
    if (m.t === 'go') this.say({ t: 'card', card: cardText(m.room) });
    // It is there all along, so silence is not what makes a device connect again.
    if (m.t === 'ping') this.say({ t: 'pong' });
  }
}
/** As Director writes a card: see crates/qb-link/src/join.rs. */
function cardText(room: number) {
  const b = new Uint8Array(122);
  b[0] = 2;
  b.fill(1, 1, 33);
  b[88] = room;
  b.fill(5, 89, 105);
  return toText(b);
}

let n = 0;
async function signIn(director = new FakeDirector(), name = `staff-${n++}`) {
  const link = await RoomLink.start({ outbox: await Outbox.open(name), open: director.open });
  await link.join(card(0));
  await vi.waitFor(() => expect(link.getState().staff).not.toBeNull());
  return { director, link, name };
}
const here = (link: RoomLink) => link.getState().staff?.schools[0].teams.map((t) => t.here);
const arrive = (link: RoomLink, team: number, is = true) => link.act({ do: 'team', team, here: is });

describe('a staff device', () => {
  it('shows a tick at once, and keeps it until Director has it', async () => {
    const { director, link, name } = await signIn();
    expect(link.getState()).toMatchObject({ staffed: true, room: null, acts: 0 });
    director.cut();
    const saving = arrive(link, 1);
    expect(here(link)).toEqual([true, false]);
    await saving;
    expect(link.getState().acts).toBe(1);

    // The page is closed and opened again, and Director comes back.
    director.up = true;
    const again = await RoomLink.start({ outbox: await Outbox.open(name), open: director.open });
    expect(here(again)).toEqual([true, false]);
    await vi.waitFor(() => expect(again.getState()).toMatchObject({ acts: 0, status: 'connected' }));
    expect([...director.here]).toEqual([1]);
    expect(here(again)).toEqual([true, false]);
  });
  it('sends only the last word about a team, and never does anything twice', async () => {
    const { director, link } = await signIn();
    director.answers = false;
    await arrive(link, 1);
    await arrive(link, 2);
    await arrive(link, 1, false);
    expect(link.getState().acts).toBe(2);
    director.answers = true;
    director.cut();
    director.up = true;
    await vi.waitFor(() => expect(link.getState().acts).toBe(0), { timeout: 5000 });
    expect([...director.here]).toEqual([2]);
    expect(new Set(director.done).size).toBe(director.done.length);
  });
  it('says when each thing was done by the clock of Director, which may not agree with its own', async () => {
    const fast = new FakeDirector();
    fast.at = Date.now() + 3_600_000;
    const { director, link } = await signIn(fast);
    await arrive(link, 1);
    await vi.waitFor(() => expect(director.said.some((m) => m.t === 'act')).toBe(true));
    const act = director.said.find((m) => m.t === 'act')!;
    expect(Math.abs((act as { at: number }).at - Date.now() - 3_600_000)).toBeLessThan(5000);
  });
  it('asks again when Director stays connected and does not answer', async () => {
    const { director, link } = await signIn();
    director.answers = false;
    await arrive(link, 1);
    director.answers = true;
    await vi.waitFor(() => expect(link.getState().acts).toBe(0), { timeout: 14_000 });
    expect([...director.here]).toEqual([1]);
  }, 20_000);
  it('takes back what Director refused, and says why', async () => {
    const { director, link } = await signIn();
    director.refuses = 'The director turned this off for staff.';
    await arrive(link, 1);
    await vi.waitFor(() => expect(link.getState().problem).toBe(director.refuses));
    expect(here(link)).toEqual([false, false]);
    director.refuses = null;
    await arrive(link, 1);
    expect(link.getState().problem).toBeNull();
  });
  it('goes to a room and comes back', async () => {
    const { director, link } = await signIn();
    expect(await link.go(3)).toBe(true);
    await vi.waitFor(() => expect(link.getState().room?.room).toBe('Room 3'));
    expect(link.getState()).toMatchObject({ staffed: false, staff: { tournament: 'Day' } });
    await link.toStaff();
    await vi.waitFor(() => expect(link.getState()).toMatchObject({ staffed: true, status: 'connected' }));
    expect(new Set(director.hellos.map((h) => h.device)).size).toBe(1);
  });
  it('comes back by itself when it is not let into a room', async () => {
    const { director, link } = await signIn();
    director.turnsAway = true;
    await link.go(3);
    await vi.waitFor(() => expect(link.getState()).toMatchObject({ staffed: true, status: 'connected' }));
    expect(link.getState().problem).toMatch(/did not let this device/);
  });
  it('keeps a call for help while it is away from the room', async () => {
    const { director, link } = await signIn();
    await link.go(3);
    await vi.waitFor(() => expect(link.getState()).toMatchObject({ staffed: false, status: 'connected' }));
    director.cut();
    await link.call('Buzzers not working', { packet: false, game: null });
    await link.toStaff();
    expect(link.getState().call).toBeNull();
    await link.join(card(3));
    expect(link.getState().call?.reason).toBe('Buzzers not working');
  });
  it('cannot go to a room without a connection', async () => {
    const { director, link } = await signIn();
    director.cut();
    expect(await link.go(3)).toBe(false);
    expect(link.getState().staffed).toBe(true);
  });
});

describe('what was done, before Director has it', () => {
  const act = (id: string, a: Parameters<typeof queued>[1]['act']) => ({ id, at: 0, act: a });
  it('shows a call somebody took under their own name', () => {
    const shown = withActs(state, [act('1', { do: 'call', room: 1, at: 5, coming: true })]);
    expect(shown.calls[0]).toMatchObject({ coming: true, who: 'Pat Lee' });
    expect(withActs(state, [act('1', { do: 'call', room: 1, at: 5, coming: false })]).calls).toEqual([]);
    // It was answered, and the room called again.
    expect(withActs(state, [act('1', { do: 'call', room: 1, at: 4, coming: false })]).calls).toHaveLength(1);
  });
  it('has somebody new on the list right away', () => {
    const shown = withActs({ ...state, me: null }, [act('1', { do: 'new', name: 'Alex Kim' })]);
    expect(shown.people.find((p) => p.id === shown.me)?.name).toBe('Alex Kim');
  });
});
