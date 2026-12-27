import { expect, test } from 'vitest';
import clearestProblems from '../src/scorer/clearestProblems';

const problem = (code: string, questionNumber?: number) =>
  ({ severity: 'blocker', code, message: code, questionNumber }) as unknown as Parameters<
    typeof clearestProblems
  >[0][number];

test('one unfinished question is one thing to fix, and other questions keep theirs', () => {
  const kept = clearestProblems([
    problem('missing-required-bonus', 2),
    problem('missing-derived-bonus', 2),
    problem('unfinished-cycle', 2),
    problem('unfinished-cycle', 5),
    problem('required-protest'),
  ]);
  expect(kept.map((p) => [p.code, p.questionNumber])).toEqual([
    ['missing-required-bonus', 2],
    ['unfinished-cycle', 5],
    ['required-protest', undefined],
  ]);
});
