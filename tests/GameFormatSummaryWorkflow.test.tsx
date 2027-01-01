import { afterEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import ManualGameSetup from '../src/app/ManualGameSetup';

afterEach(cleanup);

describe('Create Game format summary', () => {
  test('shows rules changed by hand before Start game', () => {
    render(<ManualGameSetup onStart={vi.fn()} onCancel={vi.fn()} />);

    fireEvent.change(screen.getByLabelText('Left team name'), { target: { value: 'Ninety Six' } });
    fireEvent.change(screen.getByLabelText('Right team name'), { target: { value: 'Greenwood' } });
    fireEvent.change(screen.getByLabelText('Ninety Six players'), {
      target: { value: 'Smith, John\nGarcia' },
    });
    fireEvent.change(screen.getByLabelText('Greenwood players'), { target: { value: 'Nguyen' } });

    // A ready-made format is already named in full by the choice above it.
    expect(document.querySelector('.manual-format-summary')).toBeNull();
    fireEvent.change(screen.getByLabelText('Tossups in regulation'), { target: { value: '18' } });
    expect(screen.getByLabelText('How this game is scored')).toHaveDisplayValue('Your own rules');
    const summary = document.querySelector('.manual-format-summary') as HTMLElement;

    expect(within(summary).getByText(/18 tossups/)).toBeInTheDocument();
    expect(within(summary).getByText(/\+10 \/ −5/)).toBeInTheDocument();
    expect(within(summary).getByText(/4 players/)).toBeInTheDocument();
    expect(within(summary).getByText(/30-point bonuses/)).toBeInTheDocument();
    expect(within(summary).getByText(/untimed/)).toBeInTheDocument();
    expect(within(summary).getByText(/no breaks/)).toBeInTheDocument();
  });
});
