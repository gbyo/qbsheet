/**
 * What the QBSheet Live page must say.
 *
 * Live puts school tournaments in front of anybody with a link. Three of its rules protect people: a game is
 * not shown before its round, the director can hide players' names, and no start time is ever estimated. Those
 * are the claims a marketing page would soften first, so they are checked here.
 *
 * `aboutPrerenderPlugin` renders this to static HTML, so it also has to render completely with no state, no
 * effect and no browser.
 */
import { render, screen, within } from '@testing-library/react';
import { describe, expect, test } from 'vitest';
import QbLive from '../src/about/QbLive';

describe('the QBSheet Live page', () => {
  test('introduces Live, and shows it on a TV', () => {
    render(<QbLive />);

    expect(screen.getByText('QBSheet Live', { selector: '.about-hero .about-kicker' })).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { level: 1, name: 'Follow a quiz bowl tournament' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /Live on a TV on a school wall/ })).toBeInTheDocument();
  });

  test('opens the application in a new tab, and says so', () => {
    render(<QbLive />);

    const open = screen.getAllByRole('link', { name: /^Open Live/ });
    expect(open).toHaveLength(2);
    for (const link of open) {
      expect(link).toHaveAttribute('href', 'https://live.qbsheet.com/');
      expect(link).toHaveAttribute('target', '_blank');
      expect(link).toHaveAttribute('rel', 'noopener noreferrer');
      expect(link.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
      expect(link.textContent).toContain('(opens in a new tab)');
    }
  });

  test('shows the tabs the application has, and what a TV shows', () => {
    render(<QbLive />);

    const phones = screen.getByRole('group', { name: 'Live on a phone' });
    for (const tab of ['Home', 'Schedule', 'Standings', 'Stats']) {
      expect(within(phones).getByText(tab, { selector: 'strong' })).toBeInTheDocument();
    }
    for (const name of ['Standings', 'Top players', 'Results']) {
      expect(screen.getByRole('heading', { level: 3, name })).toBeInTheDocument();
    }
  });

  test('keeps the promises that protect a participant', () => {
    render(<QbLive />);

    for (const title of [
      'Games appear when their round starts',
      'Player names can be hidden',
      'Viewers cannot change anything',
      'No estimated times',
    ]) {
      expect(screen.getByRole('heading', { level: 3, name: title })).toBeInTheDocument();
    }
    expect(
      screen.getByText(/shown unless the director turns them off\. Grades are never sent/),
    ).toBeVisible();
    expect(screen.getByText(/A round without one shows no time/)).toBeInTheDocument();
  });

  test('says who runs the service, and that a tournament needs its own link', () => {
    render(<QbLive />);

    expect(screen.getByText(/This project runs the service/)).toBeInTheDocument();
    expect(screen.getByText(/Use the tournament’s link, or scan its code/)).toBeInTheDocument();
  });

  test('resolves the chrome from one directory below the product page', () => {
    const { container } = render(<QbLive />);

    expect(container.querySelector('.about-brand')).toHaveAttribute('href', '../');
    const nav = container.querySelector('.about-nav') as HTMLElement;
    expect(within(nav).getAllByRole('link')).toHaveLength(4);
    expect(within(nav).getByRole('link', { name: 'Scorer' })).toHaveAttribute('href', '../scoring/');
    expect(within(nav).getByRole('link', { name: 'Open Scorer' })).toHaveAttribute('href', '../../');
    expect(within(nav).getByRole('link', { name: 'Director' })).toHaveAttribute('href', '../director/');
    const self = within(nav).getByRole('link', { name: 'Live' });
    expect(self).toHaveAttribute('href', './');
    expect(self).toHaveAttribute('aria-current', 'page');
    expect(self).not.toHaveAttribute('target');
  });
});
