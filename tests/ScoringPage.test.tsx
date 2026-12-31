/**
 * What the Scorer page must say, and the words it must never use.
 *
 * This is the page most likely to name a ruling, because an example of a two-key sequence is what a reader
 * wants. `KeyboardScoring` takes every action from the tournament's own format, so the second key means
 * whatever that format says. Naming one would be wrong for a reader whose tournament does not have it.
 */
import { render, screen, within } from '@testing-library/react';
import { describe, expect, test } from 'vitest';
import Scoring from '../src/about/Scoring';

/** An element's words with the JSX line breaks taken out. See `TournamentsPage.test.tsx`. */
function words(element: Element | null): string {
  return (element?.textContent ?? '').replace(/\s+/g, ' ');
}

describe('the Scorer page', () => {
  test('says what Scorer is and what it does', () => {
    const { container } = render(<Scoring />);

    expect(screen.getByRole('heading', { level: 1, name: 'Keep score in a browser' })).toBeInTheDocument();
    const hero = words(container.querySelector('.about-hero'));
    expect(hero).toContain('adds up the score, keeps player stats and saves every question on the device');
  });

  test('gives the sequence for a question as three steps', () => {
    const { container } = render(<Scoring />);

    for (const name of ['Record the answer', 'Resolve the tossup', 'Score the bonus']) {
      expect(screen.getByRole('heading', { level: 3, name })).toBeInTheDocument();
    }
    const stages = words(container.querySelector('.about-stages'));
    // A format may have no bonuses, so the step is conditional.
    expect(stages).toContain('If the format uses bonuses');
    expect(stages).toContain('The choices come from the tournament’s scoring rules');
  });

  test('says how a room joins a tournament and gets help', () => {
    const { container } = render(<Scoring />);

    const room = words(container.querySelector('.about-room'));
    expect(room).toContain('scan the room’s desk card or type its code at qbsheet.com/join');
    expect(room).toContain('Get the director');
    expect(screen.getByRole('link', { name: 'QBSheet Director' })).toHaveAttribute('href', '../director/');
  });

  test('covers corrections and recovery', () => {
    const { container } = render(<Scoring />);

    const bands = container.querySelectorAll('.about-band');
    expect(bands).toHaveLength(1);
    const said = words(bands[0] ?? null);
    expect(said).toContain('The score updates, and the change is recorded');
    expect(said).toContain('Each question is saved on the device as it is scored');
    // When substitutions are allowed belongs to the tournament, never to Scorer.
    expect(said).toContain('The tournament sets when they are allowed');
  });

  test('covers every way to start, and finishing without a connection', () => {
    const { container } = render(<Scoring />);

    const start = container.querySelector('.about-start') as HTMLElement;
    for (const term of ['Create a game', 'Open a file', 'Practice', 'Finish']) {
      expect(within(start).getByText(term, { selector: 'dt' })).toBeInTheDocument();
    }
    expect(words(start)).toContain('send the result as a file, copy it, or show it as a code');
    expect(words(start)).toContain('The game stays on the device');
  });

  test('covers the keyboard without naming a single ruling', () => {
    const { container } = render(<Scoring />);

    const keyboard = container.querySelector('.about-keyboard') as HTMLElement;
    for (const term of ['Seats', 'Results', 'No answer', 'Undo and redo']) {
      expect(within(keyboard).getByText(term, { selector: 'dt' })).toBeInTheDocument();
    }
    expect(words(keyboard)).toContain('Which keys work depends on the tournament’s scoring rules');
  });

  test('links out from two directories deep', () => {
    const { container } = render(<Scoring />);

    for (const link of screen.getAllByRole('link', { name: 'Open Scorer' })) {
      expect(link).toHaveAttribute('href', '../../');
    }
    // The wordmark returns to this site's front page, which is the product page one level up,
    // not the scorer two levels up. "Open Scorer" is the way into the application.
    expect(container.querySelector('.about-brand')).toHaveAttribute('href', '../');
    for (const link of screen.getAllByRole('link', { name: 'About' })) {
      expect(link).toHaveAttribute('href', '../');
    }

    const footer = container.querySelector('.about-footer nav');
    const self = within(footer as HTMLElement).getByRole('link', { name: 'Scorer' });
    expect(self).toHaveAttribute('href', './');
    expect(self).toHaveAttribute('aria-current', 'page');
  });

  test('assumes no quiz bowl format', () => {
    const { container } = render(<Scoring />);
    const said = words(container).toLowerCase();

    // The page most likely to break this rule, and the reason the rule is worth a test here. See the
    // note at the top of this file.
    for (const assumption of [
      'naqt',
      'acf',
      'power',
      'neg',
      'bounce',
      'four players a side',
      'between tossups',
    ]) {
      expect(said).not.toContain(assumption);
    }
  });
});
