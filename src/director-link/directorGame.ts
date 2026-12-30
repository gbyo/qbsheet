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

/** The teams are part of it, so a scoresheet can never be opened for a game between two others. */
const matchId = (tournament: string, { id, teams }: RoomGame) =>
  `${PREFIX}:${tournament}:${id}:${teams[0].id}-${teams[1].id}`;

/** Which of Director's games a saved record is, or null for any other game. */
export function directorGameOf(value: IGamePackage): { tournament: string; game: number } | null {
  const [prefix, tournament, game] = (value.scheduledMatchId ?? '').split(':');
  return prefix === PREFIX && tournament && Number(game) ? { tournament, game: Number(game) } : null;
}

/** Whether a saved scoresheet is for this game, between these teams. */
export function isSheetFor(value: IGamePackage, game: RoomGame): boolean {
  const saved = directorGameOf(value);
  return saved !== null && value.scheduledMatchId === matchId(saved.tournament, game);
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
  const others = rules.more ?? [];
  const most = rules.bonus_total ?? null;
  if (rules.super_power === null && !others.length && most === null) return scoringRulesInputFormat(input);
  // The simple form has one power and even bonuses, so anything else goes through the full form.
  const full = advancedFromBasic(input.basic);
  const answer = (value: number, label: string, shortLabel: string) =>
    newAdvancedAnswerType({ value, label, shortLabel, awardsBonus: rules.bonuses && value > 0 });
  const answerTypes = [
    ...(rules.super_power === null ? [] : [answer(rules.super_power, 'Superpower', 'S')]),
    ...full.answerTypes,
    ...others.map((value) => answer(value, String(value), String(value))),
  ];
  const uneven = {
    bonusStructure: 'irregular' as const,
    maximumBonusScore: most ?? undefined,
    bonusDivisor: rules.bonus_part,
    minimumPartsPerBonus: rules.bonus_parts,
    maximumPartsPerBonus: rules.bonus_parts,
  };
  return scoringRulesInputFormat(
    advancedRulesInput({ ...full, answerTypes, ...(rules.bonuses && most !== null ? uneven : {}) }),
  );
}

/** A game keeps the rules it began with, even when another device carries it on after they change. */
export const rulesOf = (room: RoomState, game: RoomGame): RoomRules => game.rules ?? room.rules;

/** Null when this version of Scorer cannot run the tournament's rules. */
export function directorDefinition(
  tournament: string,
  room: RoomState,
  game: RoomGame,
  players: [string[], string[]],
): IGameDefinition | null {
  const scorekeeperFormat = format(rulesOf(room, game));
  if (!scorekeeperFormat) return null;
  const side = (i: 0 | 1) => ({ name: game.teams[i].name, players: players[i].map((name) => ({ name })) });
  return {
    format: gamePackageFormat,
    version: gamePackageVersion,
    producer: gamePackageProducer,
    tournament: { name: room.tournament, key: tournament },
    scheduledMatchId: matchId(tournament, game),
    round: { number: game.round, name: roundName(game), revision: 1 },
    room: { name: room.room },
    left: side(0),
    right: side(1),
    scorekeeperFormat,
    origin: 'director',
  };
}

/** What people call this game's round. */
export const roundName = (game: RoomGame) =>
  game.tiebreaker ? `Tiebreaker after round ${game.round}` : `Round ${game.round}`;
