/**
 * Points as they are written on a scoresheet: with a real minus sign, not a hyphen.
 *
 * For text a person reads. Anything a program reads (a saved file, a pasted table) keeps the hyphen.
 */
export function showPoints(points: number): string {
  return String(points).replace('-', '−');
}

/** The same, with a plus on anything gained: "+10", "−5", "0". */
export function signedPoints(points: number): string {
  return points > 0 ? `+${points}` : showPoints(points);
}

/** Two scores side by side. A dash beside a minus sign cannot be read, so those say "to". */
export function scorePair(first: number, second: number): string {
  return `${showPoints(first)}${first < 0 || second < 0 ? ' to ' : '–'}${showPoints(second)}`;
}
