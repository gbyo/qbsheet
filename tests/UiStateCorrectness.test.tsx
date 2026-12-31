import { fireEvent, render, screen } from '@testing-library/react';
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
    ...overrides,
  };
}

describe('recent games download feedback', () => {
  test('a failed QBJ download shows inline feedback and recovers quietly on success', () => {
    const onDownload = vi.fn(() => false);
    render(<RecentGames records={[gameRecord()]} onDownload={onDownload} />);

    fireEvent.click(screen.getByRole('button', { name: 'Download game file' }));
    expect(screen.getByRole('alert')).toHaveTextContent('That game file could not be made.');

    onDownload.mockReturnValue(true);
    fireEvent.click(screen.getByRole('button', { name: 'Download game file' }));
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
