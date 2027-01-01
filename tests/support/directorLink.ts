import type { RoomGame, RoomState } from '@qbsheet/hub-types';

const game: RoomGame = {
  id: 9,
  round: 2,
  packet: null,
  teams: [
    { id: 1, name: 'Greenwood', players: ['Ada'] },
    { id: 2, name: 'Riverton', players: ['Bo'] },
  ],
  state: 'ready',
  points: null,
  begun: false,
  rules: null,
};
const room: RoomState = {
  tournament: 'Winter Classic',
  room: 'Room 1',
  rules: {
    tossups: 20,
    tossup: 10,
    power: 15,
    super_power: null,
    neg: -5,
    bonuses: true,
    bouncebacks: false,
    bonus_parts: 3,
    bonus_part: 10,
    overtime: 1,
    overtime_bonuses: false,
    lightning: false,
    players: 4,
    timed: false,
  },
  games: [game],
};
export const gameDefinitionFixture = { room, game };
