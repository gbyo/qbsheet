import { afterEach, expect, it, vi } from 'vitest';
import { claimGame, type IChannelLike } from '../src/persistence/TabClaim';

afterEach(() => vi.unstubAllGlobals());

/** Tabs without the browser's own locks talk over one of these. */
function tabs() {
  const all = new Set<(event: MessageEvent) => void>();
  return (): IChannelLike => {
    let mine: ((event: MessageEvent) => void) | null = null;
    return {
      postMessage: (data) => [...all].filter((f) => f !== mine).forEach((f) => f({ data } as MessageEvent)),
      close: () => undefined,
      addEventListener: (_, f) => all.add((mine = f)),
      removeEventListener: (_, f) => all.delete(f),
    };
  };
}

it.each([
  ['a', 'b'],
  ['b', 'a'],
])('lets the scorekeeper take a game from the other tab (%s, then %s)', async (first, second) => {
  vi.stubGlobal('navigator', {});
  const open = tabs();
  const one = await claimGame('g', first, open(), 1);
  expect(one.held).toBe(true);
  expect((await claimGame('g', second, open(), 1)).held).toBe(false);
  const two = await claimGame('g', second, open(), 1, true);
  expect(two.held).toBe(true);
  expect(one.lost.aborted).toBe(true);
  expect(two.lost.aborted).toBe(false);
  two.release();
});
