/** Reading a file nobody has checked: anything can be missing or of the wrong kind. */
export type Node = Record<string, unknown>;
export const node = (x: unknown): Node =>
  typeof x === 'object' && x !== null && !Array.isArray(x) ? (x as Node) : {};
export const many = (x: unknown): unknown[] => (Array.isArray(x) ? x : []);
export const text = (x: unknown) => (typeof x === 'string' ? x.trim() : '');
