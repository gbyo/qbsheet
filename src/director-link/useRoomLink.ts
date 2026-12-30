/** The one connection to Director this page holds. Loaded only on devices that have joined a room. */
import { useEffect, useState, useSyncExternalStore } from 'react';
import type { RoomCopy } from '@qbsheet/hub-types';
import type { LinkState, NotJoined, RoomLink } from '@qbsheet/link-client';

const FLAG = 'qbsheet-director-room';
const NONE: LinkState = { status: 'none', room: null, unsent: 0, call: null, version: null, durable: true };

let card: string | null = null;
/** What came after `#r=` in a room link. */
let given: string | null = null;
/** This page was opened by one of those, whether or not it turned out to be any good. */
let came = false;
let news: LinkNews | null = null;
let link: Promise<RoomLink> | null = null;
let typing = false;

/**
 * Take a room card or a room link out of the address before anything else runs, so it is not logged or left on screen.
 * Returns true when there was one.
 */
export function captureRoomCard(target: Window = window): boolean {
  const found = /^#j=([\w-]+)$/.exec(target.location.hash);
  // A message can leave a full stop or a bracket on the end of a link.
  const link = /^#r=(\w*)/.exec(target.location.hash);
  if (found) card = found[1];
  else if (link) given = link[1];
  else return false;
  came = true;
  target.history.replaceState(target.history.state, '', target.location.pathname + target.location.search);
  return true;
}

/** Whether this page was opened from qbsheet.com/join, which is a page that leads here. */
export function captureJoinPage(target: Window = window): void {
  if (target.location.hash !== '#join') return;
  typing = true;
  target.history.replaceState(target.history.state, '', target.location.pathname + target.location.search);
}
export const wantsToType = () => typing;

function remembered(): boolean {
  try {
    return localStorage.getItem(FLAG) === '1';
  } catch {
    return false;
  }
}
function remember(yes: boolean) {
  try {
    if (yes) localStorage.setItem(FLAG, '1');
    else localStorage.removeItem(FLAG);
  } catch {
    // Nothing is stored in this browser, so the room lasts as long as the page does.
  }
}

/** Whether this device belongs to a room, or is about to. */
export const hasRoom = () => came || remembered();

function start(): Promise<RoomLink> {
  link ??= import('@qbsheet/link-client').then(async ({ RoomLink, readCard, readRoomLink }) => {
    const opened = await RoomLink.start();
    const scanned = card && readCard(card);
    card = null;
    if (scanned) {
      remember(true);
      await opened.join(scanned);
    }
    if (given !== null) {
      const copy = readRoomLink(given);
      given = null;
      news = await take(opened, copy);
    }
    return opened;
  });
  return link;
}

/** What to say about a room link that did not simply open. */
export type LinkNews =
  | { kind: 'damaged' | 'newer' }
  | { kind: 'older'; copy: RoomCopy }
  /** Waits for the person to say yes. */
  | { kind: 'another-room'; copy: RoomCopy };

async function take(link: RoomLink, copy: RoomCopy | 'damaged' | 'newer', move = false) {
  if (typeof copy === 'string') return { kind: copy };
  const became = await link.openLink(copy, move);
  if (became !== 'another-room') remember(true);
  return became === 'opened' ? null : { kind: became, copy };
}

export interface Room {
  link: RoomLink | null;
  /** The room could not even be opened, for example because the page only half loaded. */
  failed: boolean;
  state: LinkState;
  /** Set when a room link was opened and there is something to say about it. */
  news: LinkNews | null;
  /** Change to the room in that link, or stay in this one. */
  settle: (move: boolean) => Promise<void>;
  leave: () => Promise<void>;
  /** Join by typing a room's code. Resolves to null once this device is in, or to why it is not. */
  join: (code: string, onNumber: (n: string) => void, signal: AbortSignal) => Promise<NotJoined | null>;
}

export function useRoomLink(): Room {
  const [opened, setOpened] = useState<RoomLink | null>(null);
  const [failed, setFailed] = useState(false);
  const [said, setSaid] = useState<LinkNews | null>(null);
  useEffect(() => {
    if (!hasRoom()) return;
    let over = false;
    start().then(
      (l) => {
        if (over) return;
        setOpened(l);
        setSaid(news);
      },
      () => {
        link = null;
        if (!over) setFailed(true);
      },
    );
    return () => {
      over = true;
    };
  }, []);
  const state = useSyncExternalStore(opened?.subscribe ?? (() => () => {}), opened?.getState ?? (() => NONE));
  return {
    link: opened,
    failed,
    state,
    news: said,
    settle: async (move) => {
      news = null;
      setSaid(null);
      if (move && opened && said?.kind === 'another-room') setSaid(await take(opened, said.copy, true));
    },
    join: async (code, onNumber, signal) => {
      try {
        const { askToJoin, deviceName, JoinError } = await import('@qbsheet/link-client');
        const mine = await start();
        try {
          let device: string | undefined;
          const who: Parameters<typeof askToJoin>[1]['who'] = (found) => {
            const me = mine.who(found);
            device = me.device;
            return me;
          };
          const found = await askToJoin(code, { name: deviceName(), onNumber, who, signal });
          remember(true);
          await mine.join(found, device);
          setOpened(mine);
          setFailed(false);
          return null;
        } catch (e) {
          return e instanceof JoinError ? e.why : 'version';
        }
      } catch {
        // Part of the page could not be loaded.
        return 'offline';
      }
    },
    leave: async () => {
      came = false;
      remember(false);
      await opened?.leave();
    },
  };
}
