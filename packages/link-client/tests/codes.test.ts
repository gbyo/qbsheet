import { expect, it } from 'vitest';
import { asCodes, asText, CodeReader, isResultCode, pack } from '../src';

/** A long game whose entries do not repeat much, so that it needs many codes. */
const packed = (n: number, log = '0123456789abcdef') =>
  pack(
    {
      tournament: 'ab'.repeat(32),
      game: 7,
      log,
      device: 'fedcba9876543210',
      tournamentName: 'Fall Open 東京',
      room: 'Room 1',
      round: 3,
      teams: ['Greenwood A', 'Zoë’s'],
      entries: Array.from(
        { length: n },
        (_, i) => `[{"op":"remove","id":"${(i * 2654435761) % 4294967296}"}]`,
      ),
    },
    'k3y',
  );
const marks = (text: string) => text.slice(text.indexOf('[['));

it('carries exactly what the copied text does, in any order and more than once', () => {
  for (const n of [1, 2, 40, 41, 400]) {
    const codes = asCodes(packed(n)) ?? [];
    const reader = new CodeReader();
    const order = [...codes.slice(1), ...codes.slice(1), ...codes].reverse();
    const reads = order.map((c) => reader.add(c));
    expect(reads.at(-1)).toMatchObject({ have: codes.length, of: codes.length });
    expect(reads.at(-1)?.text).toBe(marks(asText(packed(n), '')));
    expect(reads[0]?.text === null).toBe(codes.length > 1);
  }
  expect(asCodes(packed(400))?.length).toBeGreaterThan(5);
});

it('uses only the letters that make small codes, and few enough for one', () => {
  for (const code of asCodes(packed(300)) ?? []) {
    expect(code).toMatch(/^[0-9A-Z $%*+\-./:]+$/);
    expect(code.length).toBeLessThanOrEqual(468);
    expect(isResultCode(code)).toBe(true);
  }
});

it('starts again when it is shown another game', () => {
  const [a, b] = [asCodes(packed(60)) ?? [], asCodes(packed(60, 'another-log-here')) ?? []];
  const reader = new CodeReader();
  reader.add(a[0]);
  reader.add(a[1]);
  expect(reader.add(b[1])).toMatchObject({ have: 1, text: null });
  b.forEach((c) => reader.add(c));
  expect(reader.add(b[0])?.text).toBe(marks(asText(packed(60, 'another-log-here'), '')));
});

it('ignores what it cannot read', () => {
  const [one] = asCodes(packed(1)) ?? [];
  const reader = new CodeReader();
  const wrong = [
    '',
    'https://qbsheet.com/#j=abc',
    one.replace('QBSR1', 'QBSR2'),
    one.replace('/1/', '/9/'),
    one.replace('/1/', '/0/'),
    `${one.slice(0, 21)}::::::`,
    `${one}é`,
  ];
  for (const text of wrong) expect(reader.add(text), text).toBeNull();
});

it('gives up on a game that would need more codes than anyone can scan', () => {
  expect(asCodes(packed(9000))).toBeNull();
});
