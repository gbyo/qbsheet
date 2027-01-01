import type {
  FromDirector,
  FromScorer,
  Left,
  Op,
  RoomCopy,
  RoomState,
  StaffAct,
  StaffState,
} from '@qbsheet/hub-types';
import { readCard, type Card } from './card';
import type { WhileAway } from './mailbox';
import { newId, Outbox, type Act, type Call, type Membership } from './outbox';
import { pack, type Labels, type Packed } from './result';
import { openAny, openWebRtc, type Pipe, type RouteName } from './routes';
import { queued, withActs } from './staff';

/** The staff code's place, beside the rooms. Must match `STAFF` in crates/qb-link/src/staff.rs. */
const STAFF = 0;

export type LinkStatus =
  /** Not part of a tournament. */
  | 'none'
  | 'connecting'
  | 'connected'
  /** The room already has a device, so the director is being asked. */
  | 'waiting'
  /** Keep scoring. Everything is saved here and sent when the connection returns. */
  | 'offline'
  /** This device only has a room link, so it hears nothing from Director and sends nothing. */
  | 'link'
  /** Director turned this device away. Scan the room's code again. */
  | 'refused'
  /** This page is too old for this Director. Reloading gets the new one. */
  | 'version'
  /** Director is too old for this page. It keeps trying, for when the director has updated. */
  | 'director-old'
  /** The tournament is open in a newer tab. */
  | 'elsewhere';

export interface LinkState {
  status: LinkStatus;
  room: RoomState | null;
  /** Actions Director has not confirmed yet. */
  unsent: number;
  /** What this device asked the director for. Null when it asked nothing, or the director dealt with it. */
  call: Call | null;
  /** The version of the room link that what is shown came from. Null if Director sent it. */
  version: number | null;
  /** False when this browser is not saving anything. */
  durable: boolean;
  /** This device is on the staff page rather than in a room. */
  staffed: boolean;
  /** What that page shows, with everything done here already in it. Kept while in a room, to come back to. */
  staff: StaffState | null;
  /** Things done on it that Director has not confirmed. */
  acts: number;
  /** Why the last of them could not be done. */
  problem: string | null;
}

export interface LinkOptions {
  outbox?: Outbox;
  open?: (card: Card, first: RouteName, away: WhileAway, direct: boolean) => Promise<Pipe>;
  /** Open a connection that does not go through the internet. */
  direct?: (card: Card, signal: AbortSignal) => Promise<Pipe>;
}

/** What became of a room link that was opened here. */
export type LinkOpened =
  | 'opened'
  /** This device already knows something newer, so it kept that. */
  | 'older'
  /** This device is in another room, here or in another tournament. Nothing changed. */
  | 'another-room';

/** The room, with the messages somebody here has read marked as read. */
function withRead(room: RoomState, read: number[] = []): RoomState {
  if (!read.length || !room.messages) return room;
  return { ...room, messages: room.messages.map((m) => (read.includes(m.at) ? { ...m, seen: true } : m)) };
}

/** The room without the director's messages whose time is up. */
function inDate(room: RoomState, until: Record<number, number> = {}): RoomState {
  const messages = room.messages?.filter((m) => (until[m.at] ?? m.at + MESSAGE_MS) > Date.now());
  return messages?.length === room.messages?.length ? room : { ...room, messages };
}

/** The room a device is in. */
const roomOf = (m: Membership) => m.roomId ?? m.card?.room;
/**
 * What `room` still has to tell Director, on a device that was where `before` says. What other rooms still have to
 * tell is held until the device is back in them.
 */
function calls(
  before: Membership | null | undefined,
  room: number,
): Pick<Membership, 'call' | 'calledOff' | 'held'> {
  if (!before) return {};
  const held = { ...before.held };
  const here = roomOf(before);
  if (here !== undefined) {
    if (before.call || before.calledOff !== undefined)
      held[here] = { call: before.call, calledOff: before.calledOff };
    else delete held[here];
  }
  const mine = held[room];
  delete held[room];
  return { ...mine, ...(Object.keys(held).length ? { held } : {}) };
}
/** The same games, whatever has happened in them. */
const sameGames = (a: RoomState | null, b: RoomState) =>
  JSON.stringify(a?.games.map((g) => [g.id, g.round, g.teams, g.packet])) ===
  JSON.stringify(b.games.map((g) => [g.id, g.round, g.teams, g.packet]));

/** What Director did with another device's result, in words for whoever is holding this one. */
export type Handed = Omit<Extract<FromDirector, { t: 'handed' }>, 't'>;

const PING_MS = 4000;
const QUIET_MS = 11_000;
/**
 * The mailbox says at once when Director goes, and may be counting messages, so an idle device only checks
 * now and then that the connection has not died without a word.
 */
