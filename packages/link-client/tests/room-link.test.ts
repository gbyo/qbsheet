import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { readRoomLink } from '../src';

/** Written by Director's own code. */
const link = readFileSync(
  new URL('../../../crates/qb-link/tests/room-link.txt', import.meta.url),
  'utf8',
).trim();

it('reads what Director wrote', () => {
  const copy = readRoomLink(link);
  if (typeof copy === 'string') throw new Error(copy);
  expect(copy).toMatchObject({ v: 1, tournament: 'ab12'.repeat(16), room_id: 3, version: 2 });
  expect(copy.room.room).toBe('Room 204 (Mrs. Bell)');
  expect(copy.room.games.map((g) => [g.round, g.state, g.packet])).toEqual([
    [1, 'ready', 'Packet 1'],
    [2, 'ready', 'Packet 2'],
  ]);
  expect(JSON.stringify(copy)).toContain('Zoë');
});

it('says when any part of it is missing or changed', () => {
  for (let end = 0; end < link.length; end += 1)
    expect(readRoomLink(link.slice(0, end)), `${end}`).toBe('damaged');
  for (let i = 0; i < link.length; i += 1) {
    const other = link[i] === 'a' ? 'b' : 'a';
    const read = readRoomLink(link.slice(0, i) + other + link.slice(i + 1));
    // The last letter can stand for a few unused bits.
    if (i < link.length - 1) expect(read, `${i}`).toBe('damaged');
  }
  expect(readRoomLink(link.slice(5))).toBe('damaged');
  expect(readRoomLink(`${link.slice(0, 90)}${link.slice(91)}`)).toBe('damaged');
});
