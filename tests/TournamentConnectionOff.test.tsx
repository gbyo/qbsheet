/**
 * @vitest-environment jsdom
 */

/** What a released build shows while tournament connection waits for Director V2. */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { screen } from '@testing-library/react';
import { openApp } from './appHarness';
import { takePairingLaunch } from '../src/app/PairingLaunch';
import { parseScannedQbsheetCode, readScannedQbsheetCode } from '../src/app/ScannedQbsheetCode';
import { tournamentConnectionOffMessage } from '../src/app/TournamentConnection';

const pairingUrl =
  'https://qbsheet.com/#qbtcp-pair?v=1&server=http%3A%2F%2F192.168.1.24%3A3000&code=48213906&room=room-204';

beforeEach(() => {
  vi.stubEnv('VITE_TOURNAMENT_CONNECTION', 'off');
  window.history.replaceState(null, '', '/scoresheet/');
});

afterEach(() => {
  vi.unstubAllEnvs();
  takePairingLaunch();
});

describe('with tournament connection off', () => {
  test('the home screen offers direct scoring and no way to connect', async () => {
    await openApp();

    expect(screen.getByRole('heading', { name: 'QBSheet Director V2 is coming soon' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create game' })).toBeEnabled();
    expect(screen.queryByLabelText('Tournament control address')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Connect' })).toBeNull();
  });

  test('a pairing link says so instead of connecting', async () => {
    window.history.replaceState(null, '', `/scoresheet/${new URL(pairingUrl).hash}`);
    await openApp();

    expect(screen.getByText(tournamentConnectionOffMessage)).toBeInTheDocument();
    expect(window.location.hash).toBe('');
  });

  test('a scanned pairing code is refused', () => {
    expect(parseScannedQbsheetCode(pairingUrl).kind).toBe('pairing');
    const onPairing = vi.fn();
    expect(readScannedQbsheetCode(pairingUrl, vi.fn(), onPairing, vi.fn())).toBe(
      tournamentConnectionOffMessage,
    );
    expect(onPairing).not.toHaveBeenCalled();
  });
});