const MAILBOX_PING_MS = 60_000;
const MAILBOX_QUIET_MS = 70_000;
/** Sealed and written as text, a parcel this size still fits in one mailbox message. */
const PARCEL_BYTES = 1_500_000;
/** Director answers a push at once, so this much silence means something went wrong with it. */
const UNANSWERED_MS = 8000;
/** While the mailbox carries everything, how long to wait before each look for a direct connection. */
const DIRECT_WAITS = [0, 15_000, 60_000, 300_000];
/** A direct connection opens well within this, or not at all. */
const DIRECT_MS = 8000;
const NO_ACTS: Act[] = [];
const WAITS = [300, 800, 2000, 4000, 8000, 15_000];
/**
 * Director stops sending a message this long after it was sent. A device that cannot hear that stops showing it
 * too. Must match FRESH_MS in crates/qb-hub/src/messages.rs.
 */
const MESSAGE_MS = 3 * 60 * 60 * 1000;
/** This page asks again this often once Director has turned out to be too old. */
const OUTDATED_MS = 30_000;
/** Must match VERSION and OLDEST in crates/qb-link/src/proto.rs, which says when to raise them. */
export const VERSION = 1;
export const OLDEST = 1;

export function deviceName() {
  const ua = navigator.userAgent;
  const kind =
    /iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)
      ? 'iPad'
      : /iPhone/.test(ua)
        ? 'iPhone'
        : /CrOS/.test(ua)
          ? 'Chromebook'
          : /Android/.test(ua)
            ? 'Android'
            : /Windows/.test(ua)
              ? 'Windows'
              : /Mac/.test(ua)
                ? 'Mac'
                : 'Device';
  const app = /Edg\//.test(ua)
    ? 'Edge'
    : /Firefox|FxiOS/.test(ua)
      ? 'Firefox'
      : /Chrome|CriOS/.test(ua)
        ? 'Chrome'
        : 'Safari';
  return `${kind} (${app})`;
}

/** One device's place in one tournament. */
export class RoomLink {
  private pipe: Pipe | null = null;
  private member: Membership | null = null;
  private listeners = new Set<() => void>();
  private snapshot: LinkState;
  private status: LinkStatus = 'none';
  private route: RouteName = 'webrtc';
  private attempt = 0;
  /** Updates what this device left in the mailbox. Set once the mailbox has said Director is away. */
  private renew: (() => void) | null = null;
  /** Director was too old for this page the last time it answered. */
  private outdated = false;
  /** The next connection goes only through the mailbox. See {@link passOver}. */
  private skipDirect = false;
  private trying = false;
  private closed = false;
  /** Looking for a direct connection, when to look next, and how often it has. */
  private seeking = false;
  private seekAt = 0;
  private seeks = 0;
  private retry: ReturnType<typeof setTimeout> | undefined;
  private clock: ReturnType<typeof setInterval> | undefined;
  private heard = 0;
  private asked = 0;
  /** The same for what was done on the staff page. */
  private acting = 0;
  /** How far each log has been sent on this connection. */
  private sent = new Map<string, number>();
  private pumping: Promise<void> | null = null;
  private pumpAgain = false;
  private writes: Promise<unknown> = Promise.resolve();
  private copies = new Map<number, (entries: string[]) => void>();
  private handed: ((answer: Handed) => void) | null = null;
  private went: ((card: Card | null) => void) | null = null;
  private problem: string | null = null;
  /** The last answer of `staffNow`, so that the same news is the same object. */
  private shown: { state: StaffState; acts: Act[]; as: StaffState } | null = null;
  private tab = newId();
  private tabs: BroadcastChannel | null = null;

  private constructor(
    private outbox: Outbox,
    private open: (card: Card, first: RouteName, away: WhileAway, direct: boolean) => Promise<Pipe>,
    private direct: (card: Card, signal: AbortSignal) => Promise<Pipe>,
  ) {
    this.snapshot = {
      status: 'none',
      room: null,
      unsent: 0,
      call: null,
      version: null,
      durable: outbox.durable,
      staffed: false,
      staff: null,
      acts: 0,
      problem: null,
    };
  }

  static async start(options: LinkOptions = {}): Promise<RoomLink> {
    const link = new RoomLink(
      options.outbox ?? (await Outbox.open()),
      options.open ?? ((card, first, away, direct) => openAny(card, first, away, undefined, direct)),
      options.direct ?? openWebRtc,
    );
    link.member = link.outbox.membership();
    // Before anything is shown, so that yesterday's instructions do not appear even for a moment.
    link.expire();
    if (typeof BroadcastChannel !== 'undefined') {
      link.tabs = new BroadcastChannel('qbsheet-link');
      link.tabs.onmessage = (e: MessageEvent<string>) => {
        if (e.data !== link.tab && link.member) link.stop('elsewhere');
      };
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('online', link.moved);
      window.addEventListener('online', link.wake);
      window.addEventListener('pageshow', link.wake);
      document.addEventListener('visibilitychange', link.wake);
    }
    link.clock = setInterval(() => link.tick(), 1000);
    if (link.member) link.connect();
    link.publish();
    return link;
  }

