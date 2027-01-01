/** Typing a room's code: what is asked for, what the director has to see, and why it might not work. */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import JoinRoom from '../src/director-link/JoinRoom';
import { captureJoinPage, wantsToType, type NoWay, type Room } from '../src/director-link/useRoomLink';

function show(join: Room['join']) {
  const props = { room: { join } as Room, onJoined: vi.fn(), onCancel: vi.fn() };
  const view = render(<JoinRoom {...props} />);
  const type = (code: string) => {
    fireEvent.change(screen.getByLabelText('Code'), { target: { value: code } });
    fireEvent.click(screen.getByRole('button', { name: 'Join' }));
  };
  return { ...props, ...view, type };
}

describe('joining by typing a code', () => {
  it('shows the number until the director answers, then opens the room', async () => {
    let answer: (why: NoWay | null) => void = () => {};
    const join = vi.fn<Room['join']>((_, onNumber) => {
      onNumber('482 913');
      return new Promise((ok) => (answer = ok));
    });
    const { type, onJoined } = show(join);
    expect(screen.getByRole('button', { name: 'Join' })).toBeDisabled();
    type('k7m4px');
    expect(join.mock.calls[0][0]).toEqual({ name: '', code: 'K7M4PX' });
    expect(await screen.findByText('482 913')).toBeInTheDocument();
    expect(onJoined).not.toHaveBeenCalled();
    answer(null);
    await waitFor(() => expect(onJoined).toHaveBeenCalled());
  });
  it.each<[NoWay, RegExp]>([
    ['code', /No tournament has that code/],
    ['away', /not connected to the internet right now/],
    ['busy', /already asking/],
    ['many', /Wait a minute/],
    ['declined', /did not let this device in/],
    ['late', /did not answer/],
    ['version', /different versions/],
    ['offline', /cannot reach the internet/],
    ['page', /Open qbsheet.com\/join/],
  ])('says what to do when it does not work: %s', async (why, words) => {
    const { type, onJoined } = show(async (_, onNumber) => {
      onNumber('482 913');
      return why;
    });
    type('K7M4PX');
    expect(await screen.findByRole('alert')).toHaveTextContent(words);
    expect(screen.getByLabelText('Code')).toHaveValue('K7M4PX');
    expect(onJoined).not.toHaveBeenCalled();
  });
  it('asks with only a name, and keeps the name for next time', async () => {
    const join = vi.fn<Room['join']>(async () => 'none');
    const { unmount } = show(join);
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: ' Jordan Hill ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Join' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/found on this network/);
    expect(join.mock.calls[0][0]).toEqual({ name: 'Jordan Hill', code: '' });
    unmount();
    show(join);
    expect(screen.getByLabelText('Your name')).toHaveValue('Jordan Hill');
    localStorage.clear();
  });
  it('stops asking when cancelled or closed', async () => {
    const signals: AbortSignal[] = [];
    const { type, unmount, onCancel } = show((_, onNumber, signal) => {
      signals.push(signal);
      onNumber('482 913');
      return new Promise(() => {});
    });
    type('K7M4PX');
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    expect(signals[0].aborted).toBe(true);
    fireEvent.click(await screen.findByRole('button', { name: 'Join' }));
    unmount();
    expect(signals[1].aborted).toBe(true);
    expect(onCancel).not.toHaveBeenCalled();
  });
  it('opens from the page at /join, and leaves nothing in the address', () => {
    expect(wantsToType()).toBe(false);
    window.history.replaceState(null, '', '/#join');
    captureJoinPage();
    expect([wantsToType(), window.location.hash]).toEqual([true, '']);
  });
});
