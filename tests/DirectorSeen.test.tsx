import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { seen, useView } from '../apps/director-v2/src/hub';

class Socket {
  static all: Socket[] = [];
  static OPEN = 1;
  readyState = 0;
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  constructor() {
    Socket.all.push(this);
  }
  send() {}
  close() {}
  gets(seq: number) {
    act(() => this.onmessage?.({ data: JSON.stringify({ seq, view: {} }) }));
  }
}

afterEach(() => vi.unstubAllGlobals());

/** Director refuses a command from an old screen, so a screen must never claim more than all of it shows. */
test('a view that has fallen behind holds back what the screen has seen', () => {
  vi.stubGlobal('WebSocket', Socket);
  const header = renderHook(() => useView('run'));
  const rooms = renderHook(() => useView('rooms'));
  Socket.all[0].gets(4);
  Socket.all[1].gets(4);
  Socket.all[0].gets(7);
  expect(seen()).toBe(4);
  Socket.all[1].gets(7);
  expect(seen()).toBe(7);
  Socket.all[0].gets(9);
  rooms.unmount();
  expect(seen()).toBe(9);
  header.unmount();
});
