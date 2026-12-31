/**
 * A device that somebody directs from. It runs the pages of Director's own window, and this carries what they ask
 * for and what they show. It does not look inside either, so a Scorer that updates itself works with a Director
 * that does not. See docs/director-v2/SPEC.md, section 6.18.
 *
 * Nothing here is ever sent later. A request is made while Director is there, or refused.
 */
import { unzlibSync } from 'fflate';
import type { FromDirector, FromScorer, Refusal } from '@qbsheet/hub-types';
import type { Card } from './card';
import { deviceName, OLDEST, VERSION } from './link';
import type { WhileAway } from './mailbox';
import { newId } from './outbox';
import { openAny, openWebRtc, type Pipe, type RouteName } from './routes';

/** Places from here on belong to people directing. Must match DIRECTING in crates/qb-link/src/direct.rs. */
const DIRECTING = 2 ** 31;

export type DirectingStatus =
  /** Nobody gave this device a code. */
  | 'none'
  | 'connecting'
  | 'connected'
  /** Director cannot be reached. It keeps trying. */
  | 'away'
  /** The code was used, or the director ended this. */
  | 'refused'
  /** This page is too old for this Director. Reloading gets the new one. */
  | 'version'
  /** Director is too old for this page, or was started without its pages. */
  | 'director-old';

/** The pages of Director's window. */
export interface DirectorPages {
  name: string;
  script: string;
  style: string;
}

export interface DirectingState {
  status: DirectingStatus;
  tournament: string | null;
  pages: DirectorPages | null;
}

/** What a view shows, and when Director sent it. */
export interface Seen {
  text: string;
  at: number;
  /** Saved from before, and not yet sent again. */
  kept?: boolean;
}

/** What this device was given. */
interface Place {
  card: Card;
  device: string;
  /** Made here before Director first hears of it, so this device can always say it is the same one. */
  key: string;
  tournament: string | null;
  term: number;
}

/** What is kept between visits. In memory only where the browser stores nothing. */
export interface Keeper {
  get<T>(name: string): Promise<T | undefined>;
  set(name: string, value: unknown): Promise<void>;
  clear(): Promise<void>;
}

export interface DirectingOptions {
  keeper?: Keeper;
  open?: (card: Card, first: RouteName, away: WhileAway, direct: boolean) => Promise<Pipe>;
  direct?: (card: Card, signal: AbortSignal) => Promise<Pipe>;
}

/** Why something was not done. The pages show it as they show any refusal. */
export class NotDone extends Error {
  constructor(readonly refusal: Refusal) {
    super(refusal.message);
  }
}
const notDone = (message: string) => new NotDone({ message, can_force: false, newer: null });
const NOT_THERE = 'Not connected to the laptop. Nothing was changed.';

const PING_MS = 4000;
/**
 * The mailbox may count messages, and a minute is too long to think that a dead connection works. Only these few
 * devices ask this often, and only while somebody is looking.
 */
const MAILBOX_PING_MS = 15_000;
/** Director answers at once, so this much silence means that the connection has died. */
const UNANSWERED_MS = 8000;
const PONG_MS = 5000;
const DIRECT_WAITS = [0, 15_000, 60_000, 300_000];
const DIRECT_MS = 8000;
const WAITS = [300, 800, 2000, 4000, 8000, 15_000];
const OUTDATED_MS = 30_000;
/** A page that is closed without a word loses at most this much of what it showed. */
const KEEP_MS = 5000;

interface Waiting {
  /** It can only be asked again, as it changes nothing. */
  reading: boolean;
  ok: (body: unknown) => void;
  no: (why: NotDone) => void;
  timer: ReturnType<typeof setTimeout>;
}
interface Looking {
  what: unknown;
  show: (seen: Seen) => void;
}

export function unsqueeze(z: string): string {
  return new TextDecoder().decode(unzlibSync(Uint8Array.from(atob(z), (c) => c.charCodeAt(0))));
}

export class Directing {
  private pipe: Pipe | null = null;
  private place: Place | null = null;
  private pages: DirectorPages | null = null;
  private status: DirectingStatus = 'none';
  private snapshot: DirectingState = { status: 'none', tournament: null, pages: null };
  private listeners = new Set<() => void>();
  private route: RouteName = 'webrtc';
  private attempt = 0;
  private skipDirect = false;
  private trying = false;
  private closed = false;
  private seeking = false;
  private seekAt = 0;
  private seeks = 0;
  /** The mailbox answered, so only Director is missing. */
  private reached = false;
  private retry: ReturnType<typeof setTimeout> | undefined;
  private clock: ReturnType<typeof setInterval>;
  private heard = 0;
  /** When this began to wait for any word from Director. 0 when it is not. */
  private checking = 0;
  private waiting = new Map<string, Waiting>();
  private looking = new Map<number, Looking>();
  private seen = new Map<string, Seen>();
  private unkept = false;
  private keptAt = 0;
  private parts: { name: string; got: string[] } = { name: '', got: [] };

