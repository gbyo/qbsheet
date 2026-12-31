// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { LiveView } from '@qbsheet/hub-types';
import { Answers } from '../apps/director-v2/src/Answers';
import { Finished } from '../apps/director-v2/src/run/Finished';
import { Messages } from '../apps/director-v2/src/run/Messages';

// As built for a phone that directs.
vi.mock('../apps/director-v2/src/away', async (load) => ({ ...(await load<object>()), AWAY: true }));
afterEach(cleanup);

const live = { status: 'on', over: false, notes: [{ at: 1, text: 'Lunch' }] } as unknown as LiveView;

it('a phone is not offered what only the laptop can do with QBSheet Live', () => {
  // One at a time, because an open sheet hides the rest of the screen.
  const day = render(
    <Answers>
      <Finished live={live} onStandings={() => {}} />
    </Answers>,
  );
  expect(screen.getByRole('button', { name: 'See final standings' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Finalize results' })).toBeNull();
  day.unmount();
  render(
    <Answers>
      <Messages rooms={[]} live={live} messages={[]} onClose={() => {}} />
    </Answers>,
  );
  expect(screen.queryByRole('option', { name: 'Everyone on QBSheet Live' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Take back' })).toBeNull();
});
