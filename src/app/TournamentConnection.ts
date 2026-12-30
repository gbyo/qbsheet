/**
 * Whether this build offers to connect to tournament control.
 *
 * Off until QBSheet Director V2 ships: rooms score directly, from a game they create or a game file.
 * `VITE_TOURNAMENT_CONNECTION=on` brings the connected screens back, which is how the tests keep
 * covering them until V2 replaces them.
 */
export function tournamentConnectionEnabled(): boolean {
  return import.meta.env?.VITE_TOURNAMENT_CONNECTION === 'on';
}

export const tournamentConnectionOffMessage =
  'Tournament connection is off until Director V2. Create a game or open a game file.';
