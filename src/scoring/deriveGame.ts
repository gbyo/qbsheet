/**
 * The whole game, computed from the events that produced it.
 *
 * Nothing here is stored anywhere. Score, tossups heard, answer counts, bonuses heard, whose turn it
 * is, whether the game is over — all of it is recomputed from the event list every time. That is
 * what makes undo "drop the last event" and an edit to question 6 "replace one event", instead of
 * arithmetic somebody has to get right while a room waits.
 *
 * Pure and free of React and of YellowFruit's object graph on purpose: it runs in the room bundle,
 * and it is the thing worth testing exhaustively.
 *
 * # What decides the shape of a game
 *
 * Everything is read from `IScorekeeperFormat`, which is `ScoringRules` restated. There is no
 * mention of NAQT or ACF anywhere below, and no ten-point tossup: a format with 7-point tossups,
 * two negs, four-part bonuses and lightning rounds runs through exactly the same code as mACF.
 */
import { LeftOrRight } from './types';
import { IScorekeeperAnswerType, IScorekeeperFormat } from './ScorekeeperFormat';
import {
  bonusEventPoints,
  IBonusEvent,
  IBeginOvertimeEvent,
  IBeginSuddenDeathEvent,
  IBonusPartResult,
  IEndRegulationEvent,
  IRosterAddEvent,
  ISubstitutionEvent,
  otherTeam,
  ProcedureAllowance,
  ProcedureAuthority,
  ProtestStatus,
  ProtestSubject,
  ScoreEvent,
  usesTossupOpportunity,
} from './ScoreEvents';
import {
  planPosition,
  tossupHasBonus,
  turnPartsDone,
  turnPoints,
  turnProblem,
  type ITurnsPart,
} from './GamePlan';
import { extraOvertimeTossups, extraRegulationTossups } from './ProcedureExceptions';

/** One team as the game began. */
export interface ITeamSetup {
  name: string;
  /** Everyone available, bench included. */
  players: string[];
  /**
   * Who started.
   *
   * Absent means nobody has said, which is only safe when the roster is no larger than the format
   * allows active at once — then the whole roster starts and there is nothing to choose. A bigger
   * roster with no lineup is a question the room has to answer before the first tossup; see
   * `teamsNeedingStartingLineup`.
   */
  startingLineup?: string[];
}

export interface IGameSetup {
  left: ITeamSetup;
  right: ITeamSetup;
}

/** What the interface should be asking for. Derived, never chosen by the scorekeeper. */
export type ScoringPhase =
  | { kind: 'lineup'; teams: LeftOrRight[] }
  | { kind: 'tossup'; questionNumber: number; period: GamePeriod; eligibleTeams: LeftOrRight[] }
  | { kind: 'bonus'; questionNumber: number; period: GamePeriod; team: LeftOrRight }
  | {
      kind: 'turn';
      /** Position in the plan's parts. */
      part: number;
      turn: number;
      /** Whose turn it is. Nobody knows before the first turn of a part. */
      team?: LeftOrRight;
      /** The tossup that comes next. */
      questionNumber: number;
    }
  | { kind: 'score-check'; afterQuestion: number }
  | { kind: 'checkpoint'; checkpoint: 'overtime' | 'sudden-death'; afterQuestion: number }
  | { kind: 'timeout'; questionNumber: number; team: LeftOrRight }
  | { kind: 'complete'; reason: 'regulation' | 'overtime' | 'forfeit' | 'short' };

export type GamePeriod = 'regulation' | 'overtime';

export interface IDerivedBuzz {
  team: LeftOrRight;
  playerName: string;
  answerType: IScorekeeperAnswerType;
}

/** A team that answered and got nothing, without being penalized. Carries no statistic. */
export interface IDerivedNoPenalty {
  team: LeftOrRight;
  playerName?: string;
}

export interface IDerivedQuestion {
  questionNumber: number;
  period: GamePeriod;
  buzzes: IDerivedBuzz[];
  /** Teams that used their chance at this tossup for nothing, per `ITossupNoPenaltyEvent`. */
  noPenalty: IDerivedNoPenalty[];
  /** Historical marker: the moderator resumed reading after an interruption. */
  readingResumed: boolean;
  /** Historical marker: the moderator reached the end of the question. */
  readout: boolean;
  /** Recorded as a no-conversion tossup. */
  dead: boolean;
  /**
   * Points from the bonus, as [controlling team, opponent on bouncebacks].
   *
   * `parts` is present only when the scorekeeper actually collected the bonus part by part, which
   * the fast path deliberately does not. A total is not a lossy version of parts and parts are not
   * an enriched version of a total; they are two different things the scorer was told.
   */
  bonus?: {
    team: LeftOrRight;
    controlledPoints: number;
    bouncebackPoints: number;
    parts?: IBonusPartResult[];
  };
  /**
   * The tossup is over: converted, gone dead, or refused by both teams. A cycle can be resolved and
   * still be waiting on its bonus.
   */
  resolved: boolean;
  /** Still owes a bonus before the game can move on. */
  awaitingBonus: boolean;
  /** The lineup that heard this tossup, frozen at its effective personnel boundary. */
  activePlayers: Record<LeftOrRight, string[]>;
  /** The score as it stood once this cycle was complete. What the rail shows after each question. */
  scoreAfter: Record<LeftOrRight, number>;
  /** Protests recorded against this question and not yet resolved. */
  openProtests: number;
  /** This cycle is a replacement for one that was voided. */
  replaced: boolean;
}

export interface IDerivedPlayer {
  name: string;
  tossupsHeard: number;
  /** Buzzes by answer-type index. Absent keys mean none. */
  answerCounts: Map<number, number>;
  points: number;
}

