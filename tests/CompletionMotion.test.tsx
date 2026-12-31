/**
 * @vitest-environment jsdom
 */

/**
 * How a result *changing* reads, as opposed to what it says.
 *
 * The delivery status is a polite live region, so a result that lands announces itself without taking
 * focus off whatever the scorekeeper was reaching for.
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import CompletionScreen from '../src/app/CompletionScreen';
import { IStoredGameRecord } from '../src/game/GameStore';
import { validPackage } from './packages';

function record(overrides: Partial<IStoredGameRecord> = {}): IStoredGameRecord {
  return {
    version: 1,
    id: 'motion-result',
    identity: 'motion-result',
    attempt: 1,
    gameKey: 'motion-session',
    package: validPackage(),
    setup: { left: { name: 'A', players: [] }, right: { name: 'B', players: [] } },
    events: [],
    connected: false,
    createdAt: '2026-08-12T12:00:00.000Z',
    updatedAt: '2026-08-12T12:30:00.000Z',
    completedAt: '2026-08-12T12:30:00.000Z',
    finalQbj: { tossups_read: 20 },
    finalScore: { left: 120, right: 90 },
    serverDelivery: 'sent',
    ...overrides,
  };
}

function screenFor(candidate: IStoredGameRecord) {
  return (
    <CompletionScreen record={candidate} onUpdate={vi.fn()} onBackToScorekeeper={vi.fn()} onHome={vi.fn()} />
  );
}

afterEach(cleanup);

describe('a delivery that changes under the scorekeeper', () => {
  test('the status is one polite live region rather than a set of shouting fragments', () => {
    render(screenFor(record({ serverDelivery: 'none' })));

    const status = document.querySelector('.completion-status');
    expect(status).toHaveAttribute('role', 'status');
    // One region, announced once. Nested alerts would announce the same change twice.
    expect(status?.querySelectorAll('[role="alert"]')).toHaveLength(0);
  });

  test('the screen changes in place when the result is delivered, without a reload or a new screen', () => {
    const view = render(screenFor(record({ serverDelivery: 'none' })));

    expect(screen.getByText('Result needs to be handed over')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Done' })).toBeNull();

    view.rerender(screenFor(record()));

    expect(screen.getByText(/Result sent/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Done' })).toBeEnabled();
    expect(document.querySelectorAll('.shell-button.is-primary')).toHaveLength(1);
  });
});
