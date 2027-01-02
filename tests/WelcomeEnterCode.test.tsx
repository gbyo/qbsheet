/**
 * @vitest-environment jsdom
 */

/** A device that cannot scan is offered the code box where the scan button was, and told why. */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createElement } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { cameraBlockedReason, noCameraReason } from '../src/app/useNoScanReason';
import RoomStatus from '../src/director-link/RoomStatus';
import type { Room } from '../src/director-link/useRoomLink';
import { openApp } from './appHarness';

function device(kinds: MediaDeviceKind[], permission: PermissionState = 'prompt') {
  const getUserMedia = vi.fn();
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia, enumerateDevices: async () => kinds.map((kind) => ({ kind })) },
  });
  Object.defineProperty(navigator, 'permissions', {
    configurable: true,
    value: {
      query: async () => ({ state: permission, addEventListener() {}, removeEventListener() {} }),
    },
  });
  return getUserMedia;
}

function joinSection() {
  return within(screen.getByRole('heading', { name: 'Join your tournament' }).closest('li') as HTMLElement);
}

beforeEach(() => window.history.replaceState(null, '', '/scoresheet/'));
afterEach(() => {
  Reflect.deleteProperty(navigator, 'mediaDevices');
  Reflect.deleteProperty(navigator, 'permissions');
});

describe('joining on a device that cannot scan', () => {
  test.each([
    ['has no camera', ['audioinput'] as MediaDeviceKind[], 'prompt' as const, noCameraReason],
    ['has the camera blocked', ['videoinput'] as MediaDeviceKind[], 'denied' as const, cameraBlockedReason],
  ])('says Enter code and why when it %s', async (_, kinds, permission, reason) => {
    const getUserMedia = device(kinds, permission);
    await openApp();

    const section = joinSection();
    expect(await section.findByRole('button', { name: 'Enter code' })).toBeEnabled();
    expect(section.queryByRole('button', { name: 'Scan code' })).toBeNull();
    expect(section.queryByRole('button', { name: /^No camera\?/ })).toBeNull();
    expect(section.getByRole('tooltip')).toHaveTextContent(reason);
    expect(getUserMedia).not.toHaveBeenCalled();
  });

  test('keeps Scan code on a device with a camera', async () => {
    device(['videoinput']);
    await openApp();

    const section = joinSection();
    expect(section.getByRole('button', { name: 'Scan code' })).toBeEnabled();
    expect(section.queryByRole('tooltip')).toBeNull();
  });
});

test('a room that has to be joined again also asks for the code', async () => {
  device([]);
  const onScan = vi.fn();
  const onTypeCode = vi.fn();
  const room = {
    state: { status: 'refused', room: {}, durable: true, version: null, unsent: 0, acts: 0 },
  } as unknown as Room;
  render(createElement(RoomStatus, { room, onScan, onTypeCode }));

  fireEvent.click(await screen.findByRole('button', { name: 'Enter code' }));
  expect(onTypeCode).toHaveBeenCalledOnce();
  expect(onScan).not.toHaveBeenCalled();
  expect(screen.getByRole('status')).toHaveTextContent('Enter your room’s code again.');
});