  private constructor(
    private keeper: Keeper,
    private open: NonNullable<DirectingOptions['open']>,
    private direct: NonNullable<DirectingOptions['direct']>,
  ) {
    this.clock = setInterval(() => this.tick(), 1000);
  }

  static async start(options: DirectingOptions = {}): Promise<Directing> {
    const it = new Directing(
      options.keeper ?? (await openKeeper()),
      options.open ?? ((card, first, away, direct) => openAny(card, first, away, undefined, direct)),
      options.direct ?? openWebRtc,
    );
    it.place = (await it.keeper.get<Place>('place')) ?? null;
    it.pages = (await it.keeper.get<DirectorPages>('pages')) ?? null;
    it.seen = new Map((await it.keeper.get<[string, Seen][]>('seen')) ?? []);
    if (typeof window !== 'undefined') {
      window.addEventListener('online', it.wake);
      window.addEventListener('pageshow', it.wake);
      document.addEventListener('visibilitychange', it.wake);
    }
    if (it.place) it.connect();
    it.publish();
    return it;
  }

  /** Use a code. Scanning the same one again changes nothing. */
  async join(card: Card): Promise<void> {
    if (card.room < DIRECTING) return;
    const before = this.place;
    if (before?.card.identity === card.identity && before.card.secret === card.secret) return;
    const place = { card, device: newId(), key: newId(), tournament: null, term: 0 };
    // Another tournament's scores have no business here.
    await this.keeper.clear();
    this.seen.clear();
    this.pages = null;
    this.place = place;
    // Kept before it is used, because it only works once.
    await this.keeper.set('place', place);
    this.stop('none');
    this.attempt = 0;
    this.connect();
  }

  /** Forget the tournament. Director goes on listing this device until the director removes it. */
  async leave(): Promise<void> {
    this.place = null;
    this.stop('none');
    await this.forget();
  }

  /**
   * Ask Director for something, as its own window would. If the connection is lost before the answer, this waits to
   * hear whether it was done and does not ask again.
   */
  ask(route: string, body?: unknown): Promise<unknown> {
    if (!this.pipe || this.status !== 'connected') return Promise.reject(notDone(NOT_THERE));
    const id = newId();
    return new Promise((ok, no) => {
      const timer = setTimeout(() => this.lost(), UNANSWERED_MS);
      this.waiting.set(id, { reading: body === undefined, ok, no, timer });
      const named = body !== null && typeof body === 'object' ? { ...body, id } : (body ?? null);
      this.say({ t: 'ask', id, route, body: named });
    });
  }

  /** Keep a view up to date. It is shown at once as it was last seen, if it ever was. */
  look(view: number, what: unknown, show: (seen: Seen) => void): void {
    this.looking.set(view, { what, show });
    const before = this.seen.get(JSON.stringify(what));
    if (before) show({ ...before, kept: true });
    if (this.status === 'connected') this.say({ t: 'look', view, what });
  }
  lookAway(view: number): void {
    if (this.looking.delete(view) && this.status === 'connected') this.say({ t: 'look', view, what: null });
  }

  getState = () => this.snapshot;
  subscribe = (f: () => void) => {
    this.listeners.add(f);
    return () => void this.listeners.delete(f);
  };