export interface IDerivedTeam {
  name: string;
  /** Everything: tossups, bonuses, bouncebacks received, lightning, adjustments. */
  points: number;
  tossupPoints: number;
  bonusPoints: number;
  bonusBouncebackPoints: number;
  lightningPoints: number;
  /** The same points for each part that is not tossups. Parts with the same name are together. */
  parts: { name: string; points: number }[];
  adjustmentPoints: number;
  /** Tossups this team converted and therefore heard a bonus on, per `MatchTeam.getBonusesHeard`. */
  bonusesHeard: number;
  players: IDerivedPlayer[];
  activePlayers: string[];
  forfeited: boolean;
  /** Overtime buzz counts by answer-type index, which is all the Match model keeps. */
  overtimeBuzzes: Map<number, number>;
}

/** One team's turn in a part that is not tossups. */
export interface IDerivedTurn {
  eventId: string;
  /** Position in the plan's parts. */
  part: number;
  turn: number;
  name: string;
  team: LeftOrRight;
  right: number;
  rebound: number;
  points: Record<LeftOrRight, number>;
  /** The tossup that comes after it. */
  questionNumber: number;
}

/** A protest as the room and tournament control both need to see it. */
export interface IDerivedProtest {
  eventId: string;
  questionNumber: number;
  team: LeftOrRight;
  teamName: string;
  subject: ProtestSubject;
  description: string;
  status: ProtestStatus;
  resolution?: string;
}

/** A question that was thrown out and replaced. */
export interface IDerivedVoid {
  eventId: string;
  questionNumber: number;
  scope: 'tossup' | 'bonus';
  reason: string;
}

/** An authorized departure from the configured procedure, as the room recorded it. */
export interface IDerivedProcedureException {
  eventId: string;
  questionNumber: number;
  allowance: ProcedureAllowance;
  authority: ProcedureAuthority;
  reason: string;
  team?: LeftOrRight;
  teamName?: string;
  playerName?: string;
}

export interface IDerivedGame {
  left: IDerivedTeam;
  right: IDerivedTeam;
  questions: IDerivedQuestion[];
  /** In the order they were played. */
  turns: IDerivedTurn[];
  /** Parts of questions for one team that have finished since the last tossup. */
  turnPartsDone: number;
  phase: ScoringPhase;
  /** Cycles that were actually read, including overtime. Becomes `Match.tossupsRead`. */
  tossupsRead: number;
  overtimeTossupsRead: number;
  /** True once regulation is behind us, whether or not overtime has been played. */
  regulationComplete: boolean;
  /**
   * The last tossup that counted as regulation, once that is settled.
   *
   * Infinite for a timed game whose clock has not been stopped, because there is no way to know yet.
   */
  regulationBoundary: number;
  notes: { questionNumber: number; text: string; flagged: boolean }[];
  /** Engine-level personnel invariants that must be corrected before submission. */
  personnelProblems: { eventId: string; questionNumber: number; message: string }[];
  /**
   * Events the model cannot represent, kept out of the totals and reported rather than applied.
   *
   * The guard in front of the UI is what stops these being recorded in the first place. This is the
   * backstop for an event list that arrived some other way — a recovery file, a corrected question,
   * a build of the room from before the guard existed.
   */
  integrityProblems: { eventId: string; questionNumber: number; message: string }[];
  /** Timeouts each team has taken. */
  timeouts: Record<LeftOrRight, number>;
  /** The timeout that currently owns the game, if a timeout-start lacks a matching resume. */
  activeTimeout?: { team: LeftOrRight; questionNumber: number; startedAt?: number };
  /** True after the scorekeeper has crossed the regulation checkpoint. */
  overtimeStarted: boolean;
  /** True after the initial overtime checkpoint has opened sudden death. */
  suddenDeathStarted: boolean;
  protests: IDerivedProtest[];
  voids: IDerivedVoid[];
  /** Half breaks, in order, by the last question of the half each one ended. */
  halfBreaks: number[];
  /** A break is on and the score has not been agreed yet. */
  awaitingScoreCheck: boolean;
  /** Set when the scorekeeper deliberately stopped the game short. */
  endedEarly?: { reason: string; tossupsRead: number };
  /** Sides that still have to name a starting lineup before anything can be scored. */
  needsStartingLineup: LeftOrRight[];
  /** Authorized departures from the configured procedure, in the order they were recorded. */
  procedureExceptions: IDerivedProcedureException[];
  /**
   * Overtime was played, and the regulation result on the scoresheet does not call for it.
   *
   * Almost always the aftermath of a correction: a protest is upheld, question 6 changes hands, and
   * the tie that sent the room into overtime is not there any more. The room is told rather than
   * corrected — the tossups really were played, and whether they count is a ruling somebody has to
   * make — and an explicit overtime continuation silences it, because then somebody already has.
   */
  overtimeUnnecessary: boolean;
  /** Tossups in the initial overtime period, including any authorized continuation. */
  overtimeMinimumQuestionCount: number;
}

function emptyPlayer(name: string): IDerivedPlayer {
  return { name, tossupsHeard: 0, answerCounts: new Map(), points: 0 };
}

/**
 * Who starts.
 *
 * When the roster fits inside the format's cap there is nothing to decide and everyone plays. When
 * it doesn't, this still returns the first few — the screen has to show something — but the game is
 * simultaneously reported as needing a lineup, and the guard refuses to score until one is given.
 * Quietly starting the first four names in registration order is how a player ends up with a game's
 * worth of tossups heard that they spent on the bench.
 */
export function startingLineup(team: ITeamSetup, maximumActive: number): string[] {
  if (team.startingLineup) return team.startingLineup.slice(0, maximumActive);
  return team.players.slice(0, maximumActive);
}

/**
 * Sides whose starting lineup is a guess rather than a decision.
 *
 * A roster no bigger than the cap is not a guess. Neither is one the caller supplied a lineup for,
 * nor one where the scorekeeper has already set a lineup for the first tossup.
 */
export function teamsNeedingStartingLineup(
  format: IScorekeeperFormat,
  setup: IGameSetup,
  events: ScoreEvent[],
): LeftOrRight[] {
  return (['left', 'right'] as LeftOrRight[]).filter((side) => {
    const team = setup[side];
    if (team.startingLineup && team.startingLineup.length > 0) return false;
    if (
      events.some(
        (event) => event.type === 'substitution' && event.team === side && event.questionNumber <= 1,
      )
    ) {
      return false;
    }
    return (
      team.startingLineup !== undefined ||
      team.players.length === 0 ||
      team.players.length > format.players.maximumActive
    );
  });
}

