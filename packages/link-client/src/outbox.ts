/**
 * What this device has recorded and what Director has confirmed.
 *
 * An entry is written here before anything is sent, and stays until long after Director has it. If the
 * browser refuses to store anything, a copy in memory still works until the page closes.
 */
import type { Op, RoomState, StaffAct, StaffState, WireEntry } from '@qbsheet/hub-types';
import type { Card } from './card';
import { entryHash } from './hash';

/** A tournament this device has joined, keyed by Director's identity. */
export interface Call {
  reason: string;
  /** It is about the packet, so Director can offer another one. */
  packet: boolean;
  /** Only somebody directing can settle it, so helpers cannot say that it is done with. */
  ruling?: boolean;
  game: number | null;
  at: number;
  /** Director has it. */
  known?: boolean;
}

/** Something done on a staff device that Director has not confirmed. */
export interface Act {
  id: string;
  /** When it was done, by Director's clock. */
  at: number;
  act: StaffAct;
}

/** This device signed in with the staff code, and can come back to the staff page from any room. */
export interface StaffPlace {
  card: Card;
  state: StaffState | null;
  /** When Director wrote `state`, by Director's clock. */
  at: number;
}

export interface Membership {
  /** The highest number heard from a computer running the tournament. A lower one is ignored. */
  term?: number;
  identity: string;
  device: string;
  /** Null on a device that only opened a room link, which does not lead to Director. */
  card: Card | null;
  key: string | null;
  /** The room this device is in. Missing on devices that joined before there were room links. */
  roomId?: number;
  /** The version of the room link `room` came from. Missing once Director itself has said more. */
  link?: number;
  room: RoomState | null;
  /** When Director wrote `room`, by Director's clock. */
  roomAt?: number;
  /** What this device asked the director for, until the director has dealt with it. */
  call?: Call;
  /** When a call this room has taken back was made, until Director no longer has it. */
  calledOff?: number;
  /** What rooms this device has left still had to tell Director, by room, for when it comes back. */
  held?: Record<number, Pick<Membership, 'call' | 'calledOff'>>;
  staff?: StaffPlace;
  /** In the order they were done. */
  acts?: Act[];
  /** How far Director's clock was ahead of this device's when it last let the device in. */
  ahead?: number;
  /** The name typed on this device, until Director has it. */
  who?: string;
  /** When the director's messages read here were sent, until Director knows they were read. */
  read?: number[];
  /** When each of the director's messages stops being shown, by this device's clock. */
  until?: Record<number, number>;
  joined: number;
}

export interface GameLog {
  id: string;
  identity: string;
  game: number;
  seq: number;
  hash: string;
  /** Everything up to here is on Director's disk. */
  acked: number;
  changed: number;
  /** A final score is recorded, and the scoresheet has not changed since. */
  finished?: boolean;
  /** Director had something different, so a newer log carries this game on. */
  replaced?: boolean;
}

export interface StoredEntry extends WireEntry {
  log: string;
}

const KEEP_MS = 30 * 24 * 60 * 60 * 1000;

/** Some browsers now and then never answer when storage is opened. Do not leave the page waiting. */
const OPEN_MS = 5000;

const done = <T>(r: IDBRequest<T>) =>
  new Promise<T>((ok, no) => {
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });

export const newId = () => {
  const b = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
};

/**
 * Ask the browser not to clear what this site has saved when the device runs short of space. Not waited for:
 * some browsers ask the person first.
 */
function keepStorage() {
  void globalThis.navigator?.storage?.persist?.().catch(() => {});
}

export class Outbox {
  private constructor(
    private db: IDBDatabase | null,
    private members = new Map<string, Membership>(),
    private logs = new Map<string, GameLog>(),
    private memory = new Map<string, StoredEntry[]>(),
  ) {}

  /** False when this browser will not save anything, as in some private windows. */
  get durable() {
    return this.db !== null;
  }

