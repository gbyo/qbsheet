/**
 * A game played in parts: tossups, then questions for one team at a time, then more tossups.
 *
 * An ordinary game has no plan. Rules a plan can also hold end a game early or settle overtime.
 */
export interface ITossupPart {
  kind: 'tossups';
  count: number;
  bonuses: boolean;
}

/** Directed questions, a lightning round, a category round, a worksheet. */
export interface ITurnsPart {
  kind: 'turns';
  name: string;
  /** Turns for each team. */
  each: number;
  /** Answers in one turn. */
  answers: number;
  /** Points for each answer. */
  points: number;
  /** The other team may answer what the first one missed. */
  rebound: boolean;
  /** Extra points for getting a whole turn right. */
  sweep: number;
  seconds?: number;
}

export type GamePart = ITossupPart | ITurnsPart;

export interface IGamePlan {
  /** In order. Empty when only the rules below apply. */
  parts: GamePart[];
  /** The game ends after this many bonuses. */
  bonusLimit?: number;
  /** The game ends once a team has more points than this. */
  endsAbove?: number;
  /** Overtime goes to the first team with this many correct tossups. */
  overtimeFirstTo?: number;
}

const whole = (x: unknown, least: number, most: number) =>
  typeof x === 'number' && Number.isInteger(x) && x >= least && x <= most;
const maybe = (x: unknown, least: number, most: number) => x === undefined || whole(x, least, most);

function isPart(value: unknown): value is GamePart {
  if (typeof value !== 'object' || value === null) return false;
  const p = value as Record<string, unknown>;
  if (p.kind === 'tossups') return whole(p.count, 1, 10_000) && typeof p.bonuses === 'boolean';
  return (
    p.kind === 'turns' &&
    typeof p.name === 'string' &&
    p.name.trim() !== '' &&
    whole(p.each, 1, 1000) &&
    whole(p.answers, 1, 1000) &&
    whole(p.points, 1, 1_000_000) &&
    typeof p.rebound === 'boolean' &&
    whole(p.sweep, 0, 1_000_000) &&
    maybe(p.seconds, 1, 86_400)
  );
}

export function isGamePlan(value: unknown): value is IGamePlan {
  if (typeof value !== 'object' || value === null) return false;
  const p = value as Record<string, unknown>;
  return (
    Array.isArray(p.parts) &&
    p.parts.every(isPart) &&
    maybe(p.bonusLimit, 1, 10_000) &&
    maybe(p.endsAbove, 1, 1_000_000_000) &&
    maybe(p.overtimeFirstTo, 1, 1000)
  );
}

/** Only the fields that belong in a plan. */
export function cloneGamePlan(plan: IGamePlan): IGamePlan {
  return {
    parts: plan.parts.map((p) =>
      p.kind === 'tossups'
        ? { kind: p.kind, count: p.count, bonuses: p.bonuses }
        : {
            kind: p.kind,
            name: p.name,
            each: p.each,
            answers: p.answers,
            points: p.points,
            rebound: p.rebound,
            sweep: p.sweep,
            ...(p.seconds === undefined ? {} : { seconds: p.seconds }),
          },
    ),
    ...(plan.bonusLimit === undefined ? {} : { bonusLimit: plan.bonusLimit }),
    ...(plan.endsAbove === undefined ? {} : { endsAbove: plan.endsAbove }),
    ...(plan.overtimeFirstTo === undefined ? {} : { overtimeFirstTo: plan.overtimeFirstTo }),
  };
}

export const hasTurns = (plan: IGamePlan | undefined) =>
  plan?.parts.some((part) => part.kind === 'turns') ?? false;

/** Whether a tossup before overtime can have a bonus. Tossups added to the end are like the last ones. */
export function tossupHasBonus(plan: IGamePlan | undefined, questionNumber: number): boolean {
  let before = 0;
  let last = true;
  for (const part of plan?.parts ?? []) {
    if (part.kind !== 'tossups') continue;
    before += part.count;
    last = part.bonuses;
    if (questionNumber <= before) return part.bonuses;
  }
  return last;
}

export type PlanPosition =
  { kind: 'tossups' } | { kind: 'turns'; part: number; turn: number } | { kind: 'done' };

/** What comes next. `missing` is the first turn of a part that has not been scored, if any. */
export function planPosition(
  plan: IGamePlan | undefined,
  tossupsPlayed: number,
  missing: (part: number) => number | undefined,
): PlanPosition {
  let before = 0;
  for (const [i, part] of (plan?.parts ?? []).entries()) {
    if (part.kind === 'tossups') {
      before += part.count;
      if (tossupsPlayed < before) return { kind: 'tossups' };
    } else {
      const turn = missing(i);
      if (turn !== undefined) return { kind: 'turns', part: i, turn };
    }
  }
  return { kind: 'done' };
}

/** How many parts of questions for one team have finished since the last tossup. */
export function turnPartsDone(
  plan: IGamePlan | undefined,
  tossupsPlayed: number,
  missing: (part: number) => number | undefined,
): number {
  let [before, done] = [0, 0];
  for (const [i, part] of (plan?.parts ?? []).entries()) {
    if (part.kind === 'tossups') before += part.count;
    else if (before === tossupsPlayed && missing(i) === undefined) done += 1;
  }
  return done;
}

/** Points for one turn: the team whose turn it was, then the other team. */
export function turnPoints(part: ITurnsPart, right: number, rebound = 0): [number, number] {
  return [right * part.points + (right === part.answers ? part.sweep : 0), rebound * part.points];
}

/** Why a turn cannot have been scored like this, or null. */
export function turnProblem(part: ITurnsPart, right: number, rebound = 0): string | null {
  if (!whole(right, 0, part.answers)) return `A turn has ${part.answers} answers.`;
  if (!whole(rebound, 0, part.rebound ? part.answers - right : 0))
    return part.rebound
      ? 'The other team can only answer what the first team missed.'
      : 'The other team cannot answer in this part.';
  return null;
}
