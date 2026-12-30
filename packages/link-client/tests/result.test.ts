import { createHmac } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { asText, hmac, pack, SECTION, type Contents } from '../src';

const contents: Contents = {
  tournament: 'aa'.repeat(32),
  game: 12,
  log: '0123456789abcdef',
  device: 'fedcba9876543210',
  tournamentName: 'Fall "Open"\t\u2028\u0007',
  room: 'Room 1 “Größe”',
  round: 3,
  teams: ['Greenwood A', '東京 🎓'],
  entries: ['[{"op":"roster","team":1,"players":["Zoë"]}]', '[]', '[{"op":"remove","id":"x"}]'],
};
const file = {
  version: '2.1.1',
  objects: [
    { type: 'Match', points: 240, zz: 17.142857142857142, a: 0.1 + 0.2, tiny: 1e-7, _b: [true, 'é/\\'] },
  ],
};

/** Director’s own test reads the same made-up key. */
const KEY = readFileSync(
  new URL('../../../crates/qb-link/tests/result-key.txt', import.meta.url),
  'utf8',
).trim();

it('signs the way everyone else does', () => {
  expect(hmac(KEY, 'é')).toBe(createHmac('sha256', KEY).update('é').digest('hex'));
});

it('writes the file that Director’s own test reads', () => {
  const at = new URL('../../../crates/qb-link/tests/result.qbj', import.meta.url);
  const text = JSON.stringify({ ...file, [SECTION]: pack(contents, KEY, file) }, null, 2) + '\n';
  if (process.env.UPDATE_FIXTURE) writeFileSync(at, text);
  expect(readFileSync(at, 'utf8')).toBe(text);
  expect(text).not.toMatch(/null|"id"/);
});

it('writes the text that Director’s own test reads', () => {
  const at = new URL('../../../crates/qb-link/tests/result.txt', import.meta.url);
  const text = asText(pack(contents, KEY), 'Greenwood A 30, 東京 🎓 0') + '\n';
  if (process.env.UPDATE_FIXTURE) writeFileSync(at, text);
  expect(readFileSync(at, 'utf8')).toBe(text);
  expect(text.split('\n')[2]).toMatch(/^\[\[QBSHEET1:[A-Za-z0-9+/=]+\]\]$/);
});