  static async open(name = 'qbsheet-link'): Promise<Outbox> {
    try {
      const ask = indexedDB.open(name, 1);
      ask.onupgradeneeded = () => {
        ask.result.createObjectStore('members', { keyPath: 'identity' });
        ask.result.createObjectStore('logs', { keyPath: 'id' });
        ask.result.createObjectStore('entries', { keyPath: ['log', 'seq'] });
      };
      const db = await Promise.race([
        done(ask),
        new Promise<never>((_, no) => {
          setTimeout(() => no(new Error('Storage did not open.')), OPEN_MS);
        }),
      ]);
      db.onversionchange = () => db.close();
      const box = new Outbox(db);
      await box.refresh();
      await box.tidy();
      // Only a device that belongs to a room gets here, and it may hold games that exist nowhere else.
      keepStorage();
      return box;
    } catch {
      return new Outbox(null);
    }
  }

  private stores(names: string[], mode: IDBTransactionMode) {
    if (!this.db) return null;
    // `strict` asks the browser to reach the disk before it says a write is finished.
    const tx = this.db.transaction(names, mode, { durability: 'strict' });
    const finished = new Promise<void>((ok, no) => {
      tx.oncomplete = () => ok();
      tx.onabort = tx.onerror = () => no(tx.error);
    });
    finished.catch(() => {});
    return { store: (n: string) => tx.objectStore(n), finished };
  }

  /** Pick up what another tab may have written. */
  async refresh() {
    const tx = this.stores(['members', 'logs'], 'readonly');
    if (!tx) return;
    const [members, logs] = await Promise.all([
      done<Membership[]>(tx.store('members').getAll()),
      done<GameLog[]>(tx.store('logs').getAll()),
    ]);
    this.members = new Map(members.map((m) => [m.identity, m]));
    this.logs = new Map(logs.map((l) => [l.id, l]));
  }

  /** Forget games Director confirmed a month ago. Never one it has not confirmed. */
  private async tidy() {
    const old = [...this.logs.values()].filter((l) => l.acked >= l.seq && l.changed < Date.now() - KEEP_MS);
    const tx = old.length ? this.stores(['logs', 'entries'], 'readwrite') : null;
    if (!tx) return;
    for (const l of old) {
      tx.store('logs').delete(l.id);
      tx.store('entries').delete(IDBKeyRange.bound([l.id, 0], [l.id, Infinity]));
      this.logs.delete(l.id);
    }
    await tx.finished;
  }

  /** The tournament joined most recently. */
  membership(): Membership | null {
    return [...this.members.values()].sort((a, b) => b.joined - a.joined)[0] ?? null;
  }
  member(identity: string) {
    return this.members.get(identity) ?? null;
  }
  async saveMember(m: Membership) {
    this.members.set(m.identity, m);
    const tx = this.stores(['members'], 'readwrite');
    tx?.store('members').put(m);
    await tx?.finished;
  }
  async leave(identity: string) {
    this.members.delete(identity);
    const tx = this.stores(['members'], 'readwrite');
    tx?.store('members').delete(identity);
    await tx?.finished;
  }

  /** Oldest first, so a game that was begun again reaches Director in the order it was played. */
  logsOf(identity: string): GameLog[] {
    return [...this.logs.values()]
      .filter((l) => l.identity === identity && !l.replaced && l.seq > 0)
      .sort((a, b) => a.changed - b.changed);
  }
  /** Logs with anything Director has not confirmed. */
  unsent(identity: string): GameLog[] {
    return this.logsOf(identity).filter((l) => l.acked < l.seq);
  }
  current(identity: string, game: number): GameLog | null {
    const mine = [...this.logs.values()].filter(
      (l) => l.identity === identity && l.game === game && !l.replaced,
    );
    return mine.sort((a, b) => b.changed - a.changed)[0] ?? null;
  }

  /** Begin a new log for a game. An earlier one for the same game is kept and still delivered. */
  start(identity: string, game: number): GameLog {
    // Always later than the log it follows, even within one millisecond.
    const changed = Math.max(Date.now(), (this.current(identity, game)?.changed ?? 0) + 1);
    const log = { id: newId(), identity, game, seq: 0, hash: '', acked: 0, changed };
    this.logs.set(log.id, log);
    return log;
  }

