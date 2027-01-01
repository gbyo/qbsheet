/** A tournament's divisions, or its one field, looked at the same way. */
import type { NewTeam, Offer, SetupTeam, SetupView, Shape } from '@qbsheet/hub-types';

export interface Field {
  /** `null` in a tournament without divisions. */
  id: number | null;
  name: string;
  teams: SetupTeam[];
  /** Rooms it can use, which are those the other divisions leave. */
  rooms: number;
  rounds: number;
  offers: Offer[];
  chosen: Shape | null;
  chosen_title: string | null;
}

export function fieldsOf(view: SetupView): Field[] {
  if (!view.divisions.length) {
    const { teams, rounds, offers, chosen, chosen_title } = view;
    return [{ id: null, name: '', teams, rooms: view.rooms.length, rounds, offers, chosen, chosen_title }];
  }
  return view.divisions.map((d) => ({ ...d, teams: view.teams.filter((t) => t.division === d.id) }));
}

export const playingIn = (field: Field) => field.teams.filter((t) => !t.dropped).length;

/** Other ways to write a division's name that turn up in team names. */
const WAYS = [
  ['jv', 'j.v.', 'junior varsity'],
  ['ms', 'middle school'],
  ['hs', 'high school'],
  ['novice'],
  ['elementary'],
];

/** The division a team seems to be in, going by its name and marks. The first one when nothing says. */
export function likelyDivision(team: Pick<SetupTeam, 'name' | 'tags'>, names: string[]): number {
  const words = ` ${team.name
    .toLowerCase()
    .replace(/[()\-–,]/g, ' ')
    .replace(/\s+/g, ' ')} `;
  const at = names.findIndex((name, i) => {
    const low = name.trim().toLowerCase();
    const ways = WAYS.find((w) => w.includes(low)) ?? [low];
    if (ways.includes('jv') && team.tags.includes('junior-varsity')) return true;
    return i > 0 && low !== '' && ways.some((w) => words.includes(` ${w} `));
  });
  return Math.max(at, 0);
}

/** Whether names in another program's file are fields that never meet, rather than its pools. */
export const areDivisions = (names: string[]) =>
  names.length > 1 && names.every((n) => /varsity|\bj\.?v\b|school|novice|elementary|division|open/i.test(n));

/** Teams from a file, in its divisions or all in one field. */
export const teamsFrom = (teams: NewTeam[], divided: boolean) =>
  divided ? teams : teams.map((t) => ({ ...t, division: null }));
