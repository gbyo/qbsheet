import { fireEvent, render, screen } from '@testing-library/react';
import { expect, test } from 'vitest';
import HelpTooltip from '../src/app/HelpTooltip';

const isOpen = () => document.querySelector('.help-tooltip')?.getAttribute('data-open') === 'true';

test('a press opens the explanation without relying on focus, which Safari does not give', () => {
  render(<HelpTooltip label="About negs">Points lost for a wrong early buzz.</HelpTooltip>);
  const button = screen.getByRole('button', { name: 'About negs' });
  expect(isOpen()).toBe(false);
  fireEvent.click(button);
  expect(isOpen()).toBe(true);
  fireEvent.click(button);
  expect(isOpen()).toBe(false);
});

test('pressing anywhere else, or Escape, closes it', () => {
  render(<HelpTooltip label="About negs">Points lost for a wrong early buzz.</HelpTooltip>);
  const button = screen.getByRole('button', { name: 'About negs' });
  fireEvent.click(button);
  fireEvent.pointerDown(document.body);
  expect(isOpen()).toBe(false);
  fireEvent.click(button);
  fireEvent.keyDown(button, { key: 'Escape' });
  expect(isOpen()).toBe(false);
});
