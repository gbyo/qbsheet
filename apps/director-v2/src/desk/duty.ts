/** Who works where, said the way people say it: one room for the day, and the few rounds that differ. */
import type { Can, DeskView, Job } from '@qbsheet/hub-types';

export const CAN: Record<Can, string> = {
  both: 'Read or keep score',
  moderate: 'Read',
  score: 'Keep score',
  other: 'Something else',
};
export const JOB: Record<Job, string> = { moderator: 'Moderator', scorekeeper: 'Scorekeeper' };
const JOBS = ['moderator', 'scorekeeper'] as const;

/** "round 3", "rounds 1 and 3", "rounds 6 to 9" or "rounds 1, 2 and 5 to 8". */
export function roundWords(rounds: number[]) {
  const runs: [number, number][] = [];
  for (const r of rounds) {
    const last = runs.at(-1);
    if (last && last[1] === r - 1) last[1] = r;
    else runs.push([r, r]);
  }
  const words = runs.flatMap(([a, b]) =>
    b > a + 1 ? [`${a} to ${b}`] : b > a ? [`${a}`, `${b}`] : [`${a}`],
  );
  const all = words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words.at(-1)}` : words[0];
  return `${rounds.length > 1 ? 'rounds' : 'round'} ${all}`;
}

/** The most common one first, as the usual, and the rounds of each of the others. */
function usual<T>(rounds: { round: number; what: T }[]) {
  const all = new Map<T, number[]>();
  for (const { round, what } of rounds) all.set(what, [...(all.get(what) ?? []), round]);
  const [first, ...rest] = [...all].sort((a, b) => b[1].length - a[1].length || a[1][0] - b[1][0]);
  if (!first) return null;
  // Nobody has it for most of the day, so the first one needs its rounds said too.
  const mostly = first[1].length * 2 > rounds.length;
  return { what: first[0], rounds: mostly ? null : first[1], others: rest.sort((a, b) => a[1][0] - b[1][0]) };
}

/** The rounds still to finish, or all of them once the day is over. */
const ahead = (view: DeskView) => {
  const open = view.rounds.filter((r) => !r.done);
  return open.length ? open : view.rounds;
};

/** Who has this job in this room: somebody for most of its games, and anyone who covers the others. */
export function inRoom(view: DeskView, room: number, job: Job, from = 0) {
  const games = ahead(view)
    .filter((r) => r.round >= from)
    .flatMap((r) => r.rooms.filter((x) => x.room === room).map((x) => ({ round: r.round, what: x[job] })));
  return usual(games) ?? { what: null, rounds: null, others: [] };
}

/** Where somebody is for most of the day, and the rounds they are somewhere else. */
export function placeOf(view: DeskView, person: number) {
  const at = ahead(view).flatMap((r) =>
    r.rooms.flatMap((x) =>
      JOBS.filter((j) => x[j] === person).map((j) => ({ round: r.round, what: `${x.room} ${j}` })),
    ),
  );
  const found = usual(at);
  if (!found) return null;
  const read = (key: string) => {
    const [room, job] = key.split(' ');
    return { room: view.rooms.find((r) => r.id === Number(room))?.name ?? '', job: job as Job };
  };
  // The room's other rounds may be somebody else's, or nobody's, and nothing below says so.
  const id = Number(found.what.split(' ')[0]);
  const plays = ahead(view).filter((r) => r.rooms.some((x) => x.room === id)).length;
  const here = at.filter((x) => x.what === found.what).map((x) => x.round);
  const part = here.length + found.others.flatMap(([, rounds]) => rounds).length < plays;
  return {
    ...read(found.what),
    rounds: found.rounds ?? (part ? here : null),
    others: found.others.map(([key, rounds]) => ({ ...read(key), rounds })),
  };
}

/** The rounds in which this person's own school plays in this room. */
export function ownSchool(view: DeskView, school: string, room: number) {
  const mine = view.schools.find((s) => s.name.toLowerCase() === school.trim().toLowerCase());
  const teams = new Set(mine?.teams.map((t) => t.name));
  return ahead(view)
    .filter((r) => r.rooms.some((x) => x.room === room && x.names.some((n) => teams.has(n))))
    .map((r) => r.round);
}
