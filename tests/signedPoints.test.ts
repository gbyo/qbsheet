import { describe, expect, test } from 'vitest';
import { scorePair, showPoints, signedPoints } from '../src/scoring/signedPoints';
import { rulingLabel } from '../src/scorer/tossupRulings';
import { IScorekeeperAnswerType, IScorekeeperFormat } from '../src/scoring/ScorekeeperFormat';

describe('points as a person reads them', () => {
  test('a minus sign, a plus sign, and nothing on zero', () => {
    expect([15, 0, -5].map(signedPoints)).toEqual(['+15', '0', '−5']);
    expect(showPoints(-5)).toBe('−5');
  });

  test('two scores never put a dash beside a minus sign', () => {
    expect(scorePair(30, 10)).toBe('30–10');
    expect(scorePair(30, -5)).toBe('30 to −5');
  });
});

describe('the words on a scoring button', () => {
  const ruling = (value: number, shortLabel: string, index = value) =>
    ({ index, value, shortLabel, isNeg: value < 0 }) as unknown as IScorekeeperAnswerType;

  test('are the points', () => {
    expect(rulingLabel(ruling(15, 'P'))).toBe('+15');
    expect(rulingLabel(ruling(-5, 'N'))).toBe('−5');
  });

  test('are the short name only when two rulings are worth the same', () => {
    const answerTypes = [ruling(10, 'E'), ruling(10, 'C', 11), ruling(-5, 'N')];
    const format = { answerTypes } as unknown as IScorekeeperFormat;
    expect(answerTypes.map((type) => rulingLabel(type, format))).toEqual(['E', 'C', '−5']);
  });
});