  close(): void {
    this.closed = true;
    clearInterval(this.clock);
    this.stop(this.status);
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', this.wake);
      window.removeEventListener('pageshow', this.wake);
      document.removeEventListener('visibilitychange', this.wake);
    }
  }

  // ---- The connection. The same rules as RoomLink, for a device with nothing to deliver.

  private get hidden() {
    return typeof document !== 'undefined' && document.visibilityState === 'hidden';
  }

  private wake = () => {
    if (this.hidden) {
      void this.keep();
      // Nobody is looking, so ask for nothing.
      if (this.status === 'connected')
        for (const view of this.looking.keys()) this.say({ t: 'look', view, what: null });
      return;
    }
    if (!this.pipe) {
      this.attempt = 0;
      this.connect();
    } else if (this.status === 'connected') {
      this.checking = Date.now();
      this.say({ t: 'ping' });
      this.showAll();
    }
  };

  private showAll() {
    for (const [view, { what }] of this.looking) this.say({ t: 'look', view, what });
  }

  private connect() {
    clearTimeout(this.retry);
    const { place } = this;
    const over = this.status === 'refused' || this.status === 'version';
    if (this.trying || this.closed || this.pipe || !place || over) return;
    this.trying = true;
    this.reached = false;
    if (this.status === 'none') this.set('connecting');
    const direct = !this.skipDirect;
    this.skipDirect = false;
    const away: WhileAway = () => {
      this.reached = true;
      if (!this.pipe) this.set('away');
      return Promise.resolve(null);
    };
    this.open(place.card, this.route, away, direct).then(
      (pipe) => {
        this.trying = false;
        if (!this.closed && this.place?.card === place.card) return this.opened(pipe, place);
        pipe.close();
        this.connect();
      },
      () => {
        this.trying = false;
        if (this.place === place) this.later();
        else this.connect();
      },
    );
  }

  private later() {
    if (this.closed || !this.place) return;
    if (this.status !== 'director-old') this.set('away');
    // With the mailbox there, go straight back to waiting in it.
    const soon = this.reached ? 1000 : WAITS[Math.min(this.attempt, WAITS.length - 1)];
    const wait = this.status === 'director-old' ? OUTDATED_MS : soon;
    this.attempt += 1;
    this.retry = setTimeout(() => this.connect(), wait * (0.7 + Math.random() * 0.6));
  }

  private opened(pipe: Pipe, { card, device, key, term }: Place) {
    this.pipe = pipe;
    this.route = pipe.route;
    this.heard = Date.now();
    this.checking = Date.now();
    pipe.onClose = () => {
      if (this.pipe === pipe) this.lost();
    };
    pipe.onText = (text) => {
      if (this.pipe !== pipe) return;
      this.heard = Date.now();
      this.checking = 0;
      this.hear(JSON.parse(text) as FromDirector);
    };
    this.say({
      t: 'hello',
      v: VERSION,
      oldest: OLDEST,
      device,
      name: deviceName(),
      room: card.room,
      secret: card.secret,
      key,
      logs: [],
      ...(term ? { term } : {}),
    });
  }

  private drop() {
    const { pipe } = this;
    this.pipe = null;
    pipe?.close();
    for (const [id, w] of this.waiting) {
      clearTimeout(w.timer);
      if (!w.reading) continue;
      this.waiting.delete(id);
      w.no(notDone(NOT_THERE));
    }
  }

  private lost() {
    if (!this.pipe) return;
    this.drop();
    if (this.status === 'connected') this.attempt = 0;
    this.later();
  }

  private stop(status: DirectingStatus) {
    clearTimeout(this.retry);
    this.drop();
    for (const w of this.waiting.values()) w.no(notDone(NOT_THERE));
    this.waiting.clear();
    this.set(status);
  }

  /** Another computer runs the tournament now. This one may well answer a direct connection first again. */
  private passOver() {
    this.skipDirect = true;
    this.seekAt = Date.now() + DIRECT_WAITS[DIRECT_WAITS.length - 1];
    this.lost();
  }

  private say(m: FromScorer) {
    try {
      this.pipe?.send(JSON.stringify(m));
    } catch {
      this.lost();
    }
  }

  private hear(m: FromDirector) {
    const { place } = this;
    if (!place) return;
    switch (m.t) {
      case 'no':
        if (m.why === 'moved') return this.passOver();
        if (m.why === 'version') {
          if (m.v === undefined || m.v >= VERSION) return this.stop('version');
          this.set('director-old');
          return this.lost();
        }
        this.stop('refused');
        // What it showed was only ever for somebody directing.
        return void this.forget();
      case 'directing': {
        if ((m.term ?? 0) < place.term) return this.passOver();
        const card = { ...place.card, certificate: m.certificate, host: m.host };
        if (m.addresses.length) card.addresses = m.addresses;
        this.place = { ...place, card, tournament: m.tournament, term: m.term ?? 0 };
        void this.keeper.set('place', this.place);
        this.attempt = 0;
        this.set(m.pages === null ? 'director-old' : 'connected');
        if (m.pages === null) return this.lost();
        if (m.pages !== this.pages?.name) this.say({ t: 'send-pages' });
        for (const id of this.waiting.keys()) this.say({ t: 'was-done', id });
        if (!this.hidden) this.showAll();
        return;
      }
      case 'answer': {
        const w = this.take(m.id);
        if (m.ok) w?.ok(m.body);
        else w?.no(new NotDone(m.body as Refusal));
        return;
      }
      case 'done': {
        const w = this.take(m.id);
        if (m.done) w?.ok({ ok: true });
        else w?.no(notDone('The connection was lost before the laptop had this. Nothing was changed.'));
        return;
      }
      case 'shown': {
        const looking = this.looking.get(m.view);
        if (!looking) return;
        const seen = { text: unsqueeze(m.z), at: Date.now() };
        this.seen.set(JSON.stringify(looking.what), seen);
        this.unkept = true;
        looking.show(seen);
        return;
      }
      case 'pages':
        return this.addPart(m);
    }
  }

  private take(id: string) {
    const w = this.waiting.get(id);
    clearTimeout(w?.timer);
    this.waiting.delete(id);
    return w;
  }

  private addPart({ name, part, parts, z }: Extract<FromDirector, { t: 'pages' }>) {
    if (part === 0) this.parts = { name, got: [] };
    if (this.parts.name !== name || this.parts.got.length !== part) return;
    this.parts.got.push(z);
    if (part + 1 < parts) return;
    const { script, style } = JSON.parse(unsqueeze(this.parts.got.join(''))) as DirectorPages;
    this.parts = { name: '', got: [] };
    this.pages = { name, script, style };
    void this.keeper.set('pages', this.pages);
    this.publish();
  }

  private async seek(from: Pipe) {
    const card = this.place?.card;
    if (this.seeking || !card) return;
    this.seeking = true;
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), DIRECT_MS);
    try {
      const pipe = await this.direct(card, stop.signal);
      // Something on its way would have to be asked about, so leave that for the next look.
      if (this.pipe !== from || this.status !== 'connected' || !this.place || this.waiting.size)
        return pipe.close();
      this.opened(pipe, this.place);
      from.close();
    } catch {
      // This network keeps the two apart. The mailbox carries on.
    } finally {
      clearTimeout(timer);
      this.seekAt = Date.now() + DIRECT_WAITS[Math.min(++this.seeks, DIRECT_WAITS.length - 1)];
      this.seeking = false;
    }
  }

  private tick() {
    const now = Date.now();
    if (this.unkept && now - this.keptAt > KEEP_MS) void this.keep();
    if (!this.pipe || this.hidden) return;
    const slow = this.pipe.route === 'mailbox';
    if (this.checking && now - this.checking > PONG_MS) return this.lost();
    if (!this.checking && now - this.heard > (slow ? MAILBOX_PING_MS : PING_MS)) {
      this.checking = now;
      this.say({ t: 'ping' });
    }
    if (slow && this.status === 'connected' && now >= this.seekAt) void this.seek(this.pipe);
  }

  private async keep() {
    if (!this.unkept || !this.place) return;
    this.unkept = false;
    this.keptAt = Date.now();
    await this.keeper.set('seen', [...this.seen]);
  }
  private async forget() {
    this.place = null;
    this.pages = null;
    this.seen.clear();
    this.unkept = false;
    await this.keeper.clear();
    this.publish();
  }

  private set(status: DirectingStatus) {
    this.status = status;
    this.publish();
  }
  private publish() {
    const next = { status: this.status, tournament: this.place?.tournament ?? null, pages: this.pages };
    const was = this.snapshot;
    if (was.status === next.status && was.tournament === next.tournament && was.pages === next.pages) return;
    this.snapshot = next;
    this.listeners.forEach((f) => f());
  }
}

