import { IScoresheetProblem } from '../scoring/validateScoresheet';

/**
 * The problems worth reading, one per thing to fix.
 *
 * The validator may report one unfinished question from several angles. A person has one thing to fix,
 * so the general reports give way to whatever says more about the same question.
 */
export default function clearestProblems(problems: readonly IScoresheetProblem[]): IScoresheetProblem[] {
  const vagueness = (code: string) => ['missing-derived-bonus', 'unfinished-cycle'].indexOf(code) + 1;
  return problems.filter(
    (problem) =>
      problem.questionNumber === undefined ||
      !problems.some(
        (other) =>
          other.questionNumber === problem.questionNumber && vagueness(other.code) < vagueness(problem.code),
      ),
  );
}
