import { useEffect, useRef } from 'react';

/** Keeps the current item of a strip that scrolls sideways in view, without moving the page. */
export function useInSight<T extends HTMLElement>(current: unknown) {
  const strip = useRef<T>(null);
  useEffect(() => {
    const box = strip.current;
    const item = box?.querySelector('[aria-current]');
    if (!box || !item) return;
    const [a, b] = [box.getBoundingClientRect(), item.getBoundingClientRect()];
    if (b.left < a.left || b.right > a.right) box.scrollLeft += b.left - a.left - (a.width - b.width) / 2;
  }, [current]);
  return strip;
}