/** Some browsers now and then never answer when storage is opened. */
const OPEN_MS = 5000;

async function openKeeper(): Promise<Keeper> {
  const memory = new Map<string, unknown>();
  const inMemory: Keeper = {
    get: <T>(name: string) => Promise.resolve(memory.get(name) as T | undefined),
    set: async (name, value) => void memory.set(name, value),
    clear: async () => memory.clear(),
  };
  const done = <T>(r: IDBRequest<T>) =>
    new Promise<T>((ok, no) => {
      r.onsuccess = () => ok(r.result);
      r.onerror = () => no(r.error);
    });
  try {
    const ask = indexedDB.open('qbsheet-directing', 1);
    ask.onupgradeneeded = () => void ask.result.createObjectStore('kept');
    const db = await Promise.race([
      done(ask),
      new Promise<never>((_, no) => setTimeout(() => no(new Error('Storage did not open.')), OPEN_MS)),
    ]);
    const kept = (mode: IDBTransactionMode) => db.transaction('kept', mode).objectStore('kept');
    return {
      get: <T>(name: string) => done(kept('readonly').get(name) as IDBRequest<T | undefined>),
      // The page goes on with what it has in memory if the browser will not store it.
      set: (name, value) =>
        done(kept('readwrite').put(value, name)).then(
          () => {},
          () => {},
        ),
      clear: () =>
        done(kept('readwrite').clear()).then(
          () => {},
          () => {},
        ),
    };
  } catch {
    return inMemory;
  }
}
