/** Director's games in the shape the scoresheet already understands. */
import type { RoomGame, RoomRules, RoomState } from '@qbsheet/hub-types';
import type { IGameDefinition } from '../game/GameDefinition';
import {
  gamePackageFormat,
  gamePackageProducer,
  gamePackageVersion,
  type IGamePackage,
} from '../game/GamePackage';
import { isScorekeeperFormat } from '../game/GameRecordUpgrade';
import { advancedFromBasic, newAdvancedAnswerType } from '../qbj/AdvancedScoringRules';
import { advancedRulesInput, basicRulesInput, scoringRulesInputFormat } from '../qbj/ScoringRulesInput';
import { isGamePlan, type GamePart } from '../scoring/GamePlan';
import {
  maximumTimeoutsPerTeam,
  readRoomProcedure,
  roomProcedureIsActive,
  roomProcedureVersion,
  type IRoomBreak,
  type IRoomProcedure,
} from '../scoring/RoomProcedure';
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

export function formatOf(rules: RoomRules): IScorekeeperFormat | null {
  const made = plainFormat(rules);
  if (!made) return null;
  const parts = (rules.parts ?? []).map((p): GamePart =>
    p.kind === 'tossups'
      ? { kind: p.kind, count: p.count, bonuses: p.bonuses }
      : {
          kind: p.kind,
          name: p.name,
          each: p.each,
          answers: p.answers,
          points: p.points,
          rebound: p.rebound,
          sweep: p.sweep,
          ...(p.seconds === null ? {} : { seconds: p.seconds }),
        },
  );
  const { overtime_first_to: firstTo, ends_above: above, bonus_limit: limit } = rules;
  if (!parts.length && !firstTo && !above && !limit) return made;
  const plan = {
    parts,
    ...(limit ? { bonusLimit: limit } : {}),
    ...(above ? { endsAbove: above } : {}),
    ...(firstTo ? { overtimeFirstTo: firstTo } : {}),
  };
  // Null for parts this version does not know, so that nobody scores by the wrong rules.
  return isGamePlan(plan) ? { ...made, plan } : null;
}

/** When a room stops, and what it allows. Undefined when the director set none of it. */
export function procedureOf(rules: RoomRules): IRoomProcedure | undefined {
  const breaks: IRoomBreak[] = [];
  const parts = rules.parts ?? [];
  let [afterTossup, afterTurns] = [0, 0];
  parts.forEach((p, i) => {
    if (p.kind === 'tossups') [afterTossup, afterTurns] = [afterTossup + p.count, 0];
    else afterTurns += 1;
    // After the last part the game is over, or goes to overtime.
    if (p.then && i < parts.length - 1)
      breaks.push({ afterTossup, ...(afterTurns ? { afterTurns } : {}), label: p.then });
  });
  if (rules.halves && !rules.timed && !parts.length)
    breaks.push({ afterTossup: Math.floor(rules.tossups / 2), label: 'Halftime' });
  const procedure = readRoomProcedure({
    version: roomProcedureVersion,
    halves: rules.halves ?? false,
    breaks,
    halfLengthMinutes: rules.timed ? rules.half_minutes : undefined,
    timeoutsPerTeam: Math.min(rules.timeouts ?? 0, maximumTimeoutsPerTeam),
    timeoutDurationSeconds: rules.timeout_seconds,
    ...(rules.subs_at_breaks ? { substitutionPolicy: 'breaks-timeouts-overtime' } : {}),
  });
  return roomProcedureIsActive(procedure) ? procedure : undefined;
}

function plainFormat(rules: RoomRules): IScorekeeperFormat | null {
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

/**
 * Null when this version of Scorer cannot run the tournament's rules. `corrected` is what another device
 * changed them to, when this one is carrying its game on.
 */
export function directorDefinition(
  tournament: string,
  room: RoomState,
  game: RoomGame,
  players: [string[], string[]],
  corrected?: unknown,
): IGameDefinition | null {
  const rules = rulesOf(room, game);
  const scorekeeperFormat =
    corrected === undefined ? formatOf(rules) : isScorekeeperFormat(corrected) ? corrected : null;
  if (!scorekeeperFormat) return null;
  const procedure = procedureOf(rules);
  const side = (i: 0 | 1) => ({ name: game.teams[i].name, players: players[i].map((name) => ({ name })) });
  return {
    format: gamePackageFormat,
    version: gamePackageVersion,
    producer: gamePackageProducer,
    tournament: { name: room.tournament, key: tournament },
    scheduledMatchId: matchId(tournament, game),
    round: {
      number: game.round,
      name: roundName(game),
      revision: 1,
      ...(game.packet ? { packetName: game.packet } : {}),
    },
    room: { name: room.room },
    left: side(0),
    right: side(1),
    scorekeeperFormat,
    ...(procedure ? { procedure } : {}),
    ...(game.moderator || game.scorekeeper
      ? { officials: { moderator: game.moderator, scorekeeper: game.scorekeeper } }
      : {}),
    origin: 'director',
  };
}

/** Minutes after midnight, the way this device shows a time. */
export const clockTime = (minutes: number) =>
  new Date(2000, 0, 1, 0, minutes).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

/** What people call this game's round. */
export const roundName = (game: RoomGame) =>
  withDivision(game, game.tiebreaker ? `Tiebreaker after round ${game.round}` : `Round ${game.round}`);

/** The same in a list, where there is less room. */
export const shortRoundName = (game: RoomGame) =>
  withDivision(game, game.tiebreaker ? 'Tiebreaker' : `Round ${game.round}`);

/** "Round 4, JV". A room can have another division next round. */
const withDivision = (game: RoomGame, round: string) =>
  game.division ? `${round}, ${game.division}` : round;
