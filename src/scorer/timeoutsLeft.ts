/** "2 timeouts left", for the top of a team's panel. */
export function timeoutsLeft(left: number): string {
  if (left <= 0) return 'No timeouts left';
  return left === 1 ? '1 timeout left' : `${left} timeouts left`;
}
