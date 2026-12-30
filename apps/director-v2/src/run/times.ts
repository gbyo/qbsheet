/** When each round will really start, from the planned times and how the day has gone. */
import type { DayItem } from '@qbsheet/hub-types';

export interface Expected {
  /** Minutes after midnight. */
  at: number;
  /** Minutes behind the plan. */
  late: number;
}
type Round = Extract<DayItem, { kind: 'round' }>;

const minutes = (at: number) => {
  const d = new Date(at);
  return d.getHours() * 60 + d.getMinutes();
};

/**
 * Every round that has a planned time and has not started. A late round pushes the ones after it back,
 * except where the plan leaves a gap to catch up in.
 */
export function expected(day: DayItem[], now: number): Map<number, Expected> {
  const out = new Map<number, Expected>();
  const rounds: (Round & { rest: number })[] = [];
  let rest = 0;
  for (const d of day) {
    if (d.kind === 'break') rest += d.minutes;
    else {
      rounds.push({ ...d, rest });
      rest = 0;
    }
  }
  if (rounds.some((r) => r.planned === null)) return out;
  const plan = rounds.map((r) => r.planned as number);
  const gaps = rounds.slice(1).map((r, i) => plan[i + 1] - plan[i] - r.rest);
  /** How long a round takes, without the breaks or a gap left on purpose. */
  const each = Math.min(...gaps.filter((g) => g > 0));
  let before: number | null = null;
  let waiting = false;
  rounds.forEach((r, i) => {
    if (r.began !== null) {
      before = minutes(r.began);
      return;
    }
    if (r.state === 'done' || r.state === 'playing') return;
    let at = plan[i];
    if (before !== null && Number.isFinite(each)) at = Math.max(at, before + each + r.rest);
    // Only the round everyone is waiting for can be overdue. A plan for another day says nothing.
    if (!waiting && before !== null) at = Math.max(at, minutes(now));
    waiting = true;
    out.set(r.round, { at, late: at - plan[i] });
    if (before !== null) before = at;
  });
  return out;
}

/** A few minutes either way is not late. */
export const LATE = 5;
