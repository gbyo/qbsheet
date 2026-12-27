/** The screens somebody meets when something is in the way each offer a way past it. */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import DuplicateTabNotice from '../src/app/DuplicateTabNotice';
import SlowStart from '../src/app/SlowStart';
import type { IStoredGameRecord } from '../src/game/GameStore';
import { validPackage } from './packages';

afterEach(() => vi.useRealTimers());

const record = {
  id: 'g',
  package: validPackage(),
  setup: { left: { name: 'A', players: [] }, right: { name: 'B', players: [] } },
  events: [],
} as unknown as IStoredGameRecord;

describe('a game open in another tab', () => {
  it('can be scored here, or left', () => {
    const onTakeOver = vi.fn();
    const onHome = vi.fn();
    render(<DuplicateTabNotice record={record} onTakeOver={onTakeOver} onHome={onHome} />);
    fireEvent.click(screen.getByRole('button', { name: 'Score here instead' }));
    fireEvent.click(screen.getByRole('button', { name: 'Go back' }));
    expect(onTakeOver).toHaveBeenCalledOnce();
    expect(onHome).toHaveBeenCalledOnce();
  });
});

describe('opening', () => {
  it('waits quietly, then offers a way out', () => {
    vi.useFakeTimers();
    render(<SlowStart failed={false} />);
    expect(screen.queryByRole('button')).toBeNull();
    act(() => void vi.advanceTimersByTime(8000));
    expect(screen.getByText(/longer than it should/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reload' })).toBeEnabled();
    expect(screen.getByRole('link', { name: 'Get my games off this device' })).toHaveAttribute('href');
  });
  it('says at once when it failed', () => {
    render(<SlowStart failed />);
    expect(screen.getByText(/did not open/)).toBeInTheDocument();
  });
});
