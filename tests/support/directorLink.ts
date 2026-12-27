import type { RoomGame, RoomState } from '@qbsheet/hub-types';

const game: RoomGame = {
  id: 9,
  round: 2,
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
    neg: -5,
    bonuses: true,
    bouncebacks: false,
    players: 4,
    timed: false,
  },
  games: [game],
};
export const gameDefinitionFixture = { room, game };
