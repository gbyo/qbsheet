/** Scorer says when the internet mailbox is down, and stays quiet about it otherwise. */
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import MailboxWarning from '../src/director-link/MailboxWarning';

const ask = vi.fn<typeof fetch>();
const online = vi.spyOn(navigator, 'onLine', 'get');
beforeEach(() => {
  online.mockReturnValue(true);
  vi.stubGlobal('fetch', ask);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  ask.mockReset();
});

it('warns with a link to the status page, until the mailbox is back', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  ask.mockRejectedValue(new TypeError('Failed to fetch'));
  render(<MailboxWarning />);
  expect((await screen.findByRole('alert')).textContent).toContain('cannot reach the QBSheet mailbox');
  expect(screen.getByRole('link').getAttribute('href')).toBe('https://status.qbsheet.com/');
  expect(ask.mock.calls[0][0]).toBe('https://mailbox.qbsheet.com/');
  ask.mockResolvedValue(new Response('QBSheet mailbox\n'));
  await act(() => vi.advanceTimersByTimeAsync(30_000));
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
});

it('counts an error page as down', async () => {
  ask.mockResolvedValue(new Response('', { status: 503 }));
  render(<MailboxWarning />);
  expect(await screen.findByRole('alert')).toBeTruthy();
});

it('says nothing without a network, or when the mailbox answers', async () => {
  online.mockReturnValue(false);
  const { unmount } = render(<MailboxWarning />);
  await new Promise((ok) => setTimeout(ok, 50));
  expect(ask).not.toHaveBeenCalled();
  expect(screen.queryByRole('alert')).toBeNull();
  unmount();
  online.mockReturnValue(true);
  ask.mockResolvedValue(new Response('QBSheet mailbox\n'));
  render(<MailboxWarning />);
  await waitFor(() => expect(ask).toHaveBeenCalled());
  expect(screen.queryByRole('alert')).toBeNull();
});

it('drops the warning when the network goes, and asks again when it is back', async () => {
  ask.mockRejectedValue(new TypeError('Failed to fetch'));
  render(<MailboxWarning />);
  await screen.findByRole('alert');
  online.mockReturnValue(false);
  act(() => void window.dispatchEvent(new Event('offline')));
  expect(screen.queryByRole('alert')).toBeNull();
  const asked = ask.mock.calls.length;
  online.mockReturnValue(true);
  act(() => void window.dispatchEvent(new Event('online')));
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(ask.mock.calls.length).toBe(asked + 1);
});
