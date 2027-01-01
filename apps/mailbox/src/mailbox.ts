/** One tournament's mailbox. It moves sealed text and knows nothing about what is inside. */
import { DurableObject } from 'cloudflare:workers';
import { BUSY, CODE, DIRECTOR_AWAY, MOVED, NOT_YOURS, REPLACED, TOO_MUCH } from './messages';
import type { FromDirector, ToDirector } from './messages';

/** A long game with its box score is about 60 KB, and one parcel may hold a few. */
const MAX_TEXT = 2 * 1024 * 1024;
const MAX_ROOMS = 600;
const MAX_DEVICES = 400;
/** Different devices that may have something waiting in one room. */
const MAX_KEPT = 12;
const MAX_CODES = 200;
/** People waiting for the director to say yes: for one code, and in all. Director itself allows rooms fewer. */
const MAX_ASKING_CODE = 10;
const MAX_ASKING = 30;
const MAX_HEIRS = 3;
/** Nothing that somebody who typed a code has to say is longer. */
const MAX_ASK = 2048;
const KEEP_MS = 30 * 24 * 60 * 60 * 1000;
/** Director says `ping` every 10 seconds. A closed laptop never says goodbye, so silence has to do. */
const QUIET_MS = 25_000;

type Who =
  /** `ready` once it has said which rooms there are. */
  | { is: 'director'; of: string; since: number; ready: boolean; network: string; near?: string }
  | { is: 'room'; c: string; slot: string }
  /** Typed a room's code, and has no key. */
  | { is: 'asker'; c: string }
  | { is: 'gone' };

export class Mailbox extends DurableObject<Cloudflare.Env> {
  private sql = this.ctx.storage.sql;

