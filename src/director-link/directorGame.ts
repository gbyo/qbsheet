/** Director's games in the shape the scoresheet already understands. */
import type { RoomGame, RoomRules, RoomState } from '@qbsheet/hub-types';
import type { IGameDefinition } from '../game/GameDefinition';
import {
  gamePackageFormat,
  gamePackageProducer,
  gamePackageVersion,
  type IGamePackage,
} from '../game/GamePackage';
import { advancedFromBasic, newAdvancedAnswerType } from '../qbj/AdvancedScoringRules';
import { advancedRulesInput, basicRulesInput, scoringRulesInputFormat } from '../qbj/ScoringRulesInput';
import type { IScorekeeperFormat } from '../scoring/ScorekeeperFormat';

const PREFIX = 'director';

export const directorMatchId = (tournament: string, game: number) => `${PREFIX}:${tournament}:${game}`;

/** Which of Director's games a saved record is, or null for any other game. */
export function directorGameOf(value: IGamePackage): { tournament: string; game: number } | null {
  const [prefix, tournament, game] = (value.scheduledMatchId ?? '').split(':');
  return prefix === PREFIX && tournament && Number(game) ? { tournament, game: Number(game) } : null;
}

function format(rules: RoomRules): IScorekeeperFormat | null {
  const input = basicRulesInput({
    tossupValue: rules.tossup,
    powerValue: rules.power ?? undefined,
    negValue: rules.neg ?? undefined,
    useBonuses: rules.bonuses,
    pointsPerBonusPart: rules.bonus_part,
    partsPerBonus: rules.bonus_parts,
    bonusesBounceBack: rules.bouncebacks,
    tossupCount: rules.tossups,
    maximumPlayersPerTeam: rules.players,
    overtimeQuestionCount: rules.overtime,
    overtimeIncludesBonuses: rules.overtime_bonuses,
    useLightning: rules.lightning,
    lightningCountPerTeam: 1,
    lightningDivisor: 10,
    timed: rules.timed,
  });
  if (rules.super_power === null) return scoringRulesInputFormat(input);
  // The simple form has one power, so a second one goes through the full form.
  const full = advancedFromBasic(input.basic);
  const superPower = newAdvancedAnswerType({
    value: rules.super_power,
    label: 'Superpower',
    shortLabel: 'S',
    awardsBonus: rules.bonuses,
  });
  return scoringRulesInputFormat(
    advancedRulesInput({ ...full, answerTypes: [superPower, ...full.answerTypes] }),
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
