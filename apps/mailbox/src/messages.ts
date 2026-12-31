/**
 * What goes over the two kinds of connection. Everything named `sealed` was encrypted by Director or a
 * room, and this service has no key for it. Must match crates/qb-link/src/routes/mailbox.rs and
 * packages/link-client/src/mailbox.ts.
 *
 * A room's frames are one letter and then its contents:
 *
 *   room -> service   m<sealed>        a message for Director
 *                     d<tag>.<sealed>  keep this for Director; replaces this device's last one
 *   service -> room   h                Director is here
 *                     a<sealed?>       Director is away; this is the room state it left, if any
 *                     m<sealed>        a message from Director
 *
 * A device that typed a room's code has no key yet, so its `m` frames are not sealed. Everything in them
 * may be seen and even changed on the way: comparing the number is what makes them safe. See
 * packages/link-client/src/join.ts.
 */

/** What a room's code is made of: letters and digits that are not easily taken for one another. */
export const CODE = /^[2346789BCDFGHJKMPQRTVWXY]{6}$/;

export type FromDirector =
  /** `all` replaces every room; otherwise only those listed change. `state` is null where none is left. */
  | { t: 'rooms'; all: boolean; rooms: { slot: string; state: string | null }[] }
  | { t: 'm'; c: string; d: string }
  /** Hang up on a room. */
  | { t: 'x'; c: string }
  /** Something kept for Director is on its disk now. */
  | { t: 'took'; id: number }
  /**
   * Every typed code. The answer says which of them another tournament has. `near` is the one that people on
   * Director's own network may use without typing it.
   */
  | { t: 'codes'; codes: string[]; near?: string | null }
  /** Erase this mailbox. */
  | { t: 'forget' };

export type ToDirector =
  | { t: 'open'; c: string; slot: string }
  /** Somebody typed a room's code and is asking to join. */
  | { t: 'ask'; c: string; code: string }
  | { t: 'codes'; codes: string[]; taken: string[] }
  | { t: 'm'; c: string; d: string }
  | { t: 'x'; c: string }
  | { t: 'kept'; id: number; slot: string; d: string }
  | { t: 'forgotten' }
  /** Another computer with this tournament is asking to take it over. */
  | { t: 'heir'; c: string };

/** Close codes. */
export const REPLACED = 4001;
export const NOT_YOURS = 4003;
export const TOO_MUCH = 4009;
/** For a Director whose tournament another computer has taken over. The reason is that computer's number. */
export const MOVED = 4012;
/** For somebody who typed a code. */
export const NO_SUCH_CODE = 4004;
export const DIRECTOR_AWAY = 4010;
export const BUSY = 4011;