  constructor(ctx: DurableObjectState, env: Cloudflare.Env) {
    super(ctx, env);
    // Answered without waking this object.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  async fetch(request: Request): Promise<Response> {
    const { pathname, searchParams } = new URL(request.url);
    const who = pathname.slice(1);
    const [client, server] = Object.values(new WebSocketPair());
    if (who === 'director') {
      const term = Number(searchParams.get('term') ?? 0);
      const held = (await this.ctx.storage.get<number>('term')) ?? 0;
      // Another computer has taken the tournament over. This one does not get it back by returning.
      if (term < held) {
        server.accept();
        server.close(MOVED, String(held));
        return new Response(null, { status: 101, webSocket: client });
      }
      // Otherwise the newest wins: a restarted Director, or the computer that just took over.
      const before = this.director();
      if (before && term > held) this.dismiss(before, MOVED, String(term));
      else if (before) this.dismiss(before, REPLACED, 'Open somewhere else');
      this.prepare();
      await this.ctx.storage.put('term', term);
      await this.ctx.storage.setAlarm(Date.now() + KEEP_MS);
      this.ctx.acceptWebSocket(server, ['director']);
      const of = searchParams.get('of') ?? '';
      const network = searchParams.get('network') ?? '';
      server.serializeAttachment({
        is: 'director',
        of,
        since: Date.now(),
        ready: false,
        network,
      } satisfies Who);
    } else if (who === 'heir') {
      this.heir(server);
    } else if (CODE.test(who)) {
      this.ask(server, who);
    } else {
      // Nothing is written for a mailbox or a room that no Director made.
      if (!this.exists() || !this.sql.exec('SELECT 1 FROM rooms WHERE slot = ?', who).toArray().length)
        return new Response('No such room', { status: 404 });
      if (this.ctx.getWebSockets('room').length >= MAX_DEVICES)
        return new Response('Too many devices', { status: 503 });
      const me: Who = { is: 'room', c: crypto.randomUUID(), slot: who };
      this.ctx.acceptWebSocket(server, ['room', me.c]);
      server.serializeAttachment(me);
      this.introduce(server, me);
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer) {
    const who = whoIs(ws);
    if (who.is === 'gone') return;
    if (typeof message !== 'string' || message.length > MAX_TEXT)
      return this.dismiss(ws, TOO_MUCH, 'Too much');
    if (who.is === 'room') return this.fromRoom(ws, who, message);
    if (who.is === 'asker') {
      const director = this.present();
      if (!director) return this.dismiss(ws, DIRECTOR_AWAY, 'Director is away');
      if (message[0] !== 'm' || message.length > MAX_ASK) return this.dismiss(ws, TOO_MUCH, 'Too much');
      return tell(director, { t: 'm', c: who.c, d: message.slice(1) });
    }
    let said: FromDirector;
    try {
      said = JSON.parse(message) as FromDirector;
    } catch {
      return this.dismiss(ws, NOT_YOURS, 'Not understood');
    }
    await this.fromDirector(ws, who, said);
  }

  webSocketClose(ws: WebSocket) {
    this.left(ws);
  }
  webSocketError(ws: WebSocket) {
    this.left(ws);
  }

  /** Nobody has directed this tournament for a month. */
  async alarm() {
    if (this.director()) await this.ctx.storage.setAlarm(Date.now() + KEEP_MS);
    else await this.erase();
  }

  // ---- Rooms ----

  private fromRoom(ws: WebSocket, who: Who & { is: 'room' }, message: string) {
    const [kind, rest] = [message[0], message.slice(1)];
    if (kind === 'm') {
      const director = this.present();
      if (director) return tell(director, { t: 'm', c: who.c, d: rest });
      return this.introduce(ws, who);
    }
    const [, tag, sealed] = (kind === 'd' && /^([0-9a-f]{32})\.([\w-]+)$/.exec(rest)) || [];
    if (!tag) return this.dismiss(ws, NOT_YOURS, 'Not understood');
    const others = this.sql
      .exec<{ n: number }>('SELECT count(*) AS n FROM kept WHERE slot = ? AND tag <> ?', who.slot, tag)
      .one().n;
    if (others >= MAX_KEPT) return;
    // A new row, so that Director taking the last one cannot erase this one.
    this.sql.exec('DELETE FROM kept WHERE slot = ? AND tag = ?', who.slot, tag);
    const { id } = this.sql
      .exec<{
        id: number;
      }>('INSERT INTO kept (slot, tag, sealed) VALUES (?, ?, ?) RETURNING id', who.slot, tag, sealed)
      .one();
    // Director may have arrived while this was on its way. Only the new one: it has been given the rest, and
    // sending them again for every arrival would let one room bury Director in another's.
    const director = this.present();
    if (director) tell(director, { t: 'kept', id, slot: who.slot, d: sealed });
  }

  /** Tell a device whether Director is here, and Director that the device is. */
  private introduce(ws: WebSocket, who: Who & { is: 'room' }) {
    const director = this.present();
    if (!director) return ws.send(`a${this.leftFor(who.slot)}`);
    tell(director, { t: 'open', c: who.c, slot: who.slot });
    ws.send('h');
  }

  private leftFor(slot: string): string {
    const [row] = this.sql.exec<{ state: string | null }>('SELECT state FROM rooms WHERE slot = ?', slot);
    return row?.state ?? '';
  }

  // ---- Codes ----

  /** Pass on a request to join. Nothing about it is written down. */
  private ask(ws: WebSocket, code: string) {
    const director = this.present();
    const waiting = (tag: string) =>
      this.ctx.getWebSockets(tag).filter((other) => whoIs(other).is === 'asker').length;
    const refuse = !director
      ? DIRECTOR_AWAY
      : waiting(code) >= MAX_ASKING_CODE || waiting('asker') >= MAX_ASKING
        ? BUSY
        : 0;
    if (!director || refuse) {
      ws.accept();
      return ws.close(refuse, 'Not now');
    }
    const me: Who = { is: 'asker', c: crypto.randomUUID() };
    this.ctx.acceptWebSocket(ws, ['asker', code, me.c]);
    ws.serializeAttachment(me);
    tell(director, { t: 'ask', c: me.c, code });
  }

  /**
   * Put another computer through to the Director. It is heard like somebody who typed a code, so it can say
   * one short thing and hear the answer.
   */
  private heir(ws: WebSocket) {
    const director = this.present();
    const full = this.ctx.getWebSockets('heir').length >= MAX_HEIRS;
    if (!director || full) {
      ws.accept();
      return ws.close(director ? BUSY : DIRECTOR_AWAY, 'Not now');
    }
    const me: Who = { is: 'asker', c: crypto.randomUUID() };
    this.ctx.acceptWebSocket(ws, ['asker', 'heir', me.c]);
    ws.serializeAttachment(me);
    ws.send('h');
    tell(director, { t: 'heir', c: me.c });
  }

  private code = (code: string) => {
    const codes = this.env.CODES;
    return codes?.get(codes.idFromName(code));
  };

  /** Let people on Director's own network find it, or stop. */
  private async showNear(ws: WebSocket, near: string | undefined) {
    const who = whoIs(ws);
    if (who.is !== 'director' || who.near === near) return;
    ws.serializeAttachment({ ...who, near } satisfies Who);
    if (who.near) await this.near(who.network)?.remove(who.near);
    // It may have gone while that was on its way.
    if (near && whoIs(ws).is === 'director') await this.near(who.network)?.add(near);
  }
  private near = (network: string) => {
    const near = this.env.NEAR;
    return network ? near?.get(near.idFromName(network)) : undefined;
  };

  private async keepCodes(ws: WebSocket, of: string, codes: string[], near?: string | null) {
    // Only the copy that qbsheet.com/join asks has any use for them.
    if (!this.env.CODES) return;
    if (codes.length > MAX_CODES || !codes.every((c) => CODE.test(c)))
      return this.dismiss(ws, TOO_MUCH, 'Too many codes');
    const gone = this.codes().filter((c) => !codes.includes(c));
    // Written down first, so that whatever happens next they can be let go of.
    for (const c of codes) this.sql.exec('INSERT OR IGNORE INTO codes (code) VALUES (?)', c);
    for (const c of gone) this.sql.exec('DELETE FROM codes WHERE code = ?', c);
    const [mine] = await Promise.all([
      Promise.all(codes.map((c) => this.code(c)?.claim(of))),
      ...gone.map((c) => this.code(c)?.release(of)),
    ]);
    const taken = codes.filter((_, i) => !mine[i]);
    if (this.exists()) for (const c of taken) this.sql.exec('DELETE FROM codes WHERE code = ?', c);
    tell(ws, { t: 'codes', codes, taken });
    await this.showNear(ws, near && codes.includes(near) && !taken.includes(near) ? near : undefined);
  }

  private codes = () =>
    this.sql
      .exec<{ code: string }>('SELECT code FROM codes')
      .toArray()
      .map((r) => r.code);

  // ---- Director ----

  private async fromDirector(ws: WebSocket, who: Who & { is: 'director' }, said: FromDirector) {
    switch (said.t) {
      case 'rooms': {
        if (said.rooms.length > MAX_ROOMS) return this.dismiss(ws, TOO_MUCH, 'Too many rooms');
        if (said.all) {
          const slots = new Set(said.rooms.map((r) => r.slot));
          for (const { slot } of this.sql.exec<{ slot: string }>('SELECT slot FROM rooms').toArray()) {
            if (slots.has(slot)) continue;
            this.sql.exec('DELETE FROM rooms WHERE slot = ?', slot);
            this.sql.exec('DELETE FROM kept WHERE slot = ?', slot);
          }
          for (const [room, them] of this.rooms())
            if (!slots.has(them.slot)) this.dismiss(room, NOT_YOURS, 'Gone');
        }
        for (const { slot, state } of said.rooms)
          this.sql.exec('INSERT OR REPLACE INTO rooms (slot, state) VALUES (?, ?)', slot, state);
        if (who.ready) return;
        ws.serializeAttachment({ ...who, ready: true } satisfies Who);
        this.handOver(ws);
        for (const [room, them] of this.rooms()) this.introduce(room, them);
        return;
      }
      case 'm':
        return this.device(said.c)?.send(`m${said.d}`);
      case 'x': {
        const room = this.device(said.c);
        if (room) this.dismiss(room, 1000, 'Closed');
        return;
      }
      case 'codes':
        return this.keepCodes(ws, who.of, said.codes, said.near);
      case 'took':
        this.sql.exec('DELETE FROM kept WHERE id = ?', said.id);
        return;
      case 'forget':
        for (const [room] of this.rooms()) this.dismiss(room, NOT_YOURS, 'Gone');
        await Promise.all(this.codes().map((c) => this.code(c)?.release(who.of)));
        await this.erase();
        tell(ws, { t: 'forgotten' });
        return this.dismiss(ws, 1000, 'Closed');
    }
  }

  private handOver(director: WebSocket) {
    for (const row of this.sql.exec<{ id: number; slot: string; sealed: string }>(
      'SELECT id, slot, sealed FROM kept ORDER BY id',
    ))
      tell(director, { t: 'kept', id: row.id, slot: row.slot, d: row.sealed });
  }

  // ---- Connections ----

  private director(): WebSocket | undefined {
    return this.ctx.getWebSockets('director').find((ws) => whoIs(ws).is === 'director');
  }

  /** Director, if it is ready and has been heard lately. */
  private present(): WebSocket | null {
    const ws = this.director();
    const who = ws && whoIs(ws);
    if (!ws || who?.is !== 'director') return null;
    const heard = this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? 0;
    if (Date.now() - Math.max(heard, who.since) > QUIET_MS) {
      this.dismiss(ws, 1001, 'Quiet');
      return null;
    }
    return who.ready ? ws : null;
  }

  private rooms(): [WebSocket, Who & { is: 'room' }][] {
    return this.ctx.getWebSockets('room').flatMap((ws) => {
      const who = whoIs(ws);
      return who.is === 'room' ? [[ws, who] as [WebSocket, Who & { is: 'room' }]] : [];
    });
  }
  private device(c: string): WebSocket | undefined {
    return this.ctx.getWebSockets(c).find((ws) => whoIs(ws).is !== 'gone');
  }

  /** Hang up, and treat the connection as gone from this moment. */
  private dismiss(ws: WebSocket, code: number, why: string) {
    this.left(ws);
    try {
      ws.close(code, why);
    } catch {
      // It had already closed.
    }
  }

  private left(ws: WebSocket) {
    const who = whoIs(ws);
    if (who.is === 'gone') return;
    ws.serializeAttachment({ is: 'gone' } satisfies Who);
    if (who.is === 'director') {
      if (who.near) this.ctx.waitUntil(this.near(who.network)?.remove(who.near) ?? Promise.resolve());
      if (who.ready) for (const [room, them] of this.rooms()) room.send(`a${this.leftFor(them.slot)}`);
      for (const asker of this.ctx.getWebSockets('asker'))
        this.dismiss(asker, DIRECTOR_AWAY, 'Director is away');
      return;
    }
    const director = this.director();
    if (director) tell(director, { t: 'x', c: who.c });
  }

  // ---- Storage ----

  private prepare() {
    this.sql.exec('CREATE TABLE IF NOT EXISTS rooms (slot TEXT PRIMARY KEY, state TEXT)');
    this.sql.exec(
      'CREATE TABLE IF NOT EXISTS kept (id INTEGER PRIMARY KEY AUTOINCREMENT, slot TEXT, tag TEXT, sealed TEXT)',
    );
    this.sql.exec('CREATE TABLE IF NOT EXISTS codes (code TEXT PRIMARY KEY)');
  }
  private exists(): boolean {
    return this.sql.exec("SELECT 1 FROM sqlite_master WHERE name = 'rooms'").toArray().length > 0;
  }
  private async erase() {
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }
}

const whoIs = (ws: WebSocket) => (ws.deserializeAttachment() as Who | null) ?? { is: 'gone' as const };

function tell(ws: WebSocket, message: ToDirector) {
  try {
    ws.send(JSON.stringify(message));
  } catch {
    // It is closing. Its rooms are told when it has.
  }
}