  /** What this device is called in a card's tournament. New each time for one it has never been in. */
  who(card: Card): { device: string; key: string | null } {
    const before = this.outbox.member(card.identity);
    return { device: before?.device ?? newId(), key: before?.key ?? null };
  }

  /**
   * Join the room on a card. Scanning another room's card moves this device there. `device` is the name it
   * has already given Director, if it has.
   */
  async join(card: Card, device?: string, who?: string): Promise<void> {
    const before = this.outbox.member(card.identity);
    const moved = !before || roomOf(before) !== card.room;
    const staff =
      card.room === STAFF
        ? { card, state: before?.staff?.state ?? null, at: before?.staff?.at ?? 0 }
        : before?.staff;
    this.member = {
      identity: card.identity,
      device: before?.device ?? device ?? newId(),
      card,
      key: before?.key ?? null,
      roomId: card.room,
      ...(moved ? {} : { link: before.link, until: before.until }),
      ...calls(before, card.room),
      room: moved ? null : before.room,
      roomAt: moved ? 0 : (before.roomAt ?? 0),
      ...(staff ? { staff } : {}),
      ...(before?.acts ? { acts: before.acts } : {}),
      ...(before?.term ? { term: before.term } : {}),
      ...(who ? { who } : {}),
      joined: Date.now(),
    };
    await this.outbox.saveMember(this.member);
    // Ask the browser not to clear this site's data when space is short.
    void navigator.storage?.persist?.().catch(() => false);
    this.drop();
    this.attempt = 0;
    this.outdated = false;
    this.connect();
  }

  /**
   * Take a room's games from a link. It works without Director, and a device that already joined this room
   * stays joined. `move` once the person has said they mean to change rooms.
   */
  async openLink(copy: RoomCopy, move = false): Promise<LinkOpened> {
    const before = this.outbox.member(copy.tournament);
    const moved = before !== null && roomOf(before) !== copy.room_id;
    const elsewhere = this.member !== null && this.member.identity !== copy.tournament;
    if ((moved || elsewhere) && !move) return 'another-room';
    const kept = !moved && before?.room && (before.roomAt ?? 0) > copy.at ? before.room : null;
    this.member = {
      identity: copy.tournament,
      device: before?.device ?? newId(),
      // With another room's card, Director would send that room's games again.
      card: moved ? null : (before?.card ?? null),
      key: before?.key ?? null,
      roomId: copy.room_id,
      ...(kept ? { link: before?.link, until: before?.until } : { link: copy.version }),
      room: kept ?? copy.room,
      roomAt: kept ? before?.roomAt : copy.at,
      ...(before?.staff ? { staff: before.staff, acts: before.acts } : {}),
      ...(before?.term ? { term: before.term } : {}),
      ...calls(before, copy.room_id),
      joined: Date.now(),
    };
    await this.outbox.saveMember(this.member);
    void navigator.storage?.persist?.().catch(() => false);
    this.drop();
    this.attempt = 0;
    this.outdated = false;
    this.connect();
    return kept && !sameGames(kept, copy.room) ? 'older' : 'opened';
  }

  /** Stop taking part. Anything unsent stays on the device. */
  async leave(): Promise<void> {
    if (this.member) await this.outbox.leave(this.member.identity);
    this.member = null;
    this.stop('none');
  }

  /** Carry on in this tab. The tab that had the room stands down. */
  takeOver(): void {
    this.attempt = 0;
    void this.outbox
      .refresh()
      .catch(() => {})
      .then(() => this.connect());
  }

  /** Begin a game from its first question. A game being resumed carries on with {@link record}. */
  begin(game: number): void {
    if (this.member) this.outbox.start(this.member.identity, game);
  }

  /** Save an action on this device, then deliver it whenever possible. Resolves once it is saved. */
  record(game: number, ops: Op[]): Promise<void> {
    const identity = this.member?.identity;
    if (!identity || !ops.length) return Promise.resolve();
    const saved = this.writes.then(async () => {
      const log = this.outbox.current(identity, game) ?? this.outbox.start(identity, game);
      await this.outbox.append(log.id, ops);
      this.publish();
      void this.pump();
      // The device may be switched off as soon as the game ends.
      this.renew?.();
    });
    this.writes = saved.catch(() => {});
    return saved;
  }

