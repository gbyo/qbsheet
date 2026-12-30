/** Names a director puts right on a team, where the player may already be in finished games. */
import type { Player } from '@qbsheet/hub-types';

/** `was` is the name this player had when the team opened. */
export type Line = Player & { was?: string };

export const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The players to save, and the old and new name of each one in `renamed`. */
export function putRight(players: Line[], renamed: Line[]) {
  const named = players.filter((p) => p.name.trim());
  // Two lines with one name are one person, typed twice. The line that already had the name stays.
  const twin = (p: Line, i: number) =>
    named.some((x, k) => x !== p && same(x.name, p.name) && (!renamed.includes(x) || k < i));
  const kept = named.filter((p, i) => !renamed.includes(p) || !twin(p, i));
  return {
    players: kept.map(({ name, grade, tags }): Player => ({ name, grade, tags })),
    fixed: renamed.map((p): [string, string] => [
      p.was ?? '',
      (kept.find((x) => same(x.name, p.name)) ?? p).name.trim(),
    ]),
  };
}
