import { env, runDurableObjectAlarm, runInDurableObject, SELF } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import worker, { mailboxId } from '../src/index';
import { networkOf } from '../src/near';
import { BUSY, DIRECTOR_AWAY, MOVED, NO_SUCH_CODE, REPLACED, TOO_MUCH } from '../src/messages';
import type { FromDirector, ToDirector } from '../src/messages';

const ROOM = 'a'.repeat(32);
const OTHER = 'b'.repeat(32);
const TAG = 'c'.repeat(32);
let made = 0;
/** Each test has a mailbox of its own. */
const newToken = () => String((made += 1)).padStart(64, '0');

class Line {
  heard: string[] = [];
  closed: number | null = null;
  constructor(readonly ws: WebSocket) {
    ws.addEventListener('message', (e) => void this.heard.push(e.data as string));
    ws.addEventListener('close', (e) => void (this.closed = e.code));
    ws.accept();
  }
  say(m: FromDirector | string) {
    this.ws.send(typeof m === 'string' ? m : JSON.stringify(m));
  }
  next = () => vi.waitFor(() => this.heard.shift() ?? Promise.reject(new Error('nothing heard')));
  nextFrom = async () => JSON.parse(await this.next()) as ToDirector;
  gone = () => vi.waitFor(() => expect(this.closed).not.toBeNull());
}

const lines: Line[] = [];
async function dial(path: string, token?: string, from?: string) {
  const headers: Record<string, string> = { upgrade: 'websocket' };
  if (from) headers['cf-connecting-ip'] = from;
  if (token) headers.authorization = `Bearer ${token}`;
  const response = await SELF.fetch(`https://mailbox.test${path}`, { headers });
  if (!response.webSocket) return response.status;
  const line = new Line(response.webSocket);
  lines.push(line);
  return line;
}
const must = async (line: Promise<Line | number>) => {
  const got = await line;
  if (typeof got === 'number') throw new Error(`refused: ${got}`);
  return got;
};
async function direct(token: string, states: Record<string, string | null> = { [ROOM]: 'state1' }) {
  const line = await must(dial(`/v1/${await mailboxId(token)}/director`, token));
  line.say({
    t: 'rooms',
    all: true,
    rooms: Object.entries(states).map(([slot, state]) => ({ slot, state })),
  });
  return line;
}
const join = async (token: string, slot = ROOM) => dial(`/v1/${await mailboxId(token)}/${slot}`);
const stub = async (token: string) => env.MAILBOX.get(env.MAILBOX.idFromName(await mailboxId(token)));
/** Until everything sent so far has been handled. */
const settle = () => new Promise((ok) => setTimeout(ok, 60));

afterEach(async () => {
  for (const l of lines.splice(0)) if (l.closed === null) l.ws.close(1000);
  await settle();
});

describe('who gets in', () => {
  it('matches the id Director works out', async () => {
    expect(await mailboxId('ab'.repeat(32))).toBe('0865aab8d604f2ee89490f0967582c8f');
  });
  it('refuses a Director without the token', async () => {
    const id = await mailboxId(newToken());
    expect(await dial(`/v1/${id}/director`, newToken())).toBe(403);
    expect(await dial(`/v1/${id}/director`)).toBe(403);
  });
  it('refuses a room no Director made, and writes nothing for it', async () => {
    const token = newToken();
    expect(await join(token)).toBe(404);
    await runInDurableObject(await stub(token), (_, state) => {
      expect(state.storage.sql.exec('SELECT * FROM sqlite_master').toArray()).toEqual([]);
    });
    await direct(token);
    await settle();
    expect(await join(token, OTHER)).toBe(404);
  });
  it('refuses anything that is not a WebSocket or not an id', async () => {
    expect((await SELF.fetch(`https://mailbox.test/v1/${ROOM}/${ROOM}`)).status).toBe(426);
    expect(await dial('/v1/short/director', newToken())).toBe(404);
  });
});

