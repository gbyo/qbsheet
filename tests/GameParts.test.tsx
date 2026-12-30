/**
 * @vitest-environment jsdom
 */

/** A game played in parts, from the rules Director sends to the result Scorer sends back. */
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RoomPart, RoomRules } from '@qbsheet/hub-types';
import { directorDefinition, procedureOf } from '../src/director-link/directorGame';
import { RoomConnectionState } from '../src/app/ConnectionState';
import ScorerHost from '../src/scorer/ScorerHost';
import type { ScoreEvent } from '../src/scoring/ScoreEvents';
import deriveGame, { type IGameSetup } from '../src/scoring/deriveGame';
import { applyScoreEvents } from '../src/scoring/canApplyScoreEvent';
import toQbjMatch from '../src/scoring/toQbjMatch';
import validateScoresheet from '../src/scoring/validateScoresheet';
import correctFormat from '../src/scoring/formatCorrection';
import { advancedFromFormat, advancedScorekeeperFormat } from '../src/qbj/AdvancedScoringRules';
import { gameDefinitionFixture } from './support/directorLink';

const { room, game } = gameDefinitionFixture;
const turns = (more: Partial<Extract<RoomPart, { kind: 'turns' }>> = {}): RoomPart => ({
  kind: 'turns',
  name: 'Teamwork',
  each: 1,
  answers: 3,
  points: 10,
  rebound: true,
  sweep: 0,
  seconds: null,
  then: '',
  ...more,
});
const tossups = (count: number, then = ''): RoomPart => ({ kind: 'tossups', count, bonuses: false, then });
const rules = (more: Partial<RoomRules>): RoomRules => ({
  ...room.rules,
  power: null,
  neg: null,
  bonuses: false,
  ...more,
});
/** Two tossups, a part with a turn for each team, two more tossups. */
const masonic = rules({
  tossups: 4,
  parts: [tossups(2, 'Break'), turns({ then: 'Halftime' }), tossups(2)],
  timeouts: 1,
  timeout_seconds: 45,
  subs_at_breaks: true,
});
const define = (r: RoomRules) => {
  const made = directorDefinition('t', { ...room, rules: r }, game, [['Ada'], ['Bo']]);
  if (!made) throw new Error('these rules are playable');
  return made;
};
const setup: IGameSetup = {
  left: { name: 'Greenwood', players: ['Ada'] },
  right: { name: 'Riverton', players: ['Bo'] },
};
let id = 0;
const event = (e: object) => ({ id: `e${(id += 1)}`, ...e }) as ScoreEvent;
const dead = (questionNumber: number) => event({ type: 'tossup-dead', questionNumber });
const turn = (questionNumber: number, n: number, team: string, right: number, rebound = 0) =>
  event({
    type: 'part-turn',
    questionNumber,
    part: 1,
    turn: n,
    team,
    right,
    ...(rebound ? { rebound } : {}),
  });

describe('what the director sets reaches the room', () => {
  it('turns ends of parts into breaks', () => {
    expect(procedureOf(masonic)).toMatchObject({
      timeoutsPerTeam: 1,
      timeoutDurationSeconds: 45,
      substitutionPolicy: 'breaks-timeouts-overtime',
      breaks: [
        { afterTossup: 2, label: 'Break' },
        { afterTossup: 2, afterTurns: 1, label: 'Halftime' },
      ],
    });
  });

  it('puts halftime in the middle, or on the clock', () => {
    expect(procedureOf(rules({ halves: true }))?.breaks).toEqual([{ afterTossup: 10, label: 'Halftime' }]);
    const timed = procedureOf(rules({ halves: true, timed: true, half_minutes: 9 }));
    expect(timed).toMatchObject({ halves: true, halfLengthMinutes: 9 });
    expect(timed?.breaks ?? []).toEqual([]);
  });

  it('sends nothing extra for rules from an older Director', () => {
    expect(procedureOf(room.rules)).toBeUndefined();
    expect(define(room.rules).scorekeeperFormat.plan).toBeUndefined();
  });

  it('does not score a kind of part it does not know', () => {
    const odd = rules({ parts: [{ kind: 'relay' } as unknown as RoomPart] });
    expect(directorDefinition('t', { ...room, rules: odd }, game, [['Ada'], ['Bo']])).toBeNull();
  });
});