/**
 * Does converting this tossup earn a bonus?
 *
 * Three things have to hold, and the last is the one that is easy to forget: a format can use
 * bonuses in regulation and not in overtime, which is what `overtimeIncludesBonuses` is for.
 *
 * Exported because it is the only copy. The scoresheet validator and the correction editor both used
 * to restate these three clauses inline, which is how the editor came to offer an Add bonus button
 * for a conversion the validator would then refuse at Save: two statements of one rule, and only one
 * of them consulted before the button was drawn. Everything that needs to know whether a bonus
 * follows a conversion asks this.
 */
export function bonusFollows(
  format: IScorekeeperFormat,
  answerType: IScorekeeperAnswerType,
  period: GamePeriod,
  questionNumber: number,
): boolean {
  if (!format.bonus.enabled) return false;
  if (!answerType.awardsBonus) return false;
  return period === 'overtime'
    ? format.overtime.includesBonuses
    : tossupHasBonus(format.plan, questionNumber);
}

/** Whether the effective replacement history has started this tossup. Legacy markers still count. */
function effectiveCycleHasBegun(events: ScoreEvent[], questionNumber: number): boolean {
  let tossupBegun = false;
  let bonusBegun = false;
  for (const event of events) {
    if (event.questionNumber !== questionNumber) continue;
    if (event.type === 'question-void') {
      if (event.scope === 'tossup') {
        tossupBegun = false;
        bonusBegun = false;
      } else bonusBegun = false;
      continue;
    }
    if (
      event.type === 'tossup-buzz' ||
      event.type === 'tossup-no-penalty' ||
      event.type === 'tossup-reading-resumed' ||
      event.type === 'tossup-readout' ||
      event.type === 'tossup-dead'
    ) {
      tossupBegun = true;
    } else if (event.type === 'bonus') bonusBegun = true;
  }
  return tossupBegun || bonusBegun;
}

/**
 * Which period a cycle belongs to.
 *
 * Regulation is the first `tossupCount` cycles for an untimed format. A timed one runs until the
 * moderator calls time, so the boundary is whatever the `end-regulation` event names as the last
 * regulation question — there is no duration in the model to compute it from.
 *
 * `lastRegulationQuestion` is the authority; `questionNumber` is only consulted for events recorded
 * before that field existed, and reproduces the old off-by-one for them rather than silently moving
 * a boundary somebody already played through.
 */
function periodBoundary(format: IScorekeeperFormat, events: ScoreEvent[]): number {
  // An authorized extra tossup lengthens regulation rather than being smuggled in as overtime. The
  // guard refuses to grant one once overtime has been played, so this can never reclassify a tossup
  // the room has already played; see `ProcedureExceptions`.
  const extra = extraRegulationTossups(events);
  const called = events.find((event): event is IEndRegulationEvent => event.type === 'end-regulation');
  if (called) return (called.lastRegulationQuestion ?? called.questionNumber) + extra;
  if (format.regulation.timed) return Number.POSITIVE_INFINITY;
  return format.regulation.tossupCount + extra;
}

/**
 * Is the next overtime tossup sudden death — decided the moment it is scored?
 *
 * True once the minimum has been played out, which is what the room should be telling a scorekeeper
 * so they know the round is about to end.
 *
 * @param extraOvertimeTossups tossups an authorized continuation added to the format's minimum. The
 * engine derives this from the history (see `ProcedureExceptions`); a caller with only a format in
 * hand omits it and gets the format's own answer, which is what this always returned.
 */
export function overtimeIsSuddenDeath(
  format: IScorekeeperFormat,
  overtimeCyclesPlayed: number,
  extraOvertimeTossups = 0,
): boolean {
  return overtimeCyclesPlayed + 1 >= Math.max(1, format.overtime.minimumQuestionCount) + extraOvertimeTossups;
}

/**
 * Rebuild a game from its events.
 *
 * @param format the tournament's rules, restated
 * @param setup who is playing
 * @param events everything the scorekeeper recorded, in the order they recorded it
 */