describe('while Director is here', () => {
  it('carries messages both ways and says when a room leaves', async () => {
    const token = newToken();
    const director = await direct(token);
    await settle();
    const room = await must(join(token));
    expect(await room.next()).toBe('h');
    const open = await director.nextFrom();
    if (open.t !== 'open') throw new Error('expected open');
    expect(open.slot).toBe(ROOM);
    room.say('mhello');
    expect(await director.nextFrom()).toEqual({ t: 'm', c: open.c, d: 'hello' });
    director.say({ t: 'm', c: open.c, d: 'welcome' });
    expect(await room.next()).toBe('mwelcome');
    room.ws.close(1000);
    expect(await director.nextFrom()).toEqual({ t: 'x', c: open.c });
  });
  it('keeps two rooms apart', async () => {
    const token = newToken();
    const director = await direct(token, { [ROOM]: null, [OTHER]: null });
    await settle();
    const [one, two] = [await must(join(token)), await must(join(token, OTHER))];
    await director.nextFrom();
    const second = await director.nextFrom();
    if (second.t !== 'open') throw new Error('expected open');
    director.say({ t: 'm', c: second.c, d: 'only two' });
    expect(await two.next()).toBe('h');
    expect(await two.next()).toBe('monly two');
    expect(one.heard).toEqual(['h']);
  });
  it('hangs up on a room when Director says so', async () => {
    const token = newToken();
    const director = await direct(token);
    await settle();
    const room = await must(join(token));
    const open = await director.nextFrom();
    if (open.t === 'open') director.say({ t: 'x', c: open.c });
    await room.gone();
  });
});

describe('while Director is away', () => {
  it('gives a room the newest state Director left', async () => {
    const token = newToken();
    const director = await direct(token);
    director.say({ t: 'rooms', all: false, rooms: [{ slot: ROOM, state: 'state2' }] });
    await settle();
    director.ws.close(1000);
    await settle();
    const room = await must(join(token));
    expect(await room.next()).toBe('astate2');
  });
  it('tells connected rooms when Director goes and when it returns', async () => {
    const token = newToken();
    const director = await direct(token);
    await settle();
    const room = await must(join(token));
    expect(await room.next()).toBe('h');
    director.ws.close(1000);
    expect(await room.next()).toBe('astate1');
    const back = await direct(token);
    expect(await room.next()).toBe('h');
    expect((await back.nextFrom()).t).toBe('open');
  });
  it("keeps a device's newest parcel until Director says it has it", async () => {
    const token = newToken();
    (await direct(token)).ws.close(1000);
    await settle();
    const room = await must(join(token));
    room.say(`d${TAG}.old`);
    room.say(`d${TAG}.new`);
    await settle();
    const first = await direct(token);
    const kept = await first.nextFrom();
    expect(kept).toMatchObject({ t: 'kept', slot: ROOM, d: 'new' });
    // It crashed before saving, so it is offered again.
    first.ws.close(1000);
    await settle();
    const second = await direct(token);
    const again = await second.nextFrom();
    expect(again).toEqual(kept);
    if (again.t === 'kept') second.say({ t: 'took', id: again.id });
    await settle();
    second.ws.close(1000);
    await settle();
    const third = await direct(token);
    expect((await third.nextFrom()).t).toBe('open');
  });
  it('does not lose a parcel that replaces one Director is taking', async () => {
    const token = newToken();
    (await direct(token)).ws.close(1000);
    await settle();
    const room = await must(join(token));
    room.say(`d${TAG}.first`);
    await settle();
    const director = await direct(token);
    const first = await director.nextFrom();
    await director.nextFrom();
    room.say(`d${TAG}.second`);
    const second = await director.nextFrom();
    expect(second).toMatchObject({ t: 'kept', d: 'second' });
    if (first.t === 'kept') director.say({ t: 'took', id: first.id });
    await settle();
    director.ws.close(1000);
    await settle();
    expect(await (await direct(token)).nextFrom()).toMatchObject({ t: 'kept', d: 'second' });
  });
  it('treats a Director that has gone quiet as away', async () => {
    const token = newToken();
    const director = await direct(token);
    await settle();
    await runInDurableObject(await stub(token), (_, state) => {
      const [ws] = state.getWebSockets('director');
      ws.serializeAttachment({ is: 'director', since: Date.now() - 60_000, ready: true });
    });
    const room = await must(join(token));
    expect(await room.next()).toBe('astate1');
    await director.gone();
  });
});