  /** Save one action. When this resolves the action is on the device's disk. */
  async append(id: string, ops: Op[]): Promise<void> {
    await this.write(id, [JSON.stringify(ops)]);
  }

  private async write(id: string, bodies: string[]) {
    const known = this.logs.get(id);
    if (!known) throw new Error('That game log does not exist.');
    const tx = this.stores(['logs', 'entries'], 'readwrite');
    // Read the end of the log inside the transaction, in case another tab has added to it.
    const saved = tx ? await done<GameLog | undefined>(tx.store('logs').get(id)) : undefined;
    const log = { ...(saved && saved.seq >= known.seq ? saved : known) };
    log.changed = Math.max(Date.now(), log.changed);
    const entries = bodies.map((body) => {
      for (const { op } of JSON.parse(body) as Op[]) {
        if (op === 'final') log.finished = true;
        else if (op !== 'summary' && op !== 'roster') log.finished = false;
      }
      log.seq += 1;
      log.hash = entryHash(log.hash, id, log.seq, body);
      return { log: id, seq: log.seq, hash: log.hash, body };
    });
    if (tx) {
      for (const e of entries) tx.store('entries').add(e);
      tx.store('logs').put(log);
      await tx.finished;
    } else {
      this.memory.set(id, [...(this.memory.get(id) ?? []), ...entries]);
    }
    this.logs.set(id, log);
  }

  async entries(id: string, after: number, most = 100): Promise<WireEntry[]> {
    const tx = this.stores(['entries'], 'readonly');
    const found: StoredEntry[] = tx
      ? await done(tx.store('entries').getAll(IDBKeyRange.bound([id, after + 1], [id, Infinity]), most))
      : (this.memory.get(id) ?? []).slice(after, after + most);
    return found.map(({ seq, hash, body }) => ({ seq, hash, body }));
  }

  private async change(id: string, edit: (l: GameLog) => GameLog) {
    const tx = this.stores(['logs'], 'readwrite');
    const saved = tx ? await done<GameLog | undefined>(tx.store('logs').get(id)) : undefined;
    const log = saved ?? this.logs.get(id);
    if (!log) return;
    const next = edit(log);
    tx?.store('logs').put(next);
    await tx?.finished;
    this.logs.set(id, next);
  }

  private async agrees(log: GameLog, seq: number, hash: string) {
    if (seq === 0) return true;
    const mine = seq === log.seq ? log.hash : (await this.entries(log.id, seq - 1, 1))[0]?.hash;
    return mine === hash;
  }

  /** Director holds exactly this much, even if it once held more. The rest is unsent again. */
  async resume(id: string, seq: number, hash: string): Promise<'same' | 'different'> {
    const log = this.logs.get(id);
    if (!log) return 'same';
    if (!(await this.agrees(log, seq, hash))) return 'different';
    if (seq !== log.acked) await this.change(id, (l) => ({ ...l, acked: seq }));
    return 'same';
  }

  /** Director holds everything up to `seq`, and its hash says it is the same everything. */
  async confirm(id: string, seq: number, hash: string): Promise<'same' | 'different'> {
    const log = this.logs.get(id);
    if (!log || seq === 0) return 'same';
    if (!(await this.agrees(log, seq, hash))) return 'different';
    if (seq > log.acked) await this.change(id, (l) => ({ ...l, acked: Math.max(l.acked, seq) }));
    return 'same';
  }

  /** Director holds a different version of this log, so send ours again under a new name. */
  async fork(id: string): Promise<void> {
    const log = this.logs.get(id);
    if (!log || log.replaced) return;
    const bodies = (await this.entries(id, 0, 100_000)).map((e) => e.body);
    const next = this.start(log.identity, log.game);
    await this.write(next.id, bodies);
    await this.change(id, (l) => ({ ...l, replaced: true }));
  }
}
