/**
 * What the Scorer page must say, and what it must never promise.
 *
 * `KeyboardScoring` takes every action from the tournament's own format, so the second key means whatever that
 * format says. The page may list powers, negs and bouncebacks as settings, which is what a director looks for,
 * but it may not say that a key records one.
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

    expect(screen.getByRole('heading', { level: 1, name: 'A better way to keep score' })).toBeInTheDocument();
    const hero = words(container.querySelector('.about-hero'));
    expect(hero).toContain('the score and player stats keep up');
  });

  test('names the scoring rules as settings', () => {
    render(<Scoring />);

    const rules = words(screen.getByRole('region', { name: 'Scoring rules' }));
    expect(rules).toContain('Rooms get the tournament’s rules');
    expect(rules).toContain('Powers, negs and custom tossup values');
    expect(rules).toContain('Bonuses, bouncebacks and lightning');
  });

  test('says how a room joins a tournament and gets help', () => {
    render(<Scoring />);

    const room = words(screen.getByRole('region', { name: 'In a tournament room' }));
    expect(room).toContain('Scan the desk card or enter the room code at qbsheet.com/join');
    expect(room).toContain('Get the director');
    expect(screen.getByRole('link', { name: 'QBSheet Director' })).toHaveAttribute('href', '../director/');
  });

  test('covers corrections and recovery', () => {
    const { container } = render(<Scoring />);

    const bands = container.querySelectorAll('.about-band');
    expect(bands).toHaveLength(1);
    const said = words(bands[0] ?? null);
    expect(said).toContain('The score recalculates and the edit is logged');
    expect(said).toContain('Every question is saved on the device');
    // When substitutions are allowed belongs to the tournament, never to Scorer.
    expect(said).toContain('The tournament controls when they’re allowed');
  });

  test('covers every way to start, and finishing without a connection', () => {
    const { container } = render(<Scoring />);

    const start = container.querySelector('.about-start') as HTMLElement;
    for (const term of ['New game', 'QBJ', 'Practice', 'Results']) {
      expect(within(start).getByText(term, { selector: 'dt' })).toBeInTheDocument();
    }
    expect(words(start)).toContain('hand off by file, clipboard or QR code');
    expect(words(start)).toContain('Finished games stay on the device');
  });

  test('covers the keyboard without saying which ruling a key records', () => {
    const { container } = render(<Scoring />);

    const keyboard = container.querySelector('.about-keyboard') as HTMLElement;
    for (const term of ['Player', 'Ruling', 'No buzz', 'Undo and redo']) {
      expect(within(keyboard).getByText(term, { selector: 'dt' })).toBeInTheDocument();
    }
    expect(words(keyboard)).toContain('set by the scoring rules');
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

    // Powers, negs and bouncebacks are named once, as settings. Beside a key they would be a promise.
    const rest = container.cloneNode(true) as HTMLElement;
    // The first list on the page is the rules section's: the settings themselves.
    const settings = rest.querySelector('.about-points');
    expect(words(settings)).toContain('Powers, negs and custom tossup values');
    settings?.remove();
    const elsewhere = words(rest).toLowerCase();
    for (const ruling of ['power', 'neg', 'bounce']) expect(elsewhere).not.toContain(ruling);
    const said = words(container).toLowerCase();
    for (const assumption of ['naqt', 'acf', 'four players a side', 'between tossups']) {
      expect(said).not.toContain(assumption);
    }
  });
});