  /** Everything recorded for the game so far, so a reloaded page can carry on from it. */
  async recorded(game: number): Promise<Op[]> {
    await this.writes;
    const log = this.member && this.outbox.current(this.member.identity, game);
    if (!log) return [];
    const entries = await this.outbox.entries(log.id, 0, 100_000);
    return entries.flatMap((e) => JSON.parse(e.body) as Op[]);
  }

  /**
   * Put everything recorded for a game together, signed if Director has let this device in. With a file, it
   * is marked as belonging in that one. Null when this device has recorded nothing for the game.
   */
  async pack(game: number, labels: Labels, file?: object): Promise<Packed | null> {
    await this.writes;
    const { member } = this;
    const log = member && this.outbox.current(member.identity, game);
    if (!log) return null;
    const entries = (await this.outbox.entries(log.id, 0, 100_000)).map((e) => e.body);
    if (!entries.length) return null;
    const { identity: tournament, device, key } = member;
    return pack({ tournament, game, log: log.id, device, ...labels, entries }, key, file);
  }

  /**
   * What another device recorded for a game, from Director. Null when Director is out of reach or does
   * not answer, so the caller can say so.
   */
  async copy(game: number): Promise<Op[] | null> {
    if (!this.pipe || this.status !== 'connected') return null;
    const entries = await new Promise<string[] | null>((ok) => {
      const timer = setTimeout(() => ok(null), UNANSWERED_MS);
      this.copies.set(game, (found) => {
        clearTimeout(timer);
        this.copies.delete(game);
        ok(found);
      });
      this.say({ t: 'copy', game });
    });
    return entries && entries.flatMap((body) => JSON.parse(body) as Op[]);
  }

  /**
   * Give Director a result this device read from another one's screen. Null when Director is out of reach or
   * does not answer. Giving it twice does no harm.
   */
  async hand(text: string): Promise<Handed | null> {
    if (!this.pipe || this.status !== 'connected') return null;
    return new Promise((ok) => {
      const timer = setTimeout(() => ok(null), UNANSWERED_MS);
      this.handed = (answer) => {
        clearTimeout(timer);
        this.handed = null;
        ok(answer);
      };
      this.say({ t: 'hand', text });
    });
  }

  /** Ask the director to come. Without a connection it is kept, and sent once there is one. */
  async call(reason: string, about: Pick<Call, 'packet' | 'ruling' | 'game'>): Promise<void> {
    if (!this.member) return;
    const call: Call = { reason, ...about, at: Date.now() };
    // A new call takes the place of one Director still has, so there is nothing left to take back.
    await this.remember({ ...this.member, call, calledOff: undefined });
    this.publish();
    this.sayCall();
  }

  /** The room does not need the director any more. Without a connection, this too is sent once there is one. */
  async callOff(): Promise<void> {
    if (!this.member) return;
    const calledOff = this.member.call?.at ?? this.member.calledOff;
    await this.remember({ ...this.member, call: undefined, calledOff });
    this.publish();
    if (this.status === 'connected') this.say({ t: 'call-off' });
  }

  /** Somebody here has read the director's message from `at`. Kept until Director knows. */
  async read(at: number): Promise<void> {
    const { member } = this;
    if (!member?.room || member.read?.includes(at)) return;
    const read = [...(member.read ?? []), at];
    await this.remember({ ...member, read, room: withRead(member.room, read) });
    this.publish();
    if (this.status === 'connected') this.say({ t: 'seen', at });
  }

  private sayCall() {
    const call = this.member?.call;
    if (!call || call.known || this.status !== 'connected' || !this.member?.room?.calls) return;
    const { reason, packet, ruling, game, at } = call;
    this.say({ t: 'call', reason, packet, ...(ruling ? { ruling } : {}), game, at });
  }

  /** Do something as staff. It shows at once, and is sent whenever that is possible. */
  async act(act: StaffAct): Promise<void> {
    if (!this.member) return;
    const next = { id: newId(), at: Date.now() + (this.member.ahead ?? 0), act };
    this.problem = null;
    // Shown before it is saved, so that a tick does not flicker.
    this.member = { ...this.member, acts: queued(this.member.acts ?? NO_ACTS, next) };
    this.publish();
    await this.remember(this.member);
    if (this.status === 'connected') this.sayAct(next);
    this.renew?.();
  }

  private sayAct(act: Act) {
    this.acting ||= Date.now();
    this.say({ t: 'act', ...act });
  }

  /** Say who is holding this device while the director is being asked about it. */
  async introduce(who: string): Promise<void> {
    if (!this.member) return;
    await this.remember({ ...this.member, who });
    if (this.pipe && this.member.card) this.say(this.hello(this.member, this.member.card));
  }

