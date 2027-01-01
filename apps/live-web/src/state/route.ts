/**
 * What is open besides the five sections: a game, a team, or the view for a projector or a TV.
 *
 * It is kept after the `#` of the address, which leaves the link that opened the tournament alone. That way the
 * phone's own Back works, and a game can be opened in a new tab or sent to somebody.
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

export type Route = { game: string } | { team: string } | 'board' | 'tv' | null;

export const gameLink = (id: string) => `#game/${encodeURIComponent(id)}`;
export const teamLink = (id: string) => `#team/${encodeURIComponent(id)}`;
export const boardLink = '#board';
/** The same view with nothing to press, for a TV that nobody is standing at. Director hands this link out too. */
const tvLink = '#tv';

export function readRoute(hash: string): Route {
  if (hash === boardLink) return 'board';
  if (hash === tvLink) return 'tv';
  const [, kind, id] = /^#(game|team)\/(.+)$/.exec(hash) ?? [];
  if (!id) return null;
  try {
    return kind === 'game' ? { game: decodeURIComponent(id) } : { team: decodeURIComponent(id) };
  } catch {
    return null;
  }
}

export function useRoute(): { route: Route; back: () => void; leave: () => void } {
  const [hash, setHash] = useState(() => window.location.hash);
  /** The addresses that Back would go through, with the current one last. */
  const trail = useRef([hash]);
  /** How far down each was scrolled. */
  const places = useRef(new Map<string, number>());
  const goingBack = useRef(false);

  const go = useCallback((next: string) => {
    const now = trail.current.at(-1) ?? '';
    if (next === now) return;
    places.current.set(now, document.documentElement.scrollTop);
    goingBack.current = trail.current.at(-2) === next;
    if (goingBack.current) trail.current.pop();
    else trail.current.push(next);
    setHash(next);
  }, []);

  useEffect(() => {
    // The browser would put the page back where it was before the right screen is there.
    window.history.scrollRestoration = 'manual';
    const onChange = () => go(window.location.hash);
    window.addEventListener('hashchange', onChange);
    window.addEventListener('popstate', onChange);
    return () => {
      window.removeEventListener('hashchange', onChange);
      window.removeEventListener('popstate', onChange);
    };
  }, [go]);

  useLayoutEffect(() => {
    document.documentElement.scrollTop = goingBack.current ? (places.current.get(hash) ?? 0) : 0;
  }, [hash]);

  const leave = useCallback(() => {
    if (!window.location.hash) return;
    window.history.pushState(null, '', window.location.pathname + window.location.search);
    go('');
  }, [go]);

  const back = useCallback(() => {
    // Somebody who was sent a link to a game has nothing here to go back to.
    if (trail.current.length > 1) window.history.back();
    else leave();
  }, [leave]);

  return { route: readRoute(hash), back, leave };
}