export default function deriveGame(
  format: IScorekeeperFormat,
  setup: IGameSetup,
  events: ScoreEvent[],
): IDerivedGame {
  const { answerTypes } = format;
  const byIndex = (index: number): IScorekeeperAnswerType | undefined => answerTypes[index];

  const teams: Record<LeftOrRight, IDerivedTeam> = {
    left: {
      name: setup.left.name,
      points: 0,
      tossupPoints: 0,
      bonusPoints: 0,
      bonusBouncebackPoints: 0,
      lightningPoints: 0,
      parts: [],
      adjustmentPoints: 0,
      bonusesHeard: 0,
      players: setup.left.players.map(emptyPlayer),
      activePlayers: startingLineup(setup.left, format.players.maximumActive),
      forfeited: false,
      overtimeBuzzes: new Map(),
    },
    right: {
      name: setup.right.name,
      points: 0,
      tossupPoints: 0,
      bonusPoints: 0,
      bonusBouncebackPoints: 0,
      lightningPoints: 0,
      parts: [],
      adjustmentPoints: 0,
      bonusesHeard: 0,
      players: setup.right.players.map(emptyPlayer),
      activePlayers: startingLineup(setup.right, format.players.maximumActive),
      forfeited: false,
      overtimeBuzzes: new Map(),
    },
  };

  /** A player who buzzes without being on the roster is still a player; don't lose their points. */
  const playerRecord = (side: LeftOrRight, name: string): IDerivedPlayer => {
    const existing = teams[side].players.find((player) => player.name === name);
    if (existing) return existing;
    const created = emptyPlayer(name);
    teams[side].players.push(created);
    return created;
  };

  const notes: IDerivedGame['notes'] = [];
  const personnelProblems: IDerivedGame['personnelProblems'] = [];
  const integrityProblems: IDerivedGame['integrityProblems'] = [];
  const protests: IDerivedProtest[] = [];
  const voids: IDerivedVoid[] = [];
  const procedureExceptions: IDerivedProcedureException[] = [];
  const halfBreaks: number[] = [];
  const timeouts: Record<LeftOrRight, number> = { left: 0, right: 0 };
  let activeTimeout: IDerivedGame['activeTimeout'];
  const overtimeStartedByEvent = events.some(
    (event): event is IBeginOvertimeEvent => event.type === 'begin-overtime',
  );
  const suddenDeathStartedByEvent = events.some(
    (event): event is IBeginSuddenDeathEvent => event.type === 'begin-sudden-death',
  );
  const lightningByTeam = new Map<LeftOrRight, number>();
  /** Lightning and adjustments by the cycle they were recorded at, for the running score. */
  const lightningAt: { questionNumber: number; team: LeftOrRight; points: number }[] = [];
  const adjustmentAt: { questionNumber: number; team: LeftOrRight; points: number }[] = [];
  const turns: IDerivedTurn[] = [];
  const turnsScored = new Set<string>();
  const replacedCycles = new Set<number>();
  let awaitingScoreCheck = false;
  let endedEarly: IDerivedGame['endedEarly'];

  // Only scoring activity creates a tossup cycle. Personnel events can point at the next boundary,
  // but that must not make a future unresolved question appear on the scoresheet.
  const cycleNumbers = new Set<number>();
  const eventsByCycle = new Map<number, ScoreEvent[]>();
  // A type predicate rather than a bare boolean, so the branches below narrow to the two events
  // this actually holds instead of the whole union.
  const personnelEvents = events
    .filter(
      (event): event is ISubstitutionEvent | IRosterAddEvent =>
        event.type === 'substitution' || event.type === 'roster-add',
    )
    .sort(
      (left, right) =>
        left.questionNumber - right.questionNumber || events.indexOf(left) - events.indexOf(right),
    );
  // A roster addition makes the player available locally immediately. Its question number is only
  // the earliest lineup boundary at which that player may become active.
  for (const event of personnelEvents) {
    if (event.type === 'roster-add') playerRecord(event.team, event.playerName);
  }
  for (const event of events) {
    if (event.type === 'note') {
      notes.push({ questionNumber: event.questionNumber, text: event.text, flagged: event.flagged === true });
      continue;
    }
    if (event.type === 'lightning') {
      // Last one wins: YellowFruit keeps a single lightning total per team, so a second entry is a
      // correction of the first rather than something to add to it.
      lightningByTeam.set(event.team, event.points);
      lightningAt.push({ questionNumber: event.questionNumber, team: event.team, points: event.points });
      continue;
    }
    if (event.type === 'part-turn') {
      const part = format.plan?.parts[event.part];
      const scored = `${event.part}:${event.turn}`;
      if (
        part?.kind !== 'turns' ||
        event.turn >= part.each * 2 ||
        turnsScored.has(scored) ||
        turnProblem(part, event.right, event.rebound)
      ) {
        integrityProblems.push({
          eventId: event.id,
          questionNumber: event.questionNumber,
          message: `A turn before Tossup ${event.questionNumber} cannot be counted. Remove it, then score it again.`,
        });
        continue;
      }
      turnsScored.add(scored);
      const [own, other] = turnPoints(part, event.right, event.rebound);
      turns.push({
        eventId: event.id,
        part: event.part,
        turn: event.turn,
        name: part.name,
        team: event.team,
        right: event.right,
        rebound: event.rebound ?? 0,
        points: { left: event.team === 'left' ? own : other, right: event.team === 'left' ? other : own },
        questionNumber: event.questionNumber,
      });
      continue;
    }
    if (event.type === 'forfeit') {
      for (const side of event.teams) teams[side].forfeited = true;
      continue;
    }
    if (event.type === 'adjustment') {
      teams[event.team].adjustmentPoints += event.points;
      adjustmentAt.push({ questionNumber: event.questionNumber, team: event.team, points: event.points });
      continue;
    }
    if (event.type === 'timeout') {
      timeouts[event.team] += 1;
      continue;
    }
    if (event.type === 'timeout-start') {
      timeouts[event.team] += 1;
      activeTimeout = { team: event.team, questionNumber: event.questionNumber, startedAt: event.startedAt };
      continue;
    }
    if (event.type === 'timeout-resume') {
      activeTimeout = undefined;
      continue;
    }
    if (event.type === 'protest') {
      protests.push({
        eventId: event.id,
        questionNumber: event.questionNumber,
        team: event.team,
        teamName: teams[event.team].name,
        subject: event.subject,
        description: event.description,
        status: event.status,
        resolution: event.resolution,
      });
      continue;
    }
    if (event.type === 'procedure-exception') {
      procedureExceptions.push({
        eventId: event.id,
        questionNumber: event.questionNumber,
        allowance: event.allowance,
        authority: event.authority,
        reason: event.reason,
        ...(event.team ? { team: event.team, teamName: teams[event.team].name } : {}),
        ...(event.playerName ? { playerName: event.playerName } : {}),
      });
      continue;
    }
    if (event.type === 'half-break') {
      halfBreaks.push(event.lastQuestion);
      awaitingScoreCheck = true;
      continue;
    }
    if (event.type === 'half-resume') {
      awaitingScoreCheck = false;
      continue;
    }
    if (event.type === 'end-game-early') {
      endedEarly = { reason: event.reason, tossupsRead: event.tossupsRead };
      continue;
    }
    if (event.type === 'question-void') {
      // Everything recorded for this cycle before the void is gone; everything after it belongs to
      // the replacement. Order matters, which is why this happens here rather than in a filter.
      voids.push({
        eventId: event.id,
        questionNumber: event.questionNumber,
        scope: event.scope,
        reason: event.reason,
      });
      replacedCycles.add(event.questionNumber);
      const existing = eventsByCycle.get(event.questionNumber) ?? [];
      const kept = event.scope === 'bonus' ? existing.filter((earlier) => earlier.type !== 'bonus') : [];
      eventsByCycle.set(event.questionNumber, kept);
      // A wholly voided cycle stops existing until something is scored on the replacement, so it
      // neither appears on the scoresheet nor charges anybody a second tossup heard.
      if (kept.length === 0) cycleNumbers.delete(event.questionNumber);
      continue;
    }
    if (
      event.type === 'end-regulation' ||
      event.type === 'substitution' ||
      event.type === 'roster-add' ||
      event.type === 'begin-overtime' ||
      event.type === 'begin-sudden-death'
    )
      continue;

    cycleNumbers.add(event.questionNumber);
    const list = eventsByCycle.get(event.questionNumber) ?? [];
    list.push(event);
    eventsByCycle.set(event.questionNumber, list);
  }

  let boundary = periodBoundary(format, events);
  const orderedCycles = Array.from(cycleNumbers).sort((a, b) => a - b);
  turns.sort((a, b) => a.part - b.part || a.turn - b.turn);
  /** The game ended before its last tossup, by points or by bonuses. */
  let cut = false;
  let bonusesRead = 0;
  const passed = (score: Record<LeftOrRight, number>) =>
    format.plan?.endsAbove !== undefined && Math.max(score.left, score.right) > format.plan.endsAbove;

  const questions: IDerivedQuestion[] = [];
  let overtimeCyclesPlayed = 0;
  const appliedPersonnel = new Set<string>();
  /** Cycle-derived points so far, so each question can carry the score as it stood after it. */
  const running: Record<LeftOrRight, number> = { left: 0, right: 0 };

  const applyPersonnelThrough = (questionNumber: number) => {
    for (const event of personnelEvents) {
      if (appliedPersonnel.has(event.id) || event.questionNumber > questionNumber) continue;
      appliedPersonnel.add(event.id);
      if (event.type === 'substitution') {
        teams[event.team].activePlayers = event.activePlayers.slice();
        for (const name of event.activePlayers) playerRecord(event.team, name);
      }
    }
  };

  for (const questionNumber of orderedCycles) {
    const cycleEvents = eventsByCycle.get(questionNumber) ?? [];
    const period: GamePeriod = questionNumber > boundary ? 'overtime' : 'regulation';

    applyPersonnelThrough(questionNumber);
    const activePlayers: Record<LeftOrRight, string[]> = {
      left: teams.left.activePlayers.slice(),
      right: teams.right.activePlayers.slice(),
    };

    const buzzes: IDerivedBuzz[] = [];
    const noPenalty: IDerivedNoPenalty[] = [];
    let readingResumed = false;
    let readout = false;
    /**
     * Which sides have already spent their chance at this tossup.
     *
     * `MatchQuestion.getPoints` finds a team's buzz with `find`, so a second one has nowhere to go
     * in the model YellowFruit and QBJ share. Adding its points anyway — which is what a naive walk
     * over the events does — produces a score no importer can reproduce. The guard in front of the
     * UI stops it being recorded; this is what stops it counting if it gets in another way.
     */
    const spent = new Set<LeftOrRight>();
    for (const event of cycleEvents) {
      if (event.type === 'tossup-reading-resumed') {
        readingResumed = true;
        continue;
      }
      if (event.type === 'tossup-readout') {
        readout = true;
        continue;
      }
      if (!usesTossupOpportunity(event)) continue;
      if (spent.has(event.team)) {
        integrityProblems.push({
          eventId: event.id,
          questionNumber,
          message: `${
            teams[event.team].name
          } has two answers recorded on Tossup ${questionNumber}. Only the first counts; remove the other.`,
        });
        continue;
      }
      const priorAttempt = spent.size > 0;

      if (event.type === 'tossup-no-penalty') {
        spent.add(event.team);
        noPenalty.push({ team: event.team, playerName: event.playerName });
        continue;
      }
      const answerType = byIndex(event.answerTypeIndex);
      // An event referencing an answer type the format no longer has is not something to guess at.
      if (!answerType) continue;
      /*
       * A legacy reading-resumed event is descriptive only. It cannot reopen the negative ruling
       * after either team has already spent its tossup opportunity. Keep malformed/recovered event
       * histories from scoring that impossible second neg, just as the duplicate-team guard above
       * keeps an unrepresentable second answer from changing the derived game.
       */
      if (answerType.isNeg && priorAttempt) {
        integrityProblems.push({
          eventId: event.id,
          questionNumber,
          message: `${teams[event.team].name} has a neg after another team attempted Tossup ${questionNumber}.`,
        });
        continue;
      }
      spent.add(event.team);
      if (!activePlayers[event.team].includes(event.playerName)) {
        personnelProblems.push({
          eventId: event.id,
          questionNumber,
          message: `${event.playerName} was not active for ${
            teams[event.team].name
          } on Tossup ${questionNumber}. Correct the lineup first.`,
        });
      }
      buzzes.push({ team: event.team, playerName: event.playerName, answerType });
    }

    const dead = cycleEvents.some((event) => event.type === 'tossup-dead');
    const converted = buzzes.find((buzz) => buzz.answerType.value > 0);
    // Both teams having had their say ends the tossup as surely as a conversion does: the model
    // allows one answer per team per question, so there is nobody left to ask. A zero-point wrong
    // answer spends a team's chance exactly as a buzz does, which is the whole reason it exists.
    const resolved = dead || !!converted || spent.size === 2;

    const bonusEvent = cycleEvents.find((event): event is IBonusEvent => event.type === 'bonus');
    const bonusExpected = !!converted && bonusFollows(format, converted.answerType, period, questionNumber);
    const awaitingBonus = bonusExpected && !bonusEvent;

    // Tossups heard. Every active player on both teams heard a tossup that was read, whoever got it.
    if (resolved) {
      for (const side of ['left', 'right'] as LeftOrRight[]) {
        for (const name of activePlayers[side]) playerRecord(side, name).tossupsHeard += 1;
      }
      if (period === 'overtime') overtimeCyclesPlayed += 1;
    }

    for (const buzz of buzzes) {
      const record = playerRecord(buzz.team, buzz.playerName);
      record.answerCounts.set(
        buzz.answerType.index,
        (record.answerCounts.get(buzz.answerType.index) ?? 0) + 1,
      );
      record.points += buzz.answerType.value;
      teams[buzz.team].tossupPoints += buzz.answerType.value;
      running[buzz.team] += buzz.answerType.value;
      if (period === 'overtime') {
        const counts = teams[buzz.team].overtimeBuzzes;
        counts.set(buzz.answerType.index, (counts.get(buzz.answerType.index) ?? 0) + 1);
      }
    }

    // A zero-point wrong answer is not a buzz in anybody's statistics. The player is named on the
    // scoresheet and nowhere else, which is the point of the event.
    for (const missed of noPenalty) {
      if (missed.playerName) playerRecord(missed.team, missed.playerName);
    }

    // Bonuses heard follows MatchTeam.getBonusesHeard: a team hears a bonus for each tossup it
    // converted, minus overtime ones when the format doesn't play bonuses there.
    if (bonusExpected && converted) teams[converted.team].bonusesHeard += 1;

    let bonus: IDerivedQuestion['bonus'];
    if (bonusEvent) {
      const [controlled, bounceback] = bonusEventPoints(bonusEvent);
      bonus = {
        team: bonusEvent.team,
        controlledPoints: controlled,
        bouncebackPoints: bounceback,
        parts: bonusEvent.parts?.map((part) => ({ ...part })),
      };
      teams[bonusEvent.team].bonusPoints += controlled;
      teams[otherTeam(bonusEvent.team)].bonusBouncebackPoints += bounceback;
      running[bonusEvent.team] += controlled;
      running[otherTeam(bonusEvent.team)] += bounceback;
    }

    // The score as it stood after this question, which is what the rail shows. Lightning and manual
    // adjustments are folded in at the cycle they were recorded against so the column always agrees
    // with the header once everything is in.
    const scoreAfter: Record<LeftOrRight, number> = { left: running.left, right: running.right };
    for (const entry of adjustmentAt) {
      if (entry.questionNumber <= questionNumber) scoreAfter[entry.team] += entry.points;
    }
    for (const side of ['left', 'right'] as LeftOrRight[]) {
      const applicable = lightningAt.filter(
        (entry) => entry.team === side && entry.questionNumber <= questionNumber,
      );
      if (applicable.length > 0) scoreAfter[side] += applicable[applicable.length - 1].points;
      for (const turn of turns)
        if (turn.questionNumber <= questionNumber) scoreAfter[side] += turn.points[side];
    }

    if (period === 'regulation' && resolved && !awaitingBonus) {
      if (bonusExpected) bonusesRead += 1;
      if (
        passed(scoreAfter) ||
        (format.plan?.bonusLimit !== undefined && bonusesRead >= format.plan.bonusLimit)
      ) {
        boundary = questionNumber;
        cut = true;
      }
    }

    questions.push({
      questionNumber,
      period,
      buzzes,
      noPenalty,
      readingResumed,
      readout,
      dead,
      bonus,
      resolved,
      awaitingBonus,
      activePlayers,
      scoreAfter,
      openProtests: protests.filter(
        (protest) => protest.questionNumber === questionNumber && protest.status === 'open',
      ).length,
      replaced: replacedCycles.has(questionNumber),
    });
  }

  // Old recovery payloads have no explicit checkpoint events. Once they contain an OT question,
  // infer that the first checkpoint was already crossed so loading them does not strand the game.
  const overtimeStarted =
    overtimeStartedByEvent || questions.some((question) => question.period === 'overtime');

  for (const [side, points] of lightningByTeam) teams[side].lightningPoints = points;
  for (const side of ['left', 'right'] as LeftOrRight[]) {
    const { parts } = teams[side];
    for (const part of format.plan?.parts ?? []) {
      if (part.kind === 'turns' && !parts.some((entry) => entry.name === part.name))
        parts.push({ name: part.name, points: 0 });
    }
    for (const turn of turns) {
      const entry = parts.find((candidate) => candidate.name === turn.name);
      if (entry) entry.points += turn.points[side];
      teams[side].lightningPoints += turn.points[side];
    }
  }

  for (const side of ['left', 'right'] as LeftOrRight[]) {
    const team = teams[side];
    team.points =
      team.tossupPoints +
      team.bonusPoints +
      team.bonusBouncebackPoints +
      team.lightningPoints +
      team.adjustmentPoints;
  }

  const heardCycles = questions.filter((question) => question.resolved);
  const tossupsRead = heardCycles.length;
  const overtimeTossupsRead = heardCycles.filter((question) => question.period === 'overtime').length;
  const regulationCyclesPlayed = heardCycles.filter((question) => question.period === 'regulation').length;

  /*
   * Regulation is over.
   *
   * An untimed round ends on a count, which an authorized extra tossup raises — the extension is
   * already in `boundary`, so comparing against it is the whole implementation and the allowance
   * stops applying the moment the extra tossup has been played.
   *
   * A timed one ends when the moderator says so, and that is where it stays: the extra clause is
   * guarded on there actually being an extension, because `lastRegulationQuestion` is absent on
   * histories recorded before that field existed and their fallback can name a tossup nobody played.
   */
  const extraRegulation = extraRegulationTossups(events);
  const missingTurn = (part: number): number | undefined => {
    const count = (format.plan!.parts[part] as ITurnsPart).each * 2;
    for (let turn = 0; turn < count; turn += 1) if (!turnsScored.has(`${part}:${turn}`)) return turn;
    return undefined;
  };
  if (!cut && !overtimeStarted && passed({ left: teams.left.points, right: teams.right.points })) {
    boundary = regulationCyclesPlayed;
    cut = true;
  }
  const position = cut
    ? { kind: 'done' as const }
    : planPosition(format.plan, regulationCyclesPlayed, missingTurn);
  const regulationComplete = format.regulation.timed
    ? cut ||
      (events.some((event) => event.type === 'end-regulation') &&
        (extraRegulation === 0 || (questions.at(-1)?.questionNumber ?? 0) >= boundary))
    : regulationCyclesPlayed >= boundary && position.kind === 'done';

  const needsStartingLineup = teamsNeedingStartingLineup(format, setup, events);

  // An authorized continuation lengthens the initial overtime period rather than inventing a phase.
  const overtimeMinimumQuestionCount =
    Math.max(1, format.overtime.minimumQuestionCount) + extraOvertimeTossups(events);

  const firstTo = format.plan?.overtimeFirstTo;
  const suddenDeathStarted =
    firstTo === undefined &&
    (suddenDeathStartedByEvent || (overtimeStarted && overtimeCyclesPlayed > overtimeMinimumQuestionCount));

  let turnNext: Extract<ScoringPhase, { kind: 'turn' }> | undefined;
  if (position.kind === 'turns') {
    // The teams take turns, so any turn of the part says whose this one is.
    const known = turns.find((turn) => turn.part === position.part);
    const same = known && known.turn % 2 === position.turn % 2;
    const team = known && (same ? known.team : otherTeam(known.team));
    turnNext = {
      kind: 'turn',
      part: position.part,
      turn: position.turn,
      ...(team ? { team } : {}),
      questionNumber: (questions.at(-1)?.questionNumber ?? 0) + 1,
    };
  }

  const phase = derivePhase({
    turnNext,
    overtimeWon:
      firstTo === undefined
        ? undefined
        : (['left', 'right'] as LeftOrRight[]).some(
            (side) =>
              questions.filter(
                (question) =>
                  question.period === 'overtime' &&
                  question.buzzes.some((buzz) => buzz.team === side && buzz.answerType.value > 0),
              ).length >= firstTo,
          ),
    questions,
    teams,
    boundary,
    regulationComplete,
    overtimeStarted,
    suddenDeathStarted,
    overtimeCyclesPlayed,
    awaitingScoreCheck,
    activeTimeout,
    halfBreaks,
    endedEarly,
    needsStartingLineup,
    overtimeMinimumQuestionCount,
  });

  /*
   * Overtime that the scoresheet no longer calls for.
   *
   * Measured at the end of regulation rather than at the end of the game, because that is the score
   * the decision to play overtime was made on. A continuation somebody authorized answers the
   * question already, so it is not asked again.
   */
  const lastRegulationQuestion = questions.filter((question) => question.period === 'regulation').at(-1);
  const lead = (side: LeftOrRight) =>
    (lastRegulationQuestion?.scoreAfter[side] ?? 0) +
    turns
      .filter((turn) => turn.questionNumber > (lastRegulationQuestion?.questionNumber ?? 0))
      .reduce((sum, turn) => sum + turn.points[side], 0);
  const overtimeUnnecessary =
    overtimeTossupsRead > 0 &&
    lastRegulationQuestion !== undefined &&
    lead('left') !== lead('right') &&
    extraOvertimeTossups(events) === 0;

  // A lineup selected for the upcoming tossup should be visible immediately without inventing that
  // tossup. A bonus is still part of the current tossup, so personnel changes cannot apply until
  // the following boundary.
  let upcomingBoundary = (questions.at(-1)?.questionNumber ?? 0) + 1;
  if (phase.kind === 'tossup') {
    const begun = effectiveCycleHasBegun(events, phase.questionNumber);
    upcomingBoundary = begun ? phase.questionNumber + 1 : phase.questionNumber;
  } else if (phase.kind === 'bonus') upcomingBoundary = phase.questionNumber + 1;
  applyPersonnelThrough(upcomingBoundary);

  return {
    left: teams.left,
    right: teams.right,
    questions,
    turns,
    turnPartsDone: format.plan ? turnPartsDone(format.plan, regulationCyclesPlayed, missingTurn) : 0,
    phase,
    tossupsRead,
    overtimeTossupsRead,
    regulationComplete,
    regulationBoundary: boundary,
    notes,
    personnelProblems,
    integrityProblems,
    timeouts,
    activeTimeout,
    overtimeStarted,
    suddenDeathStarted,
    protests,
    voids,
    halfBreaks,
    awaitingScoreCheck,
    endedEarly,
    needsStartingLineup,
    procedureExceptions,
    overtimeUnnecessary,
    overtimeMinimumQuestionCount,
  };
}

