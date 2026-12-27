/** The one connection to Director this page holds. Loaded only on devices that have joined a room. */
import { useEffect, useState, useSyncExternalStore } from 'react';
import type { LinkState, RoomLink } from '@qbsheet/link-client';

const FLAG = 'qbsheet-director-room';
const NONE: LinkState = { status: 'none', room: null, unsent: 0, durable: true };

let card: string | null = null;
let link: Promise<RoomLink> | null = null;

/**
 * Take a room card out of the address before anything else runs, so it is not logged or left on screen.
 * Returns true when there was one.
 */
export function captureRoomCard(target: Window = window): boolean {
  const found = /^#j=([\w-]+)$/.exec(target.location.hash);
  if (!found) return false;
  card = found[1];
  target.history.replaceState(target.history.state, '', target.location.pathname + target.location.search);
  return true;
}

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
export const hasRoom = () => card !== null || remembered();

function start(): Promise<RoomLink> {
  link ??= import('@qbsheet/link-client').then(async ({ RoomLink, readCard }) => {
    const opened = await RoomLink.start();
    const scanned = card && readCard(card);
    card = null;
    if (scanned) {
      remember(true);
      await opened.join(scanned);
    }
    return opened;
  });
  return link;
}

export interface Room {
  link: RoomLink | null;
  /** The room could not even be opened, for example because the page only half loaded. */
  failed: boolean;
  state: LinkState;
  leave: () => Promise<void>;
}

export function useRoomLink(): Room {
  const [opened, setOpened] = useState<RoomLink | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!hasRoom()) return;
    let over = false;
    start().then(
      (l) => !over && setOpened(l),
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
    leave: async () => {
      remember(false);
      await opened?.leave();
    },
  };
}