  /** Go from the staff page to score in a room. False when Director is out of reach. */
  async go(room: number): Promise<boolean> {
    if (!this.pipe || this.status !== 'connected') return false;
    const card = await new Promise<Card | null>((ok) => {
      const timer = setTimeout(() => ok(null), UNANSWERED_MS);
      this.went = (found) => {
        clearTimeout(timer);
        this.went = null;
        ok(found);
      };
      this.say({ t: 'go', room });
    });
    if (card) await this.join(card);
    return card !== null;
  }

  /** Go back to the staff page. Everything scored in the room is still sent. */
  async toStaff(): Promise<void> {
    const card = this.member?.staff?.card;
    if (card) await this.join(card);
  }

  private staffNow(): StaffState | null {
    const state = this.member?.staff?.state;
    if (!state) return null;
    const acts = this.member?.acts ?? NO_ACTS;
    if (this.shown?.state !== state || this.shown.acts !== acts)
      this.shown = { state, acts, as: withActs(state, acts) };
    return this.shown.as;
  }

  /** Whether Director has confirmed a game's final score, and everything recorded for it. */
  delivered(game: number): boolean {
    const log = this.member && this.outbox.current(this.member.identity, game);
    return !!log?.finished && log.acked >= log.seq;
  }

  /** The tournament this device is in, as a short stable name. */
  get tournamentId(): string | null {
    return this.member?.identity.slice(0, 16) ?? null;
  }

