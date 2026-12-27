/** Director's games in the shape the scoresheet already understands. */
import type { RoomGame, RoomRules, RoomState } from '@qbsheet/hub-types';
import type { IGameDefinition } from '../game/GameDefinition';
import {
  gamePackageFormat,
  gamePackageProducer,
  gamePackageVersion,
  type IGamePackage,
} from '../game/GamePackage';
import { basicRulesInput, scoringRulesInputFormat } from '../qbj/ScoringRulesInput';
import type { IScorekeeperFormat } from '../scoring/ScorekeeperFormat';

const PREFIX = 'director';

export const directorMatchId = (tournament: string, game: number) => `${PREFIX}:${tournament}:${game}`;

/** Which of Director's games a saved record is, or null for any other game. */
export function directorGameOf(value: IGamePackage): { tournament: string; game: number } | null {
  const [prefix, tournament, game] = (value.scheduledMatchId ?? '').split(':');
  return prefix === PREFIX && tournament && Number(game) ? { tournament, game: Number(game) } : null;
}

function format(rules: RoomRules): IScorekeeperFormat | null {
  return scoringRulesInputFormat(
    basicRulesInput({
      tossupValue: rules.tossup,
      powerValue: rules.power ?? undefined,
      negValue: rules.neg ?? undefined,
      useBonuses: rules.bonuses,
      pointsPerBonusPart: 10,
      partsPerBonus: 3,
      bonusesBounceBack: rules.bouncebacks,
      tossupCount: rules.tossups,
      maximumPlayersPerTeam: rules.players,
      overtimeQuestionCount: 1,
      overtimeIncludesBonuses: false,
      timed: rules.timed,
    }),
  );
}

/** Null when this version of Scorer cannot run the tournament's rules. */
export function directorDefinition(
  tournament: string,
  room: RoomState,
  game: RoomGame,
  players: [string[], string[]],
): IGameDefinition | null {
  const scorekeeperFormat = format(room.rules);
  if (!scorekeeperFormat) return null;
  const side = (i: 0 | 1) => ({ name: game.teams[i].name, players: players[i].map((name) => ({ name })) });
  return {
    format: gamePackageFormat,
    version: gamePackageVersion,
    producer: gamePackageProducer,
    tournament: { name: room.tournament, key: tournament },
    scheduledMatchId: directorMatchId(tournament, game.id),
    round: { number: game.round, name: `Round ${game.round}`, revision: 1 },
    room: { name: room.room },
    left: side(0),
    right: side(1),
    scorekeeperFormat,
    origin: 'director',
  };
}