describe('scoring a game in parts', () => {
  const format = define(masonic).scorekeeperFormat;

  it('goes from tossups to turns and back, and adds up', () => {
    const events = [dead(1), dead(2)];
    expect(deriveGame(format, setup, events).phase).toMatchObject({ kind: 'turn', part: 1, turn: 0 });
    events.push(turn(3, 0, 'right', 2, 1));
    expect(deriveGame(format, setup, events).phase).toMatchObject({ kind: 'turn', turn: 1, team: 'left' });
    events.push(turn(3, 1, 'left', 3));
    expect(deriveGame(format, setup, events).phase).toMatchObject({ kind: 'tossup', questionNumber: 3 });
    events.push(dead(3), dead(4));
    const done = deriveGame(format, setup, events);
    expect([done.left.points, done.right.points]).toEqual([40, 20]);
    expect(done.left.parts).toEqual([{ name: 'Teamwork', points: 40 }]);
    expect(validateScoresheet(format, setup, events).blockers).toEqual([]);
    const qbj = JSON.stringify(toQbjMatch(format, done));
    expect(qbj).toContain('"_parts":[{"name":"Teamwork","points":40}]');
  });

  it('refuses a turn out of order, for the wrong team or with too many answers', () => {
    const before = [dead(1), dead(2)];
    const taken = (e: ScoreEvent, first = before) => applyScoreEvents({ format, setup }, first, [e]).ok;
    expect(taken(turn(3, 0, 'left', 2, 1))).toBe(true);
    expect(taken(turn(3, 1, 'left', 2))).toBe(false);
    expect(taken(turn(3, 0, 'left', 3, 1))).toBe(false);
    expect(taken(turn(3, 1, 'left', 1), [...before, turn(3, 0, 'left', 1)])).toBe(false);
    expect(taken(turn(2, 0, 'left', 1), [dead(1)])).toBe(false);
  });

  it('ends the game above a score', () => {
    const short = define(rules({ tossups: 4, ends_above: 15 })).scorekeeperFormat;
    const buzz = (questionNumber: number) =>
      event({
        type: 'tossup-buzz',
        questionNumber,
        team: 'left',
        playerName: 'Ada',
        answerTypeIndex: short.answerTypes[0].index,
      });
    expect(deriveGame(short, setup, [buzz(1)]).phase.kind).toBe('tossup');
    expect(deriveGame(short, setup, [buzz(1), buzz(2)]).phase.kind).not.toBe('tossup');
  });
});

describe('on the screen', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());
  const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));

  it('plays through a part, and offers each break when it is due', async () => {
    const made = define(masonic);
    let events: readonly ScoreEvent[] = [];
    render(
      <ScorerHost
        gameKey="parts"
        format={made.scorekeeperFormat}
        leftTeam={made.left}
        rightTeam={made.right}
        tournamentName="Winter Classic"
        roundName="Round 2"
        procedure={made.procedure}
        connection={RoomConnectionState.Connected}
        onDownload={() => undefined}
        onSubmit={vi.fn(async () => ({ ok: true as const, message: 'Sent' }))}
        onEventsChanged={(all: readonly ScoreEvent[]) => {
          events = all;
        }}
      />,
    );
    press('No buzz');
    expect(screen.queryByText(/time for/i)).toBeNull();
    press('No buzz');
    expect(screen.getByText(/time for a break/i)).toBeTruthy();
    expect(screen.getByText('Which team goes first?')).toBeTruthy();
    press('Riverton');
    press('Riverton, 2 right, 20 points');
    press('Greenwood, 1 right, 10 points');
    press('Greenwood, 3 right, 30 points');
    expect(screen.getByText(/time for halftime/i)).toBeTruthy();
    expect(events.filter((e) => e.type === 'part-turn')).toMatchObject([
      { team: 'right', right: 2, rebound: 1 },
      { team: 'left', right: 3 },
    ]);
    // The room never took the first break, so the second one says so and is not offered again.
    press('Start halftime');
    expect(events.slice(-2)).toMatchObject([
      { type: 'procedure-exception', allowance: 'skip-break' },
      { type: 'half-break', lastQuestion: 2 },
    ]);
    press(/score confirmed/i);
    expect(screen.queryByText(/time for/i)).toBeNull();
  });
});

describe('correcting the rules of a game played in parts', () => {
  const played = () => define(masonic).scorekeeperFormat;
  /** What the rules form would propose, which has no fields for parts. */
  const throughForm = (change: (input: ReturnType<typeof advancedFromFormat>) => void) => {
    const input = advancedFromFormat(played());
    change(input);
    const made = advancedScorekeeperFormat(input);
    if (!made) throw new Error('the form accepts these rules');
    return made;
  };
  const scored = [dead(1), dead(2), turn(3, 0, 'left', 2)];

  it('keeps the parts, before and after one has been scored', () => {
    const proposed = throughForm((input) => {
      input.overtimeQuestionCount = 3;
    });
    for (const events of [[], scored]) {
      const made = correctFormat(played(), proposed, events, setup);
      expect(made.ok && made.format.plan).toEqual(played().plan);
    }
  });

  it('does not change the number of tossups, which the parts decide', () => {
    const proposed = throughForm((input) => {
      input.tossupCount = 6;
      input.maximumTossupCount = undefined;
    });
    expect(correctFormat(played(), proposed, [], setup)).toMatchObject({ ok: false });
  });
});
