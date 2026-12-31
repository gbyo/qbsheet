/**
 * What the front page must say, and what it must never start saying.
 *
 * It is prerendered to static HTML by `aboutPrerenderPlugin`, so the component has to render completely from
 * nothing: no state, no effects, no browser.
 *
 * It introduces three programs, so it also has to say that a reader can use only one of them. And it may not
 * assume a format. `IScorekeeperFormat` assumes none, and a director whose format this page leaves out would
 * think QBSheet is not for them. So those words are checked by name.
 */
import { render, screen, within } from '@testing-library/react';
import { describe, expect, test } from 'vitest';
import About from '../src/about/About';

const words = (element: Element | null) => (element?.textContent ?? '').replace(/\s+/g, ' ');

describe('the front page', () => {
  test('introduces QBSheet as the whole system, and shows all three programs', () => {
    const { container } = render(<About />);

    expect(
      screen.getByRole('heading', { level: 1, name: 'Software for running quiz bowl tournaments' }),
    ).toBeInTheDocument();
    const pictures = container.querySelector('.about-together') as HTMLElement;
    expect([...pictures.querySelectorAll('figcaption')].map((caption) => caption.textContent)).toEqual([
      'Director',
      'Scorer',
      'Live',
    ]);
  });

  test('says what each program does and what it runs on, and links to its page', () => {
    render(<About />);

    for (const [name, href, needs] of [
      ['Director', './director/', 'One Mac, Windows or Linux computer'],
      ['Scorer', './scoring/', 'A browser on any laptop, tablet or phone'],
      ['Live', './qblive/', 'A link, on a phone or a TV'],
    ]) {
      expect(screen.getByRole('heading', { level: 3, name })).toBeInTheDocument();
      expect(screen.getByRole('link', { name: `About ${name}` })).toHaveAttribute('href', href);
      expect(screen.getByText(needs)).toBeInTheDocument();
    }
  });

  test('follows one round through the programs, in order', () => {
    const { container } = render(<About />);

    const steps = [...container.querySelectorAll('.about-round-steps > li')];
    expect(steps.map((step) => step.querySelector('.about-round-where')?.textContent)).toEqual([
      'Scorer',
      'Scorer',
      'Director',
      'Director',
      'Live',
      'Director',
    ]);
    for (const step of steps) {
      expect(within(step as HTMLElement).getByRole('img')).toHaveAccessibleName(/.{20}/);
    }
  });

  test('says that a reader can use only part of it', () => {
    const { container } = render(<About />);

    const bands = container.querySelectorAll('.about-band');
    expect(bands).toHaveLength(1);
    const said = words(bands[0]);
    expect(said).toContain('You don’t need Director or an account');
    expect(said).toContain('Director prints scoresheets');
    expect(said).toContain('any app that exports QBJ files');
    expect(said).toContain('Live stays off until you turn it on');
  });

  test('links to the file format, the source and the self-hosting guide', () => {
    render(<About />);

    expect(screen.getByRole('link', { name: 'Read the QBJ documentation' })).toHaveAttribute(
      'href',
      'https://github.com/gbyo/qbsheet/blob/main/docs/QBJ_ASSIGNMENT_PROFILE.md',
    );
    expect(screen.getByRole('link', { name: 'View the source on GitHub' })).toHaveAttribute(
      'href',
      'https://github.com/gbyo/qbsheet',
    );
    expect(screen.getByRole('link', { name: 'Read the self-hosting guide' })).toHaveAttribute(
      'href',
      './self-host/',
    );
  });

  test('opens and closes on the download and on Scorer', () => {
    render(<About />);

    const main = within(screen.getByRole('main'));
    const downloads = main.getAllByRole('link', { name: /^Download Director/ });
    expect(downloads).toHaveLength(2);
    for (const link of downloads) {
      expect(link).toHaveAttribute('href', 'https://github.com/gbyo/qbsheet/releases');
      expect(link).toHaveAttribute('target', '_blank');
      expect(link).toHaveAttribute('rel', 'noopener noreferrer');
      expect(link.textContent).toContain('(opens in a new tab)');
    }
    const open = main.getAllByRole('link', { name: 'Open Scorer' });
    expect(open).toHaveLength(2);
    for (const link of open) expect(link).toHaveAttribute('href', '../');
  });

  test('the header names the programs and the footer names everything', () => {
    const { container } = render(<About />);

    const names = (selector: string) =>
      [...container.querySelectorAll(`${selector} a`)].map((link) =>
        (link.textContent ?? '').replace(' (opens in a new tab)', ''),
      );
    expect(names('.about-nav')).toEqual(['Director', 'Scorer', 'Live', 'Open Scorer']);
    expect(names('.about-footer nav')).toEqual([
      ...['About', 'Director', 'Scorer', 'Live', 'Self-host', 'FAQ', 'Wiki', 'Privacy'],
      ...['Documentation', 'GitHub', 'Status'],
    ]);
  });

  test('assumes no quiz bowl format', () => {
    const { container } = render(<About />);
    const said = words(container).toLowerCase();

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
