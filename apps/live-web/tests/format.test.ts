import { expect, test } from 'vitest';
import { outcomeOf } from '../src/state/format';

test('a level score is a tie, unless both teams forfeited', () => {
  expect([outcomeOf(1, 0), outcomeOf(0, 1), outcomeOf(90, 90)]).toEqual(['W', 'L', 'T']);
  expect(outcomeOf(0, 0, true)).toBe('L');
  expect(outcomeOf(1, 0, true)).toBe('W');
});
