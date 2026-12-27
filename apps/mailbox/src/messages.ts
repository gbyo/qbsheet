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
 */

export type FromDirector =
  /** `all` replaces every room; otherwise only those listed change. `state` is null where none is left. */
  | { t: 'rooms'; all: boolean; rooms: { slot: string; state: string | null }[] }
  | { t: 'm'; c: string; d: string }
  /** Hang up on a room. */
  | { t: 'x'; c: string }
  /** Something kept for Director is on its disk now. */
  | { t: 'took'; id: number }
  /** Erase this mailbox. */
  | { t: 'forget' };

export type ToDirector =
  | { t: 'open'; c: string; slot: string }
  | { t: 'm'; c: string; d: string }
  | { t: 'x'; c: string }
  | { t: 'kept'; id: number; slot: string; d: string }
  | { t: 'forgotten' };

/** Close codes. */
export const REPLACED = 4001;
export const NOT_YOURS = 4003;
export const TOO_MUCH = 4009;
