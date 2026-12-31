import { expect, it, vi } from 'vitest';
import { NotDone, type Directing, type Seen } from '@qbsheet/link-client';
import {
  captureDirectingCode,
  isDirecting,
  rememberDirecting,
  takeCode,
} from '../src/director-link/directing/capture';
import { serve } from '../src/director-link/directing/frame';

function laptop() {
  let tell = () => {};
  const state = { status: 'connected' };
  const it = {
    state,
    drop: () => {
      state.status = 'away';
      tell();
    },
    ask: vi.fn((route: string) =>
      route === '/no'
        ? Promise.reject(new NotDone({ message: 'No.', can_force: true, newer: 4 }))
        : Promise.resolve({ ok: true }),
    ),
    look: vi.fn((_n: number, _what: unknown, show: (s: Seen) => void) => show({ text: '{}', at: 5 })),
    lookAway: vi.fn(),
    getState: () => state,
    subscribe: (f: () => void) => {
      tell = f;
      return () => {
        tell = () => {};
      };
    },
  };
  return it;
}

it('passes requests to the laptop, and answers and views back', async () => {
  const { port1, port2 } = new MessageChannel();
  const fake = laptop();
  const onLeave = vi.fn();
  const heard: unknown[] = [];
  port2.onmessage = (e) => heard.push(e.data);
  const stop = serve(port1, fake as unknown as Directing, onLeave);
  port2.postMessage({ t: 'ask', n: 1, route: '/commands', body: { a: 1 } });
  port2.postMessage({ t: 'ask', n: 2, route: '/no' });
  port2.postMessage({ t: 'look', n: 0, what: { screen: 'run' } });
  await vi.waitFor(() => expect(heard).toHaveLength(4));
  expect(heard).toContainEqual({ t: 'there', there: true });
  expect(heard).toContainEqual({ t: 'answer', n: 1, ok: true, body: { ok: true } });
  expect(heard).toContainEqual({
    t: 'answer',
    n: 2,
    ok: false,
    body: { message: 'No.', can_force: true, newer: 4 },
  });
  expect(heard).toContainEqual({ t: 'shown', n: 0, text: '{}', at: 5 });
  expect(fake.ask).toHaveBeenCalledWith('/commands', { a: 1 });

  fake.drop();
  await vi.waitFor(() => expect(heard).toContainEqual({ t: 'there', there: false }));
  port2.postMessage({ t: 'leave' });
  await vi.waitFor(() => expect(onLeave).toHaveBeenCalled());
  stop();
  expect(fake.lookAway).toHaveBeenCalledWith(0);
  port2.close();
});

it('takes the code out of the address and remembers this device', () => {
  localStorage.clear();
  expect(isDirecting()).toBe(false);
  history.replaceState(null, '', '/#d=abc_-9');
  captureDirectingCode();
  expect(location.hash).toBe('');
  expect(isDirecting()).toBe(true);
  expect(takeCode()).toBe('abc_-9');
  expect(isDirecting()).toBe(false);
  rememberDirecting(true);
  expect(isDirecting()).toBe(true);
  rememberDirecting(false);
});
