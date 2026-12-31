/**
 * Tossups heard and overtime conversions in Scorer's game file (#746, #890).
 *
 * A substitution must not change how many tossups the match read, and a correct
 * answer in overtime must be counted as one that earned no bonus.
 */
import { describe, expect, test } from 'vitest';
import deriveGame from '../src/scoring/deriveGame';
import toQbjMatch from '../src/scoring/toQbjMatch';
import scoringRulesToScorekeeperFormat, { CommonRuleSets, ScoringRules, typeIndex } from './rules';
import { event } from './events';
import type { ScoreEvent } from '../src/scoring/ScoreEvents';
import type { IScorekeeperFormat } from '../src/scoring/ScorekeeperFormat';

const TEAM_A = 'Ninety Six A';
const TEAM_B = 'Greenwood A';

const playerNames = (team: string) => [1, 2, 3, 4].map((seat) => `${team} player ${seat}`);

function naqtFormat(): IScorekeeperFormat {
  return scoringRulesToScorekeeperFormat(new ScoringRules(CommonRuleSets.NaqtUntimed));
}

function buzz(
  format: IScorekeeperFormat,
  questionNumber: number,
  team: 'left' | 'right',
  playerName: string,
  value: number,
): ScoreEvent {
  return event({
    type: 'tossup-buzz',
    questionNumber,
    team,
    playerName,
    answerTypeIndex: typeIndex(format, value),
  });
}

function bonus(questionNumber: number, team: 'left' | 'right', controlledPoints: number): ScoreEvent {
  return event({ type: 'bonus', questionNumber, team, controlledPoints });
}

function dead(questionNumber: number): ScoreEvent {
  return event({ type: 'tossup-dead', questionNumber });
}

function sub(questionNumber: number, team: 'left' | 'right', activePlayers: string[]): ScoreEvent {
  return event({ type: 'substitution', questionNumber, team, activePlayers });
}

describe('exact tossups heard with substitutions (#746)', () => {
  test('halftime full-lineup swap keeps the match at 20 tossups', () => {
    const format = naqtFormat();
    const leftFirst = playerNames(TEAM_A);
    const rightFirst = playerNames(TEAM_B);
    const leftSecond = [5, 6, 7, 8].map((seat) => `${TEAM_A} player ${seat}`);
    const rightSecond = [5, 6, 7, 8].map((seat) => `${TEAM_B} player ${seat}`);
    const events: ScoreEvent[] = [
      sub(1, 'left', leftFirst),
      sub(1, 'right', rightFirst),
      buzz(format, 1, 'left', leftFirst[0]!, 15),
      bonus(1, 'left', 20),
      buzz(format, 2, 'right', rightFirst[0]!, 10),
      bonus(2, 'right', 10),
    ];
    for (let question = 3; question <= 10; question += 1) events.push(dead(question));
    events.push(sub(11, 'left', leftSecond), sub(11, 'right', rightSecond));
    events.push(buzz(format, 11, 'left', leftSecond[0]!, 10), bonus(11, 'left', 10));
    events.push(buzz(format, 12, 'right', rightSecond[0]!, 15), bonus(12, 'right', 30));
    for (let question = 13; question <= 20; question += 1) events.push(dead(question));

    const setup = {
      left: { name: TEAM_A, players: [...leftFirst, ...leftSecond] },
      right: { name: TEAM_B, players: [...rightFirst, ...rightSecond] },
    };
    const derived = deriveGame(format, setup, events);
    // Every participant heard exactly half the game; the match heard all of it.
    expect(derived.left.players.find((entry) => entry.name === leftFirst[0])?.tossupsHeard).toBe(10);
    expect(derived.tossupsRead).toBe(20);

    const match = toQbjMatch(format, derived) as Record<string, unknown>;
    expect(match.tossups_read).toBe(20);
  });
});

describe('NAQT overtime and no-bonus conversions (#890)', () => {
  function overtimeEvents(format: IScorekeeperFormat): {
    setup: { left: { name: string; players: string[] }; right: { name: string; players: string[] } };
    events: ScoreEvent[];
  } {
    const left = [...playerNames(TEAM_A), `${TEAM_A} player 5`];
    const right = [...playerNames(TEAM_B), `${TEAM_B} player 5`];
    const events: ScoreEvent[] = [
      sub(1, 'left', left.slice(0, 4)),
      sub(1, 'right', right.slice(0, 4)),
      buzz(format, 1, 'left', left[0]!, 15),
      bonus(1, 'left', 20),
      buzz(format, 2, 'right', right[0]!, 10),
      bonus(2, 'right', 20),
      buzz(format, 5, 'left', left[1]!, 10),
      bonus(5, 'left', 10),
      buzz(format, 6, 'right', right[1]!, 15),
      bonus(6, 'right', 10),
    ];
    for (const question of [3, 4, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20])
      events.push(dead(question));
    // Tied 55–55 after regulation; one substitution arrives with overtime.
    events.push(sub(20, 'left', [left[1]!, left[2]!, left[3]!, left[4]!]));
    events.push(sub(20, 'right', [right[1]!, right[2]!, right[3]!, right[4]!]));
    events.push(event({ type: 'begin-overtime', questionNumber: 20 }));
    events.push(dead(21));
    // Powers and negs live in overtime; bonuses do not follow.
    events.push(buzz(format, 22, 'left', left[4]!, 15));
    events.push(buzz(format, 23, 'right', right[4]!, 15));
    events.push(event({ type: 'begin-sudden-death', questionNumber: 23 }));
    events.push(buzz(format, 24, 'left', left[4]!, 10));
    return {
      setup: { left: { name: TEAM_A, players: left }, right: { name: TEAM_B, players: right } },
      events,
    };
  }

  test('overtime flag, no-bonus split, and total TUH reach the game file', () => {
    const format = naqtFormat();
    const { setup, events } = overtimeEvents(format);
    const derived = deriveGame(format, setup, events);
    expect(derived.tossupsRead).toBe(24);
    expect(derived.overtimeTossupsRead).toBe(4);

    const match = toQbjMatch(format, derived) as {
      match_teams: Array<Record<string, unknown>>;
      tossups_read: number;
      overtime_tossups_read: number;
    };
    expect(match.tossups_read).toBe(24);
    expect(match.overtime_tossups_read).toBe(4);
    expect(match.match_teams[0]?.correct_tossups_without_bonuses).toBe(2);
    expect(match.match_teams[1]?.correct_tossups_without_bonuses).toBe(1);
  });
});
