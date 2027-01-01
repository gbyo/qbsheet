/**
 * Whatever a room does, in any format, there must be a way on.
 *
 * Plays random games out of every kind of action, with questions replaced and corrected on the way,
 * and after each one checks that the scoresheet accepts what its screen would offer next.
 */
import { describe, expect, it } from 'vitest';
import { basicRulesInput, scoringRulesInputFormat } from '../src/qbj/ScoringRulesInput';
import { applyScoreEvents } from '../src/scoring/canApplyScoreEvent';
import deriveGame, {
  type IDerivedGame,
  lastPlayedQuestion,
  playingNow,
  lineupChangeEffectiveQuestion,
} from '../src/scoring/deriveGame';
import {
  conversion,
  editableQuestionFromEvents,
  eventsFromEditableQuestion,
  replaceQuestionEvents,
} from '../src/scoring/questionCorrection';
import type { IRoomProcedure } from '../src/scoring/RoomProcedure';
import type { ScoreEvent } from '../src/scoring/ScoreEvents';
import type { IScorekeeperFormat } from '../src/scoring/ScorekeeperFormat';
import type { LeftOrRight } from '../src/scoring/types';
import validateScoresheet, { validateCorrectedHistory } from '../src/scoring/validateScoresheet';

const GAMES = Number(process.env.GAMES ?? 400);
const setup = {
  left: { name: 'Greenwood', players: ['Ada', 'Ben', 'Cara'] },
  right: { name: 'Riverton', players: ['Fay', 'Gus'] },
};
const TEAMS: LeftOrRight[] = ['left', 'right'];

function dice(seed: number) {
  let s = seed * 7919 + 13;
  const roll = (n: number) => (s = (s * 48271) % 2147483647) % n;
  return { roll, chance: (percent: number) => roll(100) < percent };
}
type Dice = ReturnType<typeof dice>;

function room(d: Dice): { format: IScorekeeperFormat; procedure: IRoomProcedure } {
  const useBonuses = d.chance(75);
  const format = scoringRulesInputFormat(
    basicRulesInput({
      tossupValue: 10,
      powerValue: d.chance(50) ? 15 : undefined,
      negValue: d.chance(60) ? -5 : undefined,
      useBonuses,
      pointsPerBonusPart: 10,
      partsPerBonus: 3,
      bonusesBounceBack: useBonuses && d.chance(40),
      tossupCount: 2 + d.roll(5),
      maximumPlayersPerTeam: 1 + d.roll(4),
      overtimeQuestionCount: 1 + d.roll(3),
      overtimeIncludesBonuses: useBonuses && d.chance(50),
      timed: d.chance(30),
    }),
  );
  if (!format) throw new Error('these rules are playable');
  const procedure: IRoomProcedure = {
    version: 1,
    halves: d.chance(40),
    ...(d.chance(30) ? { breaks: [{ afterTossup: 1 }, { afterTossup: 3 }] } : {}),
    timeoutsPerTeam: d.roll(3),
    protestCheckpoints: (['none', 'phase-boundaries', 'strict-overtime'] as const)[d.roll(3)],
    substitutionPolicy: (['any-boundary', 'breaks-timeouts-overtime'] as const)[d.roll(2)],
  };
  return { format, procedure } as { format: IScorekeeperFormat; procedure: IRoomProcedure };
}

let ids = 0;
const make = (event: object) => ({ id: `n${ids++}`, ...event }) as unknown as ScoreEvent;

/** The actions a screen in this state puts in front of the scorekeeper to go on. */
function waysOn(game: IDerivedGame, format: IScorekeeperFormat, events: ScoreEvent[]): ScoreEvent[] {
  const { phase } = game;
  switch (phase.kind) {
    case 'lineup':
      return phase.teams.map((team) =>
        make({
          type: 'substitution',
          questionNumber: lineupChangeEffectiveQuestion(game, events),
          team,
          activePlayers: setup[team].players.slice(0, format.players.maximumActive),
        }),
      );
    case 'tossup':
      return [
        make({ type: 'tossup-dead', questionNumber: phase.questionNumber }),
        ...phase.eligibleTeams.map((team) =>
          make({
            type: 'tossup-buzz',
            questionNumber: phase.questionNumber,
            team,
            playerName: playingNow(game, team)[0],
            answerTypeIndex: format.answerTypes.findIndex((a) => a.value === 10),
          }),
        ),
      ];
    case 'bonus':
      return [
        make({ type: 'bonus', questionNumber: phase.questionNumber, team: phase.team, controlledPoints: 0 }),
      ];
    case 'score-check':
      return [make({ type: 'half-resume', questionNumber: Math.max(1, phase.afterQuestion) })];
    case 'checkpoint':
      return [
        make({
          type: phase.checkpoint === 'overtime' ? 'begin-overtime' : 'begin-sudden-death',
          questionNumber: Math.max(1, phase.afterQuestion),
        }),
      ];
    case 'timeout':
      return [make({ type: 'timeout-resume', questionNumber: phase.questionNumber })];
    default:
      return [];
  }
}

