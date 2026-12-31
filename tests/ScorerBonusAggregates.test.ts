/**
 * Scorer's bonus aggregates must travel in the game file (#889).
 *
 * A normal QBSheet Scorer result already knows exact team Bonuses Heard and
 * Bonus Points (deriveGame). Those facts must travel in the portable QBJ
 * (bonuses_heard / bonus_points) so whatever reads it computes the same PPB as
 * the room. Overtime no-bonus conversions must not invent bonuses.
 */
import { describe, expect, test } from 'vitest';
import deriveGame from '../src/scoring/deriveGame';
import toQbjMatch from '../src/scoring/toQbjMatch';
import scoringRulesToScorekeeperFormat, { CommonRuleSets, ScoringRules, typeIndex } from './rules';
import { event } from './events';

const LEFT_TEAM = 'Ninety Six A';
const RIGHT_TEAM = 'Greenwood A';
const LEFT_P1 = 'Ninety Six A player 1';
const RIGHT_P1 = 'Greenwood A player 1';

function naqtFormat() {
  return scoringRulesToScorekeeperFormat(new ScoringRules(CommonRuleSets.NaqtUntimed));
}

function setup() {
  return {
    left: { name: LEFT_TEAM, players: [LEFT_P1, 'Ninety Six A player 2'] },
    right: { name: RIGHT_TEAM, players: [RIGHT_P1, 'Greenwood A player 2'] },
  };
}

/** Two heard bonuses for left (20 + 0 pts), one for right (10 pts). */
function regulationEvents(format: ReturnType<typeof naqtFormat>) {
  return [
    event({
      type: 'tossup-buzz',
      questionNumber: 1,
      team: 'left',
      playerName: LEFT_P1,
      answerTypeIndex: typeIndex(format, 15),
    }),
    event({ type: 'bonus', questionNumber: 1, team: 'left', controlledPoints: 20 }),
    event({
      type: 'tossup-buzz',
      questionNumber: 2,
      team: 'right',
      playerName: RIGHT_P1,
      answerTypeIndex: typeIndex(format, 10),
    }),
    event({ type: 'bonus', questionNumber: 2, team: 'right', controlledPoints: 10 }),
    event({
      type: 'tossup-buzz',
      questionNumber: 3,
      team: 'left',
      playerName: LEFT_P1,
      answerTypeIndex: typeIndex(format, 10),
    }),
    // Heard but unconverted: BH increments, BP does not.
    event({ type: 'bonus', questionNumber: 3, team: 'left', controlledPoints: 0 }),
  ];
}

describe('native scorer bonus aggregates (#889)', () => {
  test('toQbjMatch emits exact bonuses_heard and bonus_points', () => {
    const format = naqtFormat();
    const game = deriveGame(format, setup(), regulationEvents(format));

    expect(game.left.bonusesHeard).toBe(2);
    expect(game.left.bonusPoints).toBe(20);
    expect(game.right.bonusesHeard).toBe(1);
    expect(game.right.bonusPoints).toBe(10);

    const match = toQbjMatch(format, game) as {
      match_teams: Array<Record<string, unknown>>;
    };
    expect(match.match_teams[0]?.bonuses_heard).toBe(2);
    expect(match.match_teams[0]?.bonus_points).toBe(20);
    expect(match.match_teams[1]?.bonuses_heard).toBe(1);
    expect(match.match_teams[1]?.bonus_points).toBe(10);
  });

  test('overtime no-bonus conversions do not create phantom bonuses heard', () => {
    const format = naqtFormat();
    const dead = [];
    for (let questionNumber = 4; questionNumber <= 20; questionNumber += 1) {
      dead.push(event({ type: 'tossup-dead', questionNumber }));
    }
    const events = [
      ...regulationEvents(format),
      ...dead,
      event({ type: 'begin-overtime', questionNumber: 20 }),
      event({
        type: 'tossup-buzz',
        questionNumber: 21,
        team: 'left',
        playerName: LEFT_P1,
        answerTypeIndex: typeIndex(format, 10),
      }),
    ];
    const game = deriveGame(format, setup(), events);
    // The overtime get adds 10 tossup points but no bonus opportunity.
    expect(game.left.bonusesHeard).toBe(2);

    const match = toQbjMatch(format, game) as {
      match_teams: Array<Record<string, unknown>>;
    };
    expect(match.match_teams[0]?.bonuses_heard).toBe(2);
  });
});
