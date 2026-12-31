/** Stats, when one division is further along than another. */
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { DivisionReport, RunView } from '@qbsheet/hub-types';
import { Stats } from '../apps/director-v2/src/reports/Stats';

const state = vi.hoisted(() => ({ all: [] as unknown[] }));
vi.mock('../apps/director-v2/src/hub', async (load) => ({
  ...(await load<object>()),
  useView: () => ({ view: state.all }),
}));
vi.mock('../apps/director-v2/src/reports/pages', () => ({
  PAGES: [
    {
      id: 'standings',
      title: 'Standings',
      has: (view: { teams: unknown[] }) => view.teams.length > 0,
      Page: () => <p>The standings</p>,
    },
  ],
}));

it('can still leave a division that has no schedule yet', () => {
  const report = (id: number, name: string, teams: string[]) => ({
    division: { id, name },
    view: { name, teams, sections: [], games: [], details: { date: '', place: '', question_set: '' } },
  });
  state.all = [report(1, 'Varsity', []), report(2, 'JV', ['A'])] as unknown as DivisionReport[];
  render(<Stats day={{ day: [] } as unknown as RunView} />);
  expect(screen.getByText(/appear once there is a schedule/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'JV' }));
  expect(screen.getAllByText('The standings').length).toBeGreaterThan(0);
});
