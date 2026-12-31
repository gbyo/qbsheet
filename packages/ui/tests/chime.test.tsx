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

/** Enough of Web Audio to count the tones that are started. */
const tone = vi.fn();
class Audio {
  state = 'suspended';
  currentTime = 0;
  destination = {};
  resume() {
    this.state = 'running';
    return Promise.resolve();
  }
  createOscillator() {
    return { frequency: { value: 0 }, connect: <T,>(to: T) => to, start: tone, stop: () => {} };
  }
  createGain() {
    const level = { setValueAtTime: () => {}, exponentialRampToValueAtTime: () => {} };
    return { gain: level, connect: <T,>(to: T) => to };
  }
}

it('plays two tones for a new call once the page has been touched, and none when muted', () => {
  vi.stubGlobal('AudioContext', Audio);
  const { rerender } = renderHook(({ calls, on }) => useChime(calls, on), {
    initialProps: { calls: ['1 5'], on: true },
  });
  document.dispatchEvent(new Event('pointerdown'));
  expect(tone).not.toHaveBeenCalled();
  rerender({ calls: ['1 5', '2 6'], on: true });
  expect(tone).toHaveBeenCalledTimes(2);
  rerender({ calls: ['1 5', '2 6', '3 7'], on: false });
  expect(tone).toHaveBeenCalledTimes(2);
  vi.unstubAllGlobals();
});