  readonly getState = () => this.snapshot;
  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  close() {
    this.closed = true;
    clearInterval(this.clock);
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', this.moved);
      window.removeEventListener('online', this.wake);
      window.removeEventListener('pageshow', this.wake);
      document.removeEventListener('visibilitychange', this.wake);
    }
    this.tabs?.close();
    this.drop();
  }

  private publish() {
    const logs = this.member ? this.outbox.unsent(this.member.identity) : [];
    const staffed = this.member !== null && roomOf(this.member) === STAFF;
    const next: LinkState = {
      status: this.status,
      room: staffed ? null : (this.member?.room ?? null),
      unsent: logs.reduce((n, l) => n + l.seq - l.acked, 0),
      call: this.member?.call ?? null,
      version: this.member?.link ?? null,
      durable: this.outbox.durable,
      staffed,
      staff: this.staffNow(),
      acts: this.member?.acts?.length ?? 0,
      problem: this.problem,
    };
    const now = this.snapshot;
    if ((Object.keys(next) as (keyof LinkState)[]).every((k) => next[k] === now[k])) return;
    this.snapshot = next;
    this.listeners.forEach((f) => f());
  }

  private set(status: LinkStatus) {
    this.status = status;
    this.publish();
  }
  private drop() {
    clearTimeout(this.retry);
    const pipe = this.pipe;
    this.pipe = null;
    pipe?.close();
  }
  private stop(status: LinkStatus) {
    this.outdated = false;
    this.drop();
    this.set(status);
  }

  /** Another network may allow what the last one did not. */
  private moved = () => {
    this.seeks = 0;
    this.seekAt = 0;
  };

  /**
   * The mailbox works, so nothing waits for this. A direct connection needs no internet and uses none of the
   * mailbox's allowance, so use one as soon as it can be had. Director drops the old connection when this
   * device says hello on the new one, and anything lost in between is still unsent here.
   */
  private async seek(from: Pipe) {
    const card = this.member?.card;
    if (this.seeking || !card) return;
    this.seeking = true;
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), DIRECT_MS);
    try {
      const pipe = await this.direct(card, stop.signal);
      const { member } = this;
      if (this.pipe !== from || this.status !== 'connected' || !member?.card) return pipe.close();
      this.opened(pipe, member, member.card);
      from.close();
    } catch {
      // This network keeps the two apart. The mailbox carries on.
    } finally {
      clearTimeout(timer);
      this.seekAt = Date.now() + DIRECT_WAITS[Math.min(++this.seeks, DIRECT_WAITS.length - 1)];
      this.seeking = false;
    }
  }

  /** The page came back, or the network did. Do not wait for the timer. */
  private wake = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    if (this.pipe && Date.now() - this.heard > PING_MS * 2) this.lost();
    // Only "Use this tab" takes the room back from another tab.
    const stood = this.status === 'refused' || this.status === 'version' || this.status === 'elsewhere';
    if (this.pipe || !this.member || stood) return;
    this.attempt = 0;
    void this.outbox.refresh().catch(() => {});
    this.connect();
  };

  private connect() {
    clearTimeout(this.retry);
    const member = this.member;
    if (this.trying || this.closed || this.pipe || !member) return;
    this.renew = null;
    this.tabs?.postMessage(this.tab);
    const { card } = member;
    if (!card) return this.set('link');
    this.trying = true;
    if (!this.outdated) this.set(this.attempt === 0 ? 'connecting' : 'offline');
    // The room's state may arrive from the mailbox meanwhile, which leaves the card as it was.
    const same = () => this.member?.card === card;
    const direct = !this.skipDirect;
    this.skipDirect = false;
    const away: WhileAway = (left, renew) => {
      this.renew = renew;
      return this.whileAway(member, left);
    };
    this.open(card, this.route, away, direct)
      .then(
        (pipe) => {
          this.trying = false;
          // Something changed while this was opening.
          if (this.closed || !this.member || !same() || this.status === 'elsewhere') {
            pipe.close();
            if (this.status !== 'elsewhere') this.connect();
            return;
          }
          this.opened(pipe, this.member, card);
        },
        () => {
          this.trying = false;
          if (!same()) this.connect();
          else if (this.status !== 'elsewhere') this.later();
        },
      )
      .catch(() => this.lost());
  }

  private later() {
    if (this.closed || !this.member) return;
    this.set(this.outdated ? 'director-old' : 'offline');
    // The mailbox works, so go straight back to waiting in it.
    const soon = this.renew ? 1000 : WAITS[Math.min(this.attempt, WAITS.length - 1)];
    const wait = this.outdated ? OUTDATED_MS : soon;
    this.attempt += 1;
    // Spread out, so forty rooms do not all return at the same moment.
    this.retry = setTimeout(() => this.connect(), wait * (0.7 + Math.random() * 0.6));
  }

  private lost() {
    if (!this.pipe) return;
    this.drop();
    if (this.status === 'connected' || this.status === 'waiting') this.attempt = 0;
    this.later();
  }

  private opened(pipe: Pipe, member: Membership, card: Card) {
    this.pipe = pipe;
    this.route = pipe.route;
    this.heard = Date.now();
    this.asked = 0;
    this.acting = 0;
    this.sent.clear();
    pipe.onClose = () => {
      if (this.pipe === pipe) this.lost();
    };
    pipe.onText = (text) => {
      if (this.pipe !== pipe) return;
      this.heard = Date.now();
      void this.hear(JSON.parse(text) as FromDirector).catch(() => this.pipe === pipe && this.lost());
    };
    this.say(this.hello(member, card));
  }

  private hello(member: Membership, card: Card): FromScorer {
    return {
      t: 'hello',
      v: VERSION,
      oldest: OLDEST,
      device: member.device,
      name: deviceName(),
      room: card.room,
      secret: card.secret,
      key: member.key,
      // Every log, not only unsent ones: Director may have come back from an older copy of its file.
      logs: this.outbox.logsOf(member.identity).map((l) => ({ log: l.id, seq: l.seq, hash: l.hash })),
      ...(member.term ? { term: member.term } : {}),
      ...(member.who ? { who: member.who } : {}),
    };
  }

  /**
   * The internet mailbox answered, but Director is not there. Use what Director left for this room, and
   * leave what Director does not have yet. That is only a copy: it stays unsent here until Director says
   * it has it.
   */
  private async whileAway(asked: Membership, left: Left | null) {
    if (!asked.card || this.member?.card !== asked.card || this.pipe) return null;
    this.route = 'mailbox';
    this.outdated = false;
    // It is known now, so do not leave the page saying it is connecting.
    this.status = 'offline';
    if (left && this.current(left.term)) {
      await this.use(left.room, left.at, Math.max(0, Date.now() - left.at));
      // That one is the same for everybody, so keep what is only about this device.
      const mine = this.member?.staff?.state;
      if (left.staff)
        await this.useStaff({ ...left.staff, me: mine?.me ?? null, duties: mine?.duties ?? [] }, left.at);
    }
    this.publish();
    const member = this.member;
    await this.writes;
    const logs = this.outbox.unsent(member.identity);
    const acts = member.acts ?? NO_ACTS;
    if (!logs.length && !acts.length) return null;
    // A device with a key says nothing about its card, so that a parcel opened late cannot move it back
    // to a room it has left.
    const hello = {
      ...this.hello(member, asked.card),
      ...(member.key ? { secret: null } : {}),
    } as FromScorer;
    const parcel = async (from: (log: (typeof logs)[number]) => number) => {
      const messages: FromScorer[] = [hello];
      for (const log of logs) {
        const entries = await this.outbox.entries(log.id, from(log), 100_000);
        if (entries.length) messages.push({ t: 'push', log: log.id, game: log.game, entries });
      }
      for (const a of acts) messages.push({ t: 'act', ...a });
      return messages.map((m) => JSON.stringify(m));
    };
    // The whole of each game, not only what is unacknowledged: Director may come back from an older copy
    // of its file while this device is switched off.
    let texts = await parcel(() => 0);
    // The mailbox takes only so much, and leaving what is new beats leaving nothing.
    if (new TextEncoder().encode(JSON.stringify(texts)).length > PARCEL_BYTES)
      texts = await parcel((log) => log.acked);
    return { from: member.device, texts };
  }

  /**
   * Whether something with this number is from the computer that runs the tournament, as far as this device
   * has heard. Another computer that takes it over has a higher one, and its own clock.
   */
  private current(term = 0): boolean {
    const member = this.member;
    if (!member || term < (member.term ?? 0)) return false;
    if (term > (member.term ?? 0)) {
      const staff = member.staff ? { staff: { ...member.staff, at: 0 } } : {};
      // Known at once, and saved as soon as it can be.
      void this.remember({ ...member, term, roomAt: 0, ...staff }).catch(() => {});
    }
    return true;
  }

  /**
   * This computer does not run the tournament any more. Keep looking for the one that does, through the
   * mailbox next time, because this one may well answer a direct connection first again.
   */
  private passOver() {
    this.skipDirect = true;
    this.seekAt = Date.now() + DIRECT_WAITS[DIRECT_WAITS.length - 1];
    this.lost();
  }

  /** Take a room's state, unless this device has seen a newer one. */
  private async use(room: RoomState, at: number, ago = 0) {
    const member = this.member;
    if (member && (!member.room || at >= (member.roomAt ?? 0)))
      await this.remember({ ...member, ...this.told(room, member, at, ago), roomAt: at, link: undefined });
  }

  /**
   * What Director says about this room, and what was read here that it does not know about yet. It wrote this
   * `at` a time by its own clock, `ago` this long if it has been waiting in the mailbox.
   */
  private told(
    room: RoomState,
    member: Membership,
    at: number,
    ago = 0,
  ): Pick<Membership, 'room' | 'read' | 'until'> {
    const unknown = (room.messages ?? []).filter((m) => !m.seen).map((m) => m.at);
    const read = member.read?.filter((at) => unknown.includes(at));
    // How long each had left is worked out on Director's clock, so this device's does not have to agree.
    const until = room.messages?.length
      ? Object.fromEntries(
          room.messages.map((m) => [
            m.at,
            member.until?.[m.at] ?? Date.now() + MESSAGE_MS - Math.max(0, at - m.at) - ago,
          ]),
        )
      : undefined;
    return { read: read?.length ? read : undefined, until, room: inDate(withRead(room, read), until) };
  }
  private sayRead() {
    this.member?.read?.forEach((at) => this.say({ t: 'seen', at }));
  }

  private async useStaff(state: StaffState, at: number) {
    const member = this.member;
    if (member?.staff && at >= member.staff.at)
      await this.remember({ ...member, staff: { ...member.staff, state, at } });
  }

  /** Director said what it knows about this room's call. */
  private async settleCall() {
    const member = this.member;
    if (!member) return;
    if (member.calledOff !== undefined) {
      if (member.room?.call?.at === member.calledOff) this.say({ t: 'call-off' });
      else await this.remember({ ...member, calledOff: undefined });
      return;
    }
    const call = member.call;
    if (!call) return;
    if (member.room?.call?.at === call.at) {
      if (!call.known) await this.remember({ ...member, call: { ...call, known: true } });
    } else if (call.known) await this.remember({ ...member, call: undefined });
  }

  private say(m: FromScorer) {
    try {
      this.pipe?.send(JSON.stringify(m));
    } catch {
      this.lost();
    }
  }

  private async hear(m: FromDirector) {
    if (m.t === 'no' && m.why === 'moved') return this.passOver();
    if ((m.t === 'welcome' || m.t === 'room') && !this.current(m.term)) return this.passOver();
    const member = this.member;
    if (!member?.card) return;
    switch (m.t) {
      case 'welcome': {
        this.attempt = 0;
        this.outdated = false;
        const card = { ...member.card, certificate: m.certificate, host: m.host };
        if (m.addresses.length) card.addresses = m.addresses;
        const told = this.told(m.room, member, m.at);
        await this.remember({
          ...member,
          key: m.key,
          card,
          ...told,
          roomAt: m.at,
          ahead: m.at - Date.now(),
          link: undefined,
          who: undefined,
          ...(member.staff && card.room === STAFF ? { staff: { ...member.staff, card } } : {}),
        });
        for (const h of m.logs) await this.resume(h.log, h.seq, h.hash);
        await this.settleCall();
        this.set('connected');
        this.sayCall();
        this.sayRead();
        for (const a of this.member?.acts ?? []) this.sayAct(a);
        void this.pump();
        return;
      }
      case 'staff':
        await this.useStaff(m.staff, m.at);
        this.publish();
        return;
      case 'did': {
        const acts = member.acts?.filter((a) => a.id !== m.id);
        this.problem = m.problem ?? this.problem;
        this.acting = acts?.length ? Date.now() : 0;
        await this.remember({ ...member, acts: acts?.length ? acts : undefined });
        this.publish();
        return;
      }
      case 'card':
        this.went?.(readCard(m.card));
        return;
      case 'wait':
        this.outdated = false;
        return this.set('waiting');
      case 'no':
        if (m.why === 'version' && m.v !== undefined && m.v < VERSION) {
          this.outdated = true;
          return this.lost();
        }
        if (m.why !== 'version' && member.link !== undefined) {
          // The director removed this device, and then someone gave it a link. The games in that still count.
          await this.remember({ ...member, card: null });
          return this.stop('link');
        }
        if (m.why !== 'version' && member.staff && roomOf(member) !== STAFF) {
          // Director took it back to the staff page, if it is still signed in there.
          this.problem = 'The director did not let this device score that room.';
          return this.toStaff();
        }
        return this.stop(m.why === 'version' ? 'version' : 'refused');
      case 'ack':
        this.asked = 0;
        await this.confirmed(m.log, m.seq, m.hash);
        this.publish();
        void this.pump();
        return;
      case 'fork':
        this.asked = 0;
        await this.replace(m.log);
        void this.pump();
        return;
      case 'room':
        if (m.host !== member.card.host) {
          await this.remember({ ...member, card: { ...member.card, host: m.host } });
        }
        await this.use(m.room, m.at);
        this.sayRead();
        await this.settleCall();
        this.publish();
        return;
      case 'copy':
        this.copies.get(m.game)?.(m.entries);
        return;
      case 'handed':
        this.handed?.({ title: m.title, score: m.score, text: m.text, kept: m.kept });
        return;
      case 'pong':
        return;
    }
  }

  private async remember(m: Membership) {
    if (this.member?.identity !== m.identity) return;
    this.member = m;
    await this.outbox.saveMember(m);
  }
  private async confirmed(log: string, seq: number, hash: string) {
    if ((await this.outbox.confirm(log, seq, hash)) === 'different') return this.replace(log);
    this.sent.set(log, Math.max(seq, this.sent.get(log) ?? 0));
  }
  /** Carry on from what Director holds now, which can be less than it once confirmed. */
  private async resume(log: string, seq: number, hash: string) {
    if ((await this.outbox.resume(log, seq, hash)) === 'different') return this.replace(log);
    this.sent.set(log, seq);
  }
  private replace(log: string) {
    const made = this.writes.then(() => this.outbox.fork(log));
    this.writes = made.catch(() => {});
    return made;
  }

  /** Send what Director lacks. One batch per log at a time; its acknowledgement asks for the next. */
  private pump(): Promise<void> {
    if (this.pumping) {
      this.pumpAgain = true;
      return this.pumping;
    }
    this.pumping = (async () => {
      do {
        this.pumpAgain = false;
        const pipe = this.pipe;
        if (!pipe || this.status !== 'connected' || !this.member) return;
        for (const log of this.outbox.unsent(this.member.identity)) {
          const from = this.sent.get(log.id) ?? 0;
          if (from >= log.seq || from > log.acked) continue;
          const entries = await this.outbox.entries(log.id, from);
          if (this.pipe !== pipe || !entries.length) continue;
          this.sent.set(log.id, entries[entries.length - 1].seq);
          this.asked ||= Date.now();
          this.say({ t: 'push', log: log.id, game: log.game, entries });
        }
      } while (this.pumpAgain);
    })().finally(() => (this.pumping = null));
    return this.pumping;
  }

  /** Take down messages whose time has run out while the page was open, or since it was last open. */
  private expire() {
    const member = this.member;
    if (!member?.room) return;
    const room = inDate(member.room, member.until);
    if (room === member.room) return;
    void this.remember({ ...member, room }).catch(() => {});
    this.publish();
  }

  private tick() {
    this.expire();
    if (!this.pipe) return;
    const now = Date.now();
    const slow = this.pipe.route === 'mailbox';
    const quiet = slow ? MAILBOX_QUIET_MS : QUIET_MS;
    const unanswered = [this.asked, this.acting].some((since) => since && now - since > UNANSWERED_MS);
    if (now - this.heard > quiet || unanswered) return this.lost();
    if (now - this.heard > (slow ? MAILBOX_PING_MS : PING_MS)) this.say({ t: 'ping' });
    if (slow && this.status === 'connected' && now >= this.seekAt) void this.seek(this.pipe);
  }
}