/**
 * The last tossup that has actually been played.
 *
 * What "end regulation" and "end of half" both need, and the number the question currently on screen
 * is not: a displayed tossup with nothing recorded against it has not been read. A cycle that has
 * been started counts, because a tossup in progress when the horn goes is finished and belongs to
 * the period it began in.
 */
export function lastPlayedQuestion(game: IDerivedGame): number {
  return game.questions.at(-1)?.questionNumber ?? 0;
}

/**
 * The first tossup whose lineup may safely change right now.
 *
 * A displayed tossup with no scoring activity has not begun. Once either team has buzzed, or while
 * its bonus is being scored, that tossup's lineup is historical and the next boundary is used.
 */
export function lineupChangeEffectiveQuestion(game: IDerivedGame, events: ScoreEvent[]): number {
  if (game.phase.kind === 'bonus') return game.phase.questionNumber + 1;
  if (game.phase.kind === 'lineup') return 1;
  // A break is the safest boundary there is: nothing is part-scored, and it is exactly where the
  // rules that bother to say expect substitutions to happen.
  if (
    game.phase.kind === 'score-check' ||
    game.phase.kind === 'checkpoint' ||
    game.phase.kind === 'timeout' ||
    game.phase.kind === 'complete'
  ) {
    return (game.questions.at(-1)?.questionNumber ?? 0) + 1;
  }
  const { questionNumber } = game.phase;
  const begun = effectiveCycleHasBegun(events, questionNumber);
  return begun ? questionNumber + 1 : questionNumber;
}