describe('one Director at a time, and erasing', () => {
  it('lets the newest Director take over', async () => {
    const token = newToken();
    const first = await direct(token);
    await settle();
    const second = await direct(token);
    await first.gone();
    expect(first.closed).toBe(4001);
    await settle();
    const room = await must(join(token));
    expect(await room.next()).toBe('h');
    expect((await second.nextFrom()).t).toBe('open');
  });
  it('forgets rooms Director no longer lists', async () => {
    const token = newToken();
    const director = await direct(token, { [ROOM]: 'x', [OTHER]: 'y' });
    await settle();
    const room = await must(join(token, OTHER));
    director.say({ t: 'rooms', all: true, rooms: [{ slot: ROOM, state: 'x' }] });
    await room.gone();
    expect(await join(token, OTHER)).toBe(404);
  });
  it('erases everything when told to', async () => {
    const token = newToken();
    const director = await direct(token);
    director.say({ t: 'forget' });
    expect(await director.nextFrom()).toEqual({ t: 'forgotten' });
    await director.gone();
    expect(await join(token)).toBe(404);
  });
  it('erases itself after a month without Director, but not while it is here', async () => {
    const token = newToken();
    const director = await direct(token);
    await settle();
    await runDurableObjectAlarm(await stub(token));
    const room = await must(join(token));
    expect(await room.next()).toBe('h');
    director.ws.close(1000);
    room.ws.close(1000);
    await settle();
    await runDurableObjectAlarm(await stub(token));
    expect(await join(token)).toBe(404);
  });
});

it('tells any page that it is up', async () => {
  const response = await SELF.fetch('https://mailbox.test/');
  expect(response.status).toBe(200);
  expect(response.headers.get('access-control-allow-origin')).toBe('*');
  expect(await response.text()).toBe('QBSheet mailbox\n');
});

describe('a copy that a director deployed', () => {
  const ask = async (secret: string | undefined, given: string | null, path = '/check') => {
    const token = newToken();
    const headers: Record<string, string> = { upgrade: 'websocket', authorization: `Bearer ${token}` };
    if (given !== null) headers['x-setup-secret'] = given;
    const where = path === '/check' ? path : `/v1/${await mailboxId(token)}/director`;
    const own = { MAILBOX: env.MAILBOX, SETUP_SECRET: secret };
    const response = await worker.fetch(new Request(`https://mailbox.test${where}`, { headers }), own);
    if (response.webSocket) lines.push(new Line(response.webSocket));
    return response.status;
  };

  it('lets in only a Director that knows its setup secret', async () => {
    expect(await ask('open sesame', 'open sesame')).toBe(200);
    expect(await ask('open sesame', 'open sesame', 'director')).toBe(101);
    for (const path of ['/check', 'director'])
      for (const wrong of ['guess', '', null]) expect(await ask('open sesame', wrong, path)).toBe(403);
  });

  it('stays shut until it has a secret', async () => {
    for (const secret of [undefined, ''])
      for (const given of ['', null, 'undefined']) expect(await ask(secret, given, 'director')).toBe(403);
  });
});

