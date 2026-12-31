/**
 * What the QBSheet Director page must say: where to get it, and what it does not do.
 *
 * A director who finds out on the day that the app is unsigned, or that a kind of round is missing, found out
 * too late. Those lines are the easiest ones to drop from a page like this.
 */
import { render, screen, within } from '@testing-library/react';
import { describe, expect, test } from 'vitest';
import Director from '../src/about/Director';

const words = (element: Element | null) => (element?.textContent ?? '').replace(/\s+/g, ' ');

describe('the Director page', () => {
  test('leads to the download', () => {
    render(<Director />);

    expect(
      screen.getByRole('heading', { level: 1, name: 'Run your quiz bowl tournament.' }),
    ).toBeInTheDocument();
    const downloads = screen.getAllByRole('link', { name: /^Download Director/ });
    expect(downloads).toHaveLength(2);
    for (const link of downloads) {
      expect(link).toHaveAttribute('href', 'https://github.com/gbyo/qbsheet/releases');
    }
  });

  test('says what it runs on, and what it does not do', () => {
    const { container } = render(<Director />);

    const needs = words(container.querySelector('.about-install'));
    expect(needs).toContain('Mac, Windows or Linux');
    expect(needs).toContain('Director is not signed yet');
    expect(needs).toContain('does not update itself');
    expect(needs).toContain('Relay rounds, games with three teams, and individual events');
  });

  test('describes every picture', () => {
    render(<Director />);

    const pictures = screen.getAllByRole('img');
    expect(pictures).toHaveLength(6);
    for (const picture of pictures) expect(picture).toHaveAccessibleName(/.{20}/);
  });

  test('links to the scoresheet and to Live', () => {
    render(<Director />);

    const main = within(screen.getByRole('main'));
    expect(main.getByRole('link', { name: 'QBSheet' })).toHaveAttribute('href', '../scoring/');
    expect(main.getByRole('link', { name: 'QBSheet Live' })).toHaveAttribute('href', '../qblive/');
  });
});
