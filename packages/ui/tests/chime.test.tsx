import { renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useChime } from '../src/chime';

const vibrate = vi.fn();
Object.defineProperty(navigator, 'vibrate', { value: vibrate, configurable: true });
afterEach(() => vibrate.mockClear());

it('sounds for a new call, and not for what was there already', () => {
  const { rerender } = renderHook(({ calls, on }) => useChime(calls, on), {
    initialProps: { calls: null as string[] | null, on: true },
  });
  rerender({ calls: ['1 5'], on: true });
  expect(vibrate).not.toHaveBeenCalled();
  rerender({ calls: ['1 5', '2 6'], on: true });
  expect(vibrate).toHaveBeenCalledTimes(1);
  // The same calls again, and one that is over.
  rerender({ calls: ['1 5', '2 6'], on: true });
  rerender({ calls: ['2 6'], on: true });
  expect(vibrate).toHaveBeenCalledTimes(1);
});

it('is silent when it is off, and does not catch up when it is turned on', () => {
  const { rerender } = renderHook(({ calls, on }) => useChime(calls, on), {
    initialProps: { calls: [] as string[], on: false },
  });
  rerender({ calls: ['1 5'], on: false });
  rerender({ calls: ['1 5'], on: true });
  expect(vibrate).not.toHaveBeenCalled();
});