describe('typed codes', () => {
  const type = async (code: string) => must(dial(`/v1/join/${code}`));
  const claim = async (director: Line, codes: string[]) => {
    director.say({ t: 'codes', codes });
    const said = await director.nextFrom();
    if (said.t !== 'codes') throw new Error('expected codes');
    return said.taken;
  };
  const asked = async (director: Line) => {
    const said = await director.nextFrom();
    if (said.t !== 'ask') throw new Error('expected ask');
    return said;
  };

  it('carry a request to the right Director and its answer back', async () => {
    const director = await direct(newToken());
    expect(await claim(director, ['K7M4PX', 'K7M4PY'])).toEqual([]);
    const device = await type('K7M4PY');
    const ask = await asked(director);
    expect(ask.code).toBe('K7M4PY');
    device.say('mhello');
    expect(await director.nextFrom()).toEqual({ t: 'm', c: ask.c, d: 'hello' });
    director.say({ t: 'm', c: ask.c, d: 'key' });
    expect(await device.next()).toBe('mkey');
    director.say({ t: 'x', c: ask.c });
    await device.gone();
    expect(device.closed).toBe(1000);
  });
  it('say why when there is no such code or Director is away', async () => {
    for (const code of ['TTTTTT', 'lowers', 'K7M4P', 'K7M4P0']) {
      const nobody = await type(code);
      await nobody.gone();
      expect(nobody.closed, code).toBe(NO_SUCH_CODE);
    }
    const director = await direct(newToken());
    await claim(director, ['K7M4QX']);
    const waiting = await type('K7M4QX');
    await asked(director);
    director.ws.close(1000);
    await waiting.gone();
    expect(waiting.closed).toBe(DIRECTOR_AWAY);
    const late = await type('K7M4QX');
    await late.gone();
    expect(late.closed).toBe(DIRECTOR_AWAY);
  });
  it('belong to the tournament that had them first, until it lets go', async () => {
    const [one, two] = [await direct(newToken()), await direct(newToken())];
    expect(await claim(one, ['K7M4RX'])).toEqual([]);
    expect(await claim(two, ['K7M4RX', 'K7M4RY'])).toEqual(['K7M4RX']);
    expect(await claim(one, ['K7M4RT'])).toEqual([]);
    expect(await claim(two, ['K7M4RX', 'K7M4RY'])).toEqual([]);
    two.say({ t: 'forget' });
    expect(await two.nextFrom()).toEqual({ t: 'forgotten' });
    expect(await claim(one, ['K7M4RT', 'K7M4RY'])).toEqual([]);
  });
  it('are free again after a month', async () => {
    const director = await direct(newToken());
    await claim(director, ['K7M4TX']);
    const code = env.CODES!.get(env.CODES!.idFromName('K7M4TX'));
    expect(await code.owner()).toMatch(/^[0-9a-f]{32}$/);
    expect(await runDurableObjectAlarm(code)).toBe(true);
    expect(await code.owner()).toBeNull();
  });
  it('let only a few people wait for one code', async () => {
    const director = await direct(newToken());
    await claim(director, ['K7M4VX']);
    const ten: Line[] = [];
    for (let i = 0; i < 10; i++) ten.push(await type('K7M4VX'));
    const last = await type('K7M4VX');
    await last.gone();
    expect(last.closed).toBe(BUSY);
    ten[0].ws.close(1000);
    await settle();
    const next = await type('K7M4VX');
    await settle();
    expect(next.closed).toBeNull();
  });
  it('hang up on somebody who says too much', async () => {
    const director = await direct(newToken());
    await claim(director, ['K7M4WX']);
    const device = await type('K7M4WX');
    device.say(`m${'x'.repeat(3000)}`);
    await device.gone();
    expect(device.closed).toBe(TOO_MUCH);
  });
  it('cannot be tried without end from one address', async () => {
    const tries = await Promise.all(Array.from({ length: 80 }, () => type('TTTTTT')));
    await Promise.all(tries.map((l) => l.gone()));
    const codes = new Set(tries.map((l) => l.closed));
    expect(codes).toContain(TOO_MUCH);
  });
});

