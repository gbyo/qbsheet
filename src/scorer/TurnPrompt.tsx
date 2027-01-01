/** One team's turn in a part of the game that is not tossups: directed questions, a category, a worksheet. */
import { useEffect, useState } from 'react';
import type { IDerivedGame, ScoringPhase } from '../scoring/deriveGame';
import { turnPoints, type ITurnsPart } from '../scoring/GamePlan';
import type { LeftOrRight } from '../scoring/types';
import ControlIcon from './ControlIcon';
import { formatClock } from './RoomClock';

/** More answers than this are typed, not chosen from a row. */
const MOST_BUTTONS = 12;

export default function TurnPrompt(props: {
  part: ITurnsPart;
  phase: Extract<ScoringPhase, { kind: 'turn' }>;
  game: IDerivedGame;
  /** Left and right as this screen shows them. */
  sides: Record<LeftOrRight, LeftOrRight>;
  disabled: boolean;
  onRecord: (team: LeftOrRight, right: number, rebound: number) => void;
}) {
  const { part, phase, game, sides, disabled, onRecord } = props;
  // On a worksheet nobody waits for anybody, so the order does not matter.
  const [first, setFirst] = useState<LeftOrRight | null>(part.each === 1 && !part.rebound ? 'left' : null);
  const team = phase.team ?? first;
  const total = part.each * 2;
  const many = total > 2;

  if (!team) {
    return (
      <section className="scorer-prompt" aria-label={part.name}>
        <p className="scorer-prompt-title">
          <span>
            <span className="scorer-prompt-team">{part.name}</span>{' '}
            <span className="scorer-prompt-context">Which team goes first?</span>
          </span>
        </p>
        <div className="scorer-choices">
          {(['left', 'right'] as const).map((side) => (
            <button
              key={side}
              type="button"
              className="scorer-choice"
              disabled={disabled}
              onClick={() => setFirst(sides[side])}
            >
              {game[sides[side]].name}
            </button>
          ))}
        </div>
      </section>
    );
  }

  const other = team === 'left' ? 'right' : 'left';
  return (
    <section className="scorer-prompt" aria-label={part.name}>
      <div className="scorer-prompt-title">
        <span>
          <span className="scorer-prompt-team">{part.name}</span>
          {many && (
            <span className="scorer-prompt-context">
              {phase.turn + 1} of {total}
            </span>
          )}
        </span>
        {part.seconds !== undefined && <Countdown key={phase.turn} seconds={part.seconds} />}
        {phase.team === undefined && (part.each > 1 || part.rebound) && (
          <button
            type="button"
            className="scorer-text-action scorer-prompt-switch"
            onClick={() => setFirst(other)}
          >
            {game[other].name} goes first
          </button>
        )}
      </div>
      <Answers
        key={`${phase.part}:${phase.turn}:${team}`}
        part={part}
        own={game[team].name}
        opponent={game[other].name}
        disabled={disabled}
        onRecord={(right, rebound) => onRecord(team, right, rebound)}
      />
    </section>
  );
}

