import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, test, vi } from 'vitest';
import RecentGames from '../src/app/RecentGames';
import { IStoredGameRecord } from '../src/game/GameStore';
import { validPackage } from './packages';

function gameRecord(overrides: Partial<IStoredGameRecord> = {}): IStoredGameRecord {
  return {
    version: 1,
    id: 'match:sm-4471',
    identity: 'match:sm-4471',
    attempt: 1,
    gameKey: 'sess-1',
    package: validPackage(),
    setup: { left: { name: 'A', players: [] }, right: { name: 'B', players: [] } },
    events: [],
    connected: true,
    createdAt: '2026-08-11T14:00:00.000Z',
    updatedAt: '2026-08-11T15:00:00.000Z',
    completedAt: '2026-08-11T14:00:00.000Z',
    finalQbj: { tossups_read: 20 },
    finalScore: { left: 100, right: 90 },
    serverDelivery: 'pending',
    serverDeliveryLedger: {
      attemptCount: 1,
      lastAttemptedAt: '2026-08-11T14:42:00.000Z',
      retryable: true,
      outcome: 'pending',
    },
    ...overrides,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('recent games retry concurrency', () => {
  test('overlapping retries resolve out of order without cross-clearing busy state', async () => {
    const first = deferred<void>();
    const second = deferred<void>();
    const onRetry = vi
      .fn()
      .mockImplementationOnce(() => first.promise)
      .mockImplementationOnce(() => second.promise);
    render(
      <RecentGames
        records={[gameRecord(), gameRecord({ id: 'match:other' })]}
        onRetry={onRetry}
        canRetry={() => true}
      />,
    );
    const retries = screen.getAllByRole('button', { name: 'Retry sending result' });
    expect(retries).toHaveLength(2);

    await act(async () => {
      fireEvent.click(retries[0]);
      fireEvent.click(retries[1]);
    });
    expect(screen.getAllByRole('button', { name: 'Trying…' })).toHaveLength(2);

    await act(async () => {
      first.resolve();
      await first.promise;
    });
    // The first completion must not re-enable the still-running second retry.
    expect(screen.getAllByRole('button', { name: 'Trying…' })).toHaveLength(1);

    await act(async () => {
      second.resolve();
      await second.promise;
    });
    await waitFor(() =>
      expect(screen.getAllByRole('button', { name: 'Retry sending result' })).toHaveLength(2),
    );
  });

  test('a failed QBJ download shows inline feedback and recovers quietly on success', () => {
    const onDownload = vi.fn(() => false);
    render(<RecentGames records={[gameRecord()]} onDownload={onDownload} canRetry={() => false} />);

    fireEvent.click(screen.getByRole('button', { name: 'Download game file' }));
    expect(screen.getByRole('alert')).toHaveTextContent('That game file could not be made.');

    onDownload.mockReturnValue(true);
    fireEvent.click(screen.getByRole('button', { name: 'Download game file' }));
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