describe('finding a tournament on the same network', () => {
  const near = async (from: string) => {
    const answer = await SELF.fetch('https://mailbox.test/v1/near', {
      headers: { 'cf-connecting-ip': from },
    });
    expect(answer.headers.get('access-control-allow-origin')).toBe('*');
    return (await answer.json()) as string[];
  };
  const directFrom = async (from: string, code: string, show: string | null = code) => {
    const token = newToken();
    const line = await must(dial(`/v1/${await mailboxId(token)}/director`, token, from));
    line.say({ t: 'rooms', all: true, rooms: [{ slot: ROOM, state: 's' }] });
    line.say({ t: 'codes', codes: [code], near: show });
    expect(await line.nextFrom()).toEqual({ t: 'codes', codes: [code], taken: [] });
    await settle();
    return line;
  };
  it('answers only on that network, and only while Director is here', async () => {
    const line = await directFrom('203.0.113.7', 'K7M4BB');
    expect(await near('203.0.113.7')).toEqual(['K7M4BB']);
    expect(await near('203.0.113.8')).toEqual([]);
    line.ws.close(1000);
    await vi.waitFor(async () => expect(await near('203.0.113.7')).toEqual([]));
  });
  it('stops when Director says so, and changes with the code', async () => {
    const line = await directFrom('203.0.113.9', 'K7M4BC');
    line.say({ t: 'codes', codes: ['K7M4BD'], near: 'K7M4BD' });
    await vi.waitFor(async () => expect(await near('203.0.113.9')).toEqual(['K7M4BD']));
    line.say({ t: 'codes', codes: ['K7M4BD'], near: null });
    await vi.waitFor(async () => expect(await near('203.0.113.9')).toEqual([]));
  });
  it('does not show a code that another tournament has', async () => {
    await directFrom('203.0.113.10', 'K7M4BF', null);
    const other = await must(
      dial(`/v1/${await mailboxId('f'.repeat(64))}/director`, 'f'.repeat(64), '203.0.113.11'),
    );
    other.say({ t: 'codes', codes: ['K7M4BF'], near: 'K7M4BF' });
    expect(await other.nextFrom()).toEqual({ t: 'codes', codes: ['K7M4BF'], taken: ['K7M4BF'] });
    await settle();
    expect(await near('203.0.113.11')).toEqual([]);
  });
  it('forgets a Director that went without a word', async () => {
    await directFrom('203.0.113.12', 'K7M4BG');
    const place = env.NEAR!.get(env.NEAR!.idFromName(await networkOf('203.0.113.12')));
    expect(await runDurableObjectAlarm(place)).toBe(true);
    expect(await place.codes()).toEqual([]);
  });
  it('knows which addresses share a network', async () => {
    const same = async (a: string, b: string) => (await networkOf(a)) === (await networkOf(b));
    expect(await same('2001:db8:1:2:aaaa::1', '2001:0db8:0001:0002:bbbb:cccc:dddd:eeee')).toBe(true);
    expect(await same('2001:db8:1::5', '2001:db8:1:0:9::')).toBe(true);
    expect(await same('2001:db8:1:2::1', '2001:db8:1:3::1')).toBe(false);
    expect(await same('203.0.113.7', '203.0.113.8')).toBe(false);
  });
});

describe('which computer runs the tournament', () => {
  const host = async (token: string, term: number) =>
    must(dial(`/v1/${await mailboxId(token)}/director?term=${term}`, token));
  const heir = async (token: string) => dial(`/v1/${await mailboxId(token)}/heir`, token);

  it('gives it to a newer number, and never back to an older one', async () => {
    const token = newToken();
    const first = await host(token, 5);
    const second = await host(token, 9);
    await first.gone();
    expect(first.closed).toBe(MOVED);
    const back = await host(token, 5);
    await back.gone();
    expect(back.closed).toBe(MOVED);
    await settle();
    expect(second.closed).toBeNull();
  });
  it('lets the same computer come back', async () => {
    const token = newToken();
    const first = await host(token, 5);
    await host(token, 5);
    await first.gone();
    expect(first.closed).toBe(REPLACED);
  });
  it('carries a request to take over, and the answer', async () => {
    const token = newToken();
    const director = await host(token, 5);
    director.say({ t: 'rooms', all: true, rooms: [{ slot: ROOM, state: 'state1' }] });
    await settle();
    const asker = await must(heir(token));
    expect(await asker.next()).toBe('h');
    const { c } = (await director.nextFrom()) as { t: 'heir'; c: string };
    asker.say('msealed');
    expect(await director.nextFrom()).toEqual({ t: 'm', c, d: 'sealed' });
    director.say({ t: 'm', c, d: 'answer' });
    expect(await asker.next()).toBe('manswer');
  });
  it('says when nobody is there to ask, and wants the token', async () => {
    const token = newToken();
    const asker = await must(heir(token));
    await asker.gone();
    expect(asker.closed).toBe(DIRECTOR_AWAY);
    expect(await dial(`/v1/${await mailboxId(token)}/heir`, newToken())).toBe(403);
  });
});