function Answers(props: {
  part: ITurnsPart;
  own: string;
  opponent: string;
  disabled: boolean;
  onRecord: (right: number, rebound: number) => void;
}) {
  const { part, own, opponent, disabled, onRecord } = props;
  const [right, setRight] = useState<number | null>(null);

  if (part.answers === 1) {
    const worth = turnPoints(part, 1)[0];
    return (
      <div className="scorer-choices">
        <button type="button" className="scorer-choice" disabled={disabled} onClick={() => onRecord(1, 0)}>
          {own} +{worth}
        </button>
        {part.rebound && (
          <button type="button" className="scorer-choice" disabled={disabled} onClick={() => onRecord(0, 1)}>
            {opponent} +{part.points}
          </button>
        )}
        <button type="button" className="scorer-choice" disabled={disabled} onClick={() => onRecord(0, 0)}>
          No points
        </button>
      </div>
    );
  }
  if (part.answers > MOST_BUTTONS) {
    return <Typed {...props} />;
  }

  const choose = (n: number) => {
    if (!part.rebound || n === part.answers) onRecord(n, 0);
    else setRight(n);
  };
  const left = part.answers - (right ?? 0);
  return (
    <div className="scorer-bonus-totals">
      <div className="scorer-bonus-total-row">
        <span className="scorer-bonus-total-label">{own}: answers right</span>
        <fieldset className="scorer-choices" disabled={disabled}>
          <legend className="visually-hidden">{own}: answers right</legend>
          {numbers(part.answers).map((n) => (
            <button
              key={n}
              type="button"
              aria-pressed={part.rebound ? right === n : undefined}
              aria-label={`${own}, ${n} right, ${turnPoints(part, n)[0]} points`}
              className={right === n ? 'scorer-choice is-selected' : 'scorer-choice'}
              onClick={() => choose(n)}
            >
              {n}
            </button>
          ))}
        </fieldset>
      </div>
      {part.rebound && (
        <div className="scorer-bonus-total-row">
          <span className="scorer-bonus-total-label">{opponent}: missed answers they got</span>
          <fieldset className="scorer-choices" disabled={disabled || right === null}>
            <legend className="visually-hidden">{opponent}: missed answers they got</legend>
            {numbers(right === null ? part.answers : left).map((n) => (
              <button
                key={n}
                type="button"
                aria-label={`${opponent}, ${n} right, ${n * part.points} points`}
                className="scorer-choice"
                onClick={() => right !== null && onRecord(right, n)}
              >
                {n}
              </button>
            ))}
          </fieldset>
        </div>
      )}
    </div>
  );
}

const numbers = (most: number) => Array.from({ length: most + 1 }, (_, n) => n);

function Typed(props: {
  part: ITurnsPart;
  own: string;
  opponent: string;
  disabled: boolean;
  onRecord: (right: number, rebound: number) => void;
}) {
  const { part, own, opponent, disabled, onRecord } = props;
  const [right, setRight] = useState('');
  const [rebound, setRebound] = useState('0');
  const fits = (text: string, most: number) => /^\d+$/.test(text) && Number(text) <= most;
  const ready = fits(right, part.answers) && fits(rebound, part.answers - Number(right));
  return (
    <form
      className="scorer-inline-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready) onRecord(Number(right), Number(rebound));
      }}
    >
      <label>
        {own}: right out of {part.answers}
        <input
          inputMode="numeric"
          autoComplete="off"
          value={right}
          onChange={(e) => setRight(e.target.value.trim())}
        />
      </label>
      {part.rebound && (
        <label>
          {opponent}: missed answers they got
          <input
            inputMode="numeric"
            autoComplete="off"
            value={rebound}
            onChange={(e) => setRebound(e.target.value.trim())}
          />
        </label>
      )}
      <button type="submit" className="scorer-submit" disabled={disabled || !ready}>
        Save
      </button>
    </form>
  );
}

/** The time a team has for its turn. It says when time is up and stops nothing. */
function Countdown(props: { seconds: number }) {
  const [ends, setEnds] = useState<number | null>(null);
  const [now, setNow] = useState(0);
  const over = ends !== null && now >= ends;
  useEffect(() => {
    if (ends === null || over) return undefined;
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [ends, over]);
  return (
    <button
      type="button"
      className="scorer-text-action scorer-turn-clock"
      onClick={() => {
        const at = Date.now();
        setNow(at);
        setEnds(at + props.seconds * 1000);
      }}
    >
      <ControlIcon name={ends === null ? 'play' : 'clock'} />
      <span role={over ? 'status' : undefined}>
        {ends === null
          ? `Start ${props.seconds} seconds`
          : over
            ? 'Time is up. Start again'
            : formatClock(ends - now)}
      </span>
    </button>
  );
}
