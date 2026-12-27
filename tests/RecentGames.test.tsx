import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, test, vi } from 'vitest';
import RecentGames from '../src/app/RecentGames';
import { manualGameRetentionMs, IStoredGameRecord } from '../src/game/GameStore';
import { IGamePackage } from '../src/game/GamePackage';
import { validPackage } from './packages';

function record(overrides: Partial<IStoredGameRecord> = {}): IStoredGameRecord {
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
    serverDelivery: 'sent',
    ...overrides,
  };
}

function localTime(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

describe('Recent Games operational ledger', () => {
  test('keeps server, QBJ, handoff, and replay attempt facts distinct', () => {
    render(
      <RecentGames
        records={[
          record({
            id: 'match:sm-4471#2',
            attempt: 2,
            serverDeliveryLedger: {
              attemptCount: 2,
              acceptedAt: '2026-08-11T14:42:00.000Z',
              acceptedAsDuplicate: true,
              matchId: 'sm-4471',
              fingerprint: 'opaque-fingerprint',
              outcome: 'accepted',
            },
            qbjDownloadedAt: '2026-08-11T14:43:00.000Z',
            handoffAcknowledgedAt: '2026-08-11T14:44:00.000Z',
          }),
          record({
            id: 'match:sm-4471',
            serverDelivery: 'sent',
            serverDeliveryLedger: undefined,
            qbjDownloadedAt: undefined,
            handoffAcknowledgedAt: undefined,
          }),
        ]}
        onOpen={vi.fn()}
        canRetry={() => false}
      />,
    );

    expect(screen.getAllByText('Details')).toHaveLength(2);
    expect(
      screen.getByText(`Already received · ${localTime('2026-08-11T14:42:00.000Z')}`),
    ).toBeInTheDocument();
    expect(screen.getByText('2 attempts · Match sm-4471')).toBeInTheDocument();
    expect(screen.getByText(`Downloaded · ${localTime('2026-08-11T14:43:00.000Z')}`)).toBeInTheDocument();
    expect(screen.getByText(`Confirmed · ${localTime('2026-08-11T14:44:00.000Z')}`)).toBeInTheDocument();
    expect(screen.getAllByText('Accepted')).toHaveLength(1);
    expect(screen.queryByText('opaque-fingerprint')).toBeNull();
  });

  test('offers an explicit retry only when the private capability says it is useful', async () => {
    const onRetry = vi.fn(async () => undefined);
    render(
      <RecentGames
        records={[
          record({
            serverDelivery: 'pending',
            serverDeliveryLedger: {
              attemptCount: 1,
              lastAttemptedAt: '2026-08-11T14:42:00.000Z',
              retryable: true,
              outcome: 'pending',
            },
          }),
          record({ id: 'match:other', serverDelivery: 'rejected' }),
        ]}
        onOpen={vi.fn()}
        onRetry={onRetry}
        canRetry={(candidate) => candidate.id === 'match:sm-4471'}
      />,
    );

    expect(
      screen.getByText(`Not delivered yet · Last tried ${localTime('2026-08-11T14:42:00.000Z')}`),
    ).toBeInTheDocument();
    const retry = screen.getByRole('button', { name: 'Retry sending result' });
    await act(async () => {
      fireEvent.click(retry);
    });
    await waitFor(() =>
      expect(onRetry).toHaveBeenCalledWith(expect.objectContaining({ id: 'match:sm-4471' })),
    );
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  test('shows a retry failure and leaves the action available', async () => {
    const onRetry = vi.fn(async () => {
      throw new Error('network unavailable');
    });
    render(
      <RecentGames
        records={[record({ serverDelivery: 'pending' })]}
        onRetry={onRetry}
        canRetry={() => true}
      />,
    );

    const retry = screen.getByRole('button', { name: 'Retry sending result' });
    await act(async () => {
      fireEvent.click(retry);
    });

    expect(
      await screen.findByRole('alert', {
        name: '',
      }),
    ).toHaveTextContent('That result could not be retried. Check the connection and try again.');
    expect(retry).toBeEnabled();
  });

  describe('Recent Games retention deadline', () => {
    /** A hand-entered game keeps its local copy for a month, past New Year when completed late. */
    function manualRecord(completedAt: string): IStoredGameRecord {
      const manualPackage = { ...validPackage(), origin: 'manual' } as IGamePackage;
      return record({ package: manualPackage, completedAt });
    }

    function retentionLine(): string {
      return document.querySelector('.recent-when')?.textContent ?? '';
    }

    function localNoon(year: number, monthIndex: number, day: number): string {
      return new Date(year, monthIndex, day, 12).toISOString();
    }

    test('keeps a same-year deadline concise', () => {
      const thisYear = new Date().getFullYear();
      render(<RecentGames records={[manualRecord(localNoon(thisYear, 0, 15))]} onOpen={vi.fn()} />);

      const deadline = new Date(
        new Date(thisYear, 0, 15, 12).getTime() + manualGameRetentionMs,
      ).toLocaleDateString([], { month: 'short', day: 'numeric' });
      expect(retentionLine()).toContain(`Kept on this device until ${deadline}`);
      expect(retentionLine()).not.toMatch(/until \w+ \d{1,2}, \d{4}/);
    });

    test('includes the next year when a December completion keeps into January', () => {
      const thisYear = new Date().getFullYear();
      render(<RecentGames records={[manualRecord(localNoon(thisYear, 11, 28))]} onOpen={vi.fn()} />);

      const deadline = new Date(
        new Date(thisYear, 11, 28, 12).getTime() + manualGameRetentionMs,
      ).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
      expect(deadline).toContain(String(thisYear + 1));
      expect(retentionLine()).toContain(`Kept on this device until ${deadline}`);
    });

    test('keeps an older retained record unambiguous in a later year', () => {
      render(<RecentGames records={[manualRecord(localNoon(2000, 11, 28))]} onOpen={vi.fn()} />);

      const deadline = new Date(
        new Date(2000, 11, 28, 12).getTime() + manualGameRetentionMs,
      ).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
      expect(deadline).toContain('2001');
      expect(retentionLine()).toContain(`Kept on this device until ${deadline}`);
    });

    test('omits the retention line for an invalid completion timestamp', () => {
      render(<RecentGames records={[manualRecord('not-a-date')]} onOpen={vi.fn()} />);

      expect(retentionLine()).not.toContain('Kept on this device');
    });
  });

  test('offers the file again as a quiet named button on every row, without the word again', () => {
    const onDownload = vi.fn(() => true);
    render(
      <RecentGames
        records={[record(), record({ id: 'match:other' })]}
        onDownload={onDownload}
        canRetry={() => false}
      />,
    );

    const downloads = screen.getAllByRole('button', { name: 'Download game file' });
    expect(downloads).toHaveLength(2);
    expect(screen.queryByRole('button', { name: /again/ })).toBeNull();
    expect(downloads[0].className).toBe('recent-download');

    fireEvent.click(downloads[1]);
    expect(onDownload).toHaveBeenCalledTimes(1);
    expect(onDownload).toHaveBeenCalledWith(expect.objectContaining({ id: 'match:other' }));
  });
});

test('a finished game can be opened again, and says when it was changed since', () => {
  const onOpen = vi.fn();
  const changed = record({ unsubmittedChange: true });
  render(<RecentGames records={[changed]} onOpen={onOpen} />);
  expect(screen.getByText('Changed since it was finished')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /^Open / }));
  expect(onOpen).toHaveBeenCalledWith(changed);
});