/** Anything else someone might press, sensible or not. The scoresheet may refuse these. */
function anything(d: Dice, game: IDerivedGame, format: IScorekeeperFormat, events: ScoreEvent[]): ScoreEvent {
  const team = TEAMS[d.roll(2)];
  const { phase } = game;
  const questionNumber =
    phase.kind === 'tossup' || phase.kind === 'bonus' ? phase.questionNumber : Math.max(1, game.tossupsRead);
  // The screen only replaces the question being played, or the one just finished.
  const recent = Math.max(1, questionNumber - d.roll(2));
  const player = setup[team].players[d.roll(setup[team].players.length)];
  const kinds: object[] = [
    { type: 'tossup-buzz', team, playerName: player, answerTypeIndex: d.roll(format.answerTypes.length) },
    { type: 'tossup-buzz', team, playerName: player, answerTypeIndex: d.roll(format.answerTypes.length) },
    { type: 'tossup-no-penalty', team, playerName: player },
    { type: 'tossup-dead' },
    { type: 'bonus', team, controlledPoints: 10 * d.roll(4) },
    { type: 'question-void', scope: 'tossup', reason: 'Wrong packet', questionNumber: recent },
    { type: 'question-void', scope: 'bonus', reason: 'Wrong packet', questionNumber: recent },
    { type: 'timeout-start', team, startedAt: 1 },
    { type: 'timeout-resume' },
    { type: 'half-break', lastQuestion: lastPlayedQuestion(game) },
    { type: 'half-resume' },
    { type: 'end-regulation', lastRegulationQuestion: lastPlayedQuestion(game) },
    { type: 'protest', team, subject: 'question', description: 'x', status: 'open' },
    { type: 'adjustment', team, points: 10 * (d.roll(3) - 3), reason: 'x' },
    { type: 'note', text: 'x' },
    {
      type: 'substitution',
      team,
      questionNumber: lineupChangeEffectiveQuestion(game, events),
      activePlayers: setup[team].players.slice(d.roll(2)).slice(0, format.players.maximumActive),
    },
  ];
  return make({ questionNumber, ...kinds[d.roll(kinds.length)] });
}

/** What the protest dialog does, which every blocked screen opens. */
const settle = (events: ScoreEvent[]) =>
  events.map((e) => (e.type === 'protest' ? { ...e, status: 'declined' as const } : e));

