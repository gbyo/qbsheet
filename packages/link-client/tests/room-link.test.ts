import { readFileSync } from 'node:fs';
import { zlibSync } from 'fflate';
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

/** A link written by hand, the way anyone could. */
function written(value: unknown): string {
  const small = zlibSync(new TextEncoder().encode(JSON.stringify(value)));
  const escaped: Record<string, string> = { Z: 'Zz', '+': 'Za', '/': 'Zb' };
  return btoa(String.fromCharCode(...small))
    .replace(/=+$/, '')
    .replace(/[Z+/]/g, (c) => escaped[c]);
}

it('refuses a link that would open anything but a web page', () => {
  const copy = readRoomLink(link);
  if (typeof copy === 'string') throw new Error(copy);
  const sending = (send: unknown) => readRoomLink(written({ ...copy, room: { ...copy.room, send } }));
  const form = (to: string) => ({ form: { to, always: true, paste: true, upload: false } });
  expect(sending(form('https://forms.example/1'))).toMatchObject({ v: 1 });
  for (const to of ['javascript:alert(1)', 'data:text/html,x', 'http://forms.example/1']) {
    expect(sending(form(to)), to).toBe('damaged');
    expect(sending({ folder: { to, always: true } }), to).toBe('damaged');
  }
});

it('refuses a whole link whose room would break the page', () => {
  const copy = readRoomLink(link);
  if (typeof copy === 'string') throw new Error(copy);
  const [first, second] = copy.room.games;
  const games = (...list: unknown[]) => ({ ...copy, room: { ...copy.room, games: list } });
  expect(readRoomLink(written(copy))).toEqual(copy);
  for (const broken of [
    null,
    { v: 1 },
    { ...copy, room: {} },
    { ...copy, room: { ...copy.room, rules: {} } },
    games({ ...first, teams: undefined }, second),
    games({ ...first, teams: [first.teams[0]] }),
    games({ ...first, teams: [first.teams[0], { id: 2, name: 'B' }] }),
    games(first, { ...second, state: 'maybe' }),
    games(null),
  ])
    expect(readRoomLink(written(broken)), JSON.stringify(broken)).toBe('damaged');
  expect(readRoomLink(written({ ...copy, v: 2 }))).toBe('newer');
});
