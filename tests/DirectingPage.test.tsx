import { act, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { DirectingState } from '@qbsheet/link-client';

const fake = vi.hoisted(() => ({
  state: { status: 'connecting', tournament: null, pages: null } as DirectingState,
  tell: new Set<() => void>(),
}));
vi.mock('@qbsheet/link-client', async (original) => ({
  ...(await original<object>()),
  Directing: {
    start: () =>
      Promise.resolve({
        getState: () => fake.state,
        subscribe: (f: () => void) => {
          fake.tell.add(f);
          return () => fake.tell.delete(f);
        },
        ask: vi.fn(),
        look: vi.fn(),
        lookAway: vi.fn(),
        leave: () => Promise.resolve(),
      }),
  },
}));
import DirectingPage from '../src/director-link/directing/DirectingPage';

const become = (next: Partial<DirectingState>) =>
  act(async () => {
    fake.state = { ...fake.state, ...next };
    fake.tell.forEach((f) => f());
  });
beforeEach(() => {
  fake.state = { status: 'connecting', tournament: null, pages: null };
});

it('says what is happening until the laptop’s pages are here, and then shows only those', async () => {
  render(<DirectingPage />);
  await screen.findByText('Connecting to the laptop…');
  await become({ status: 'away', tournament: 'Winter Classic' });
  screen.getByRole('heading', { name: 'Winter Classic' });
  screen.getByText(/The laptop cannot be reached/);
  await become({ status: 'connected', pages: { name: 'p1', script: '', style: '' } });
  const frame = screen.getByTitle('Winter Classic');
  // It must never share a site with the games that are saved in this browser.
  expect(frame.getAttribute('sandbox')).toBe('allow-scripts allow-forms');
  // The last screen stays while the laptop is away.
  await become({ status: 'away' });
  expect(screen.getByTitle('Winter Classic')).toBe(frame);
  await become({ status: 'refused', tournament: null, pages: null });
  screen.getByRole('heading', { name: 'This device cannot direct' });
  expect(document.querySelector('iframe')).toBeNull();
});
