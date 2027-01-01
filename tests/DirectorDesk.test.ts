/** Staff, rooms and money, as the tournament-day pages say them. */
import type { DeskView } from '@qbsheet/hub-types';
import { describe, expect, it } from 'vitest';
import { inRoom, ownSchool, placeOf, roundWords } from '../apps/director-v2/src/desk/duty';
import { cents, money } from '../apps/director-v2/src/ui/words';
import { directorDefinition } from '../src/director-link/directorGame';
import { gameDefinitionFixture } from './support/directorLink';

describe('money', () => {
  it('is read however it is typed', () => {
    expect(['$1,250', '7.5', '−7.50', '', 'ten', '1.005', '-'].map(cents)).toEqual([
      125000,
      750,
      -750,
      0,
      null,
      null,
      null,
    ]);
    expect([8000, 750, -2000, 0].map(money)).toEqual(['$80', '$7.50', '−$20', '$0']);
  });
});

describe('who works where', () => {
  /** Who moderates rooms 1 and 2 in each round. */
  const day = (done: number, ...rounds: [number | null, number | null][]) =>
    ({
      rooms: [
        { id: 1, name: 'Room 1' },
        { id: 2, name: 'Room 2' },
      ],
      schools: [{ name: 'Greenwood', teams: [{ name: 'Greenwood A' }] }],
      rounds: rounds.map((who, i) => ({
        round: i + 1,
        done: i < done,
        rooms: who.map((moderator, r) => ({
          room: r + 1,
          names: r ? ['Dixie', 'Hunter'] : ['Greenwood A', 'Riverton'],
          moderator,
          scorekeeper: null,
        })),
      })),
    }) as unknown as DeskView;

  it('says rounds the short way', () => {
    expect([[3], [1, 2], [6, 7, 8, 9], [1, 2, 5, 6, 7]].map(roundWords)).toEqual([
      'round 3',
      'rounds 1 and 2',
      'rounds 6 to 9',
      'rounds 1, 2 and 5 to 7',
    ]);
  });

  it('gives a room its usual person, and who covers the other rounds', () => {
    const view = day(0, [7, 8], [8, 7], [7, 8]);
    expect(inRoom(view, 1, 'moderator')).toEqual({ what: 7, rounds: null, others: [[8, [2]]] });
    expect(placeOf(view, 7)).toMatchObject({ room: 'Room 1', others: [{ room: 'Room 2', rounds: [2] }] });
    expect(placeOf(view, 9)).toBeNull();
  });

  it('says which rounds when somebody is only there for some', () => {
    expect(placeOf(day(0, [null, null], [7, null], [null, null]), 7)).toMatchObject({
      rounds: [2],
      others: [],
    });
    expect(placeOf(day(0, [7, null], [7, null]), 7)).toMatchObject({ rounds: null });
    expect(inRoom(day(0, [7, 8], [7, 8], [8, 7]), 1, 'moderator', 3).what).toBe(8);
  });

  it('leaves out finished rounds until the day is over', () => {
    expect(inRoom(day(1, [7, 8], [8, 7]), 1, 'moderator').what).toBe(8);
    expect(inRoom(day(2, [7, 8], [8, 7]), 1, 'moderator')).toMatchObject({ what: 7, rounds: [1] });
  });

  it('knows when somebody would read for their own school', () => {
    const view = day(0, [7, 8], [7, 8]);
    expect(ownSchool(view, ' greenwood', 1)).toEqual([1, 2]);
    expect(ownSchool(view, 'Greenwood', 2)).toEqual([]);
    expect(ownSchool(view, '', 1)).toEqual([]);
  });
});

describe('the names a room is given', () => {
  const { room, game } = gameDefinitionFixture;
  const define = (names: object) => directorDefinition('abc', room, { ...game, ...names }, [['Ada'], ['Bo']]);

  it('go into the game, so the scoresheet and its files have them', () => {
    const names = { moderator: 'Ana Ruiz', scorekeeper: 'Dee Fox' };
    expect(define(names)?.officials).toEqual(names);
    expect(define({})).not.toHaveProperty('officials');
  });
});