/**
 * Who can answer the tossup on screen.
 *
 * A change made after one team has already answered starts at the next tossup, so until this one is
 * over the players it began with are the ones who can still buzz.
 */
export function playingNow(game: IDerivedGame, team: LeftOrRight): readonly string[] {
  const { phase } = game;
  const current =
    phase.kind === 'tossup' &&
    game.questions.find((question) => question.questionNumber === phase.questionNumber);
  return current ? current.activePlayers[team] : game[team].activePlayers;
}

/**
 * What the scorekeeper should be looking at.
 *
 * Read in order, because the earlier cases win: a forfeit ends a game whatever else is recorded, an
 * unfinished cycle has to be finished before a decided game can be called decided, and a tie is only
 * a reason to keep playing once regulation is actually over.
 */
function derivePhase(input: {
  /** The game is at a part that is not tossups. */
  turnNext?: Extract<ScoringPhase, { kind: 'turn' }>;
  /** With overtime to a number of correct tossups, whether a team has them. */
  overtimeWon?: boolean;
  questions: IDerivedQuestion[];
  teams: Record<LeftOrRight, IDerivedTeam>;
  boundary: number;
  regulationComplete: boolean;
  overtimeStarted: boolean;
  suddenDeathStarted: boolean;
  overtimeCyclesPlayed: number;
  awaitingScoreCheck: boolean;
  activeTimeout: IDerivedGame['activeTimeout'];
  halfBreaks: number[];
  endedEarly: IDerivedGame['endedEarly'];
  needsStartingLineup: LeftOrRight[];
  /** The format's minimum, plus any authorized continuation. */
  overtimeMinimumQuestionCount: number;
}): ScoringPhase {
  const {
    questions,
    teams,
    boundary,
    regulationComplete,
    overtimeStarted,
    suddenDeathStarted,
    overtimeCyclesPlayed,
    awaitingScoreCheck,
    activeTimeout,
    halfBreaks,
    endedEarly,
    needsStartingLineup,
    overtimeMinimumQuestionCount,
  } = input;

  if (teams.left.forfeited || teams.right.forfeited) return { kind: 'complete', reason: 'forfeit' };
  if (endedEarly) return { kind: 'complete', reason: 'short' };

  const lastCycle = questions.length > 0 ? questions[questions.length - 1] : undefined;

  // Nothing can be scored against a lineup nobody chose. This outranks the score check and the
  // tossup below because it is a precondition of the game having started at all.
  if (needsStartingLineup.length > 0 && questions.length === 0) {
    return { kind: 'lineup', teams: needsStartingLineup };
  }

  if (activeTimeout) {
    return { kind: 'timeout', questionNumber: activeTimeout.questionNumber, team: activeTimeout.team };
  }

  // An unfinished cycle outranks everything below: a bonus still owed is still owed even if the
  // score already looks decided, and it may well be what decides it.
  if (lastCycle && lastCycle.awaitingBonus && lastCycle.bonus === undefined) {
    const controlling = lastCycle.buzzes.find((buzz) => buzz.answerType.value > 0);
    if (controlling) {
      return {
        kind: 'bonus',
        questionNumber: lastCycle.questionNumber,
        period: lastCycle.period,
        team: controlling.team,
      };
    }
  }
  if (lastCycle && !lastCycle.resolved) {
    // A wrong answer worth nothing spends a team's chance as surely as a buzz does, so both count.
    const answered = new Set<LeftOrRight>([
      ...lastCycle.buzzes.map((buzz) => buzz.team),
      ...lastCycle.noPenalty.map((missed) => missed.team),
    ]);
    return {
      kind: 'tossup',
      questionNumber: lastCycle.questionNumber,
      period: lastCycle.period,
      eligibleTeams: (['left', 'right'] as LeftOrRight[]).filter((side) => !answered.has(side)),
    };
  }

  // A bonus owed at the horn is still played, which is why this sits below the unfinished-cycle
  // cases and above everything else: once the cycle is closed, the room stops and agrees the score
  // before another question is read.
  if (awaitingScoreCheck) {
    return { kind: 'score-check', afterQuestion: halfBreaks[halfBreaks.length - 1] ?? 0 };
  }

  const nextQuestion = (lastCycle?.questionNumber ?? 0) + 1;
  const tied = teams.left.points === teams.right.points;

  if (!regulationComplete) {
    if (input.turnNext) return input.turnNext;
    return {
      kind: 'tossup',
      questionNumber: nextQuestion,
      period: 'regulation',
      eligibleTeams: ['left', 'right'],
    };
  }

  if (!overtimeStarted) {
    if (!tied) return { kind: 'complete', reason: 'regulation' };
    return {
      kind: 'checkpoint',
      checkpoint: 'overtime',
      afterQuestion: questions.at(-1)?.questionNumber ?? 0,
    };
  }

  if (input.overtimeWon !== undefined) {
    if (input.overtimeWon && !tied) return { kind: 'complete', reason: 'overtime' };
    return {
      kind: 'tossup',
      questionNumber: nextQuestion,
      period: 'overtime',
      eligibleTeams: ['left', 'right'],
    };
  }

  if (!suddenDeathStarted && overtimeCyclesPlayed < overtimeMinimumQuestionCount) {
    return {
      kind: 'tossup',
      questionNumber: nextQuestion,
      period: 'overtime',
      eligibleTeams: ['left', 'right'],
    };
  }

  // At the end of the configured initial OT block, make the tie explicit before sudden death.
  if (!suddenDeathStarted) {
    if (!tied) return { kind: 'complete', reason: 'overtime' };
    return {
      kind: 'checkpoint',
      checkpoint: 'sudden-death',
      afterQuestion: questions.at(-1)?.questionNumber ?? 0,
    };
  }

  // Sudden death is a live phase: the next score change ends the game, while a dead tossup simply
  // advances to the next sudden-death question.
  if (!tied) return { kind: 'complete', reason: 'overtime' };
  return {
    kind: 'tossup',
    questionNumber: nextQuestion,
    period: nextQuestion > boundary ? 'overtime' : 'regulation',
    eligibleTeams: ['left', 'right'],
  };
}