function play(seed: number, corrections: boolean) {
  const d = dice(seed);
  const { format, procedure } = room(d);
  const context = { format, setup, procedure };
  let events: ScoreEvent[] = [];
  const told: string[] = [];
  const stuck = (why: string) =>
    `game ${seed}: ${why}\n${JSON.stringify({ procedure, tossups: format.regulation })}\n${told.join('\n')}`;

  for (let step = 0; step < 60; step++) {
    const game = deriveGame(format, setup, events);
    if (game.phase.kind === 'complete') {
      events = settle(events);
      // Each problem names its question, and correcting that question must settle it.
      let { blockers } = validateScoresheet(format, setup, events, procedure);
      for (let tries = 0; blockers.length > 0 && tries < 30; tries++) {
        const n = blockers[0].questionNumber;
        const model = n === undefined ? null : editableQuestionFromEvents(events, n);
        const team = model && conversion(model, format)?.team;
        told.push(`fixing question ${n}: ${blockers[0].message}`);
        if (blockers[0].code === 'invalid-procedure-transition') {
          // What the message asks for: Remove, in the review.
          events = events.filter((e) => !(e.type.startsWith('begin-') && e.questionNumber === n));
        } else if (model && n !== undefined) {
          const bonus = team ? { team, controlledPoints: 0, bouncebackPoints: 0 } : undefined;
          const fixed = { ...model, attempts: model.attempts, bonus, dead: !team };
          events = replaceQuestionEvents(events, n, eventsFromEditableQuestion(fixed));
        } else break;
        ({ blockers } = validateScoresheet(format, setup, events, procedure));
        if (blockers.some((b) => b.code === 'game-not-complete')) return;
      }
      expect(
        blockers.map((b) => b.message),
        stuck('finished, but it cannot be submitted'),
      ).toEqual([]);
      return;
    }
    const settled = settle(events);
    const ways = waysOn(game, format, events);
    for (const way of ways) {
      const result = applyScoreEvents(context, settled, [way]);
      expect(
        result.ok ? '' : result.reason,
        stuck(`${game.phase.kind} does not accept ${JSON.stringify(way)}`),
      ).toBe('');
    }
    const end = make({ type: 'end-game-early', questionNumber: 1, reason: 'x', tossupsRead: 0 });
    if (game.phase.kind !== 'timeout') expect(applyScoreEvents(context, events, [end]).ok).toBe(true);

    if (corrections && game.tossupsRead > 0 && d.chance(20)) {
      const n = 1 + d.roll(game.tossupsRead);
      const question = editableQuestionFromEvents(events, n);
      if (question) {
        const next = replaceQuestionEvents(
          events,
          n,
          eventsFromEditableQuestion(
            d.chance(50) ? { ...question, attempts: [], bonus: undefined, dead: true } : question,
          ),
        );
        if (validateCorrectedHistory(format, setup, next, procedure).blockers.length === 0) {
          told.push(`corrected question ${n}`);
          events = next;
        }
      }
      continue;
    }
    const next = d.chance(55) ? ways[d.roll(ways.length)] : anything(d, game, format, events);
    const result = applyScoreEvents(context, events, [next]);
    if (result.ok) {
      told.push(JSON.stringify({ ...next, id: undefined }));
      events = result.events;
    } else if (d.chance(30)) events = settled;
  }
}

describe('a game is never stuck', () => {
  it('scored forwards', () => {
    for (let seed = 1; seed <= GAMES; seed++) play(seed, false);
  }, 60_000);
  it('with earlier questions corrected on the way', () => {
    for (let seed = 1; seed <= GAMES; seed++) play(seed + 100_000, true);
  }, 60_000);

  const format = scoringRulesInputFormat({
    ...basicRulesInput(),
    basic: { ...basicRulesInput().basic, useBonuses: false },
  })!;
  const context = { format, setup };
  const neg = format.answerTypes.findIndex((a) => a.isNeg);
  const ten = format.answerTypes.findIndex((a) => a.value === 10);
  const buzz = (team: LeftOrRight, playerName: string, answerTypeIndex: number) =>
    make({ type: 'tossup-buzz', questionNumber: 1, team, playerName, answerTypeIndex });

  it('takes a buzz on the replacement for a tossup nobody answered', () => {
    const replaced = [
      make({ type: 'tossup-dead', questionNumber: 1 }),
      make({ type: 'question-void', questionNumber: 1, scope: 'tossup', reason: 'Heard before' }),
    ];
    expect(applyScoreEvents(context, replaced, [buzz('left', 'Ada', ten)]).ok).toBe(true);
    const again = [...replaced, make({ type: 'tossup-dead', questionNumber: 1 })];
    expect(applyScoreEvents(context, again, [make({ type: 'tossup-dead', questionNumber: 1 })]).ok).toBe(
      false,
    );
  });

  it('keeps the players a tossup began with until it is over', () => {
    const events = [
      buzz('right', 'Fay', neg),
      make({ type: 'substitution', questionNumber: 2, team: 'left', activePlayers: ['Ben', 'Cara'] }),
    ];
    const game = deriveGame(format, setup, events);
    expect(playingNow(game, 'left')).toContain('Ada');
    expect(game.left.activePlayers).not.toContain('Ada');
    const after = applyScoreEvents(context, events, [buzz('left', 'Ada', ten)]);
    if (!after.ok) throw new Error(after.reason);
    expect(playingNow(deriveGame(format, setup, after.events), 'left')).toEqual(['Ben', 'Cara']);
  });
});
