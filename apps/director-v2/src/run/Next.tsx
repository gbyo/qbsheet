import { useId, useRef, useState } from 'react';
import type { Decision as Deciding, NextStep, RoundView, RunView } from '@qbsheet/hub-types';
import { Button } from '@qbsheet/ui';
import { useImport } from '../import/Import';
import { useGo } from '../Answers';
import { seen } from '../hub';
import { Icon } from '../ui/Icon';
import { PageHead } from '../ui/PageHead';
import type { ByHand } from './Games';
import { AddGame } from '../setup/ChangeGames';
import { clock, count, lasting, list } from '../ui/words';
import { LATE, type Expected } from './times';

type StartRound = Extract<NextStep, { kind: 'start-round' }>;

interface HeadProps {
  times: Map<number, Expected>;
  byHand: ByHand;
  view: RunView;
  /** The round the day has reached, which may not be the one on screen. */
  current: number | null;
  onShow: (round: number | null) => void;
  /** Missing when no room keeps score with QBSheet. */
  onMessage?: () => void;
}

/** The round on screen, how it is going, and the one thing to do next. */
export function RunHead({ view, times, byHand, current, onShow, onMessage }: HeadProps) {
  const { go } = useGo();
  const importing = useImport();
  const { round, next } = view;
  if (!round) return null;
  const start = next?.kind === 'start-round' ? next : null;
  const early = start !== null && start.open.length > 0;
  return (
    <PageHead
      title={`Round ${round.round}`}
      aside={[round.stage, round.packet].filter(Boolean).join(', ')}
      actions={
        <>
          {onMessage && (
            <Button onPress={onMessage}>
              <Icon name="message" /> Send a message
            </Button>
          )}
          {importing && (
            <Button onPress={importing.open}>
              <Icon name="import" /> Import results
            </Button>
          )}
          {!view.finished && start && (
            <Button
              variant={early ? 'secondary' : 'primary'}
              onPress={() =>
                void go({ do: 'start-round', round: start.round }).then((ok) => ok && onShow(null))
              }
            >
              Start round {start.round}
              {early && ' early'}
            </Button>
          )}
        </>
      }
    >
      {current !== null && current !== round.round ? (
        <>
          {progress(round)}{' '}
          <button type="button" className="link" onClick={() => onShow(null)}>
            Back to round {current}
          </button>
        </>
      ) : view.finished ? null : (
        [progress(round), startsAt(view, times), start && nextUp(start, round, byHand)]
          .filter(Boolean)
          .join(' ')
      )}
    </PageHead>
  );
}

/** When the next round to start should start. */
function startsAt(view: RunView, times: Map<number, Expected>) {
  const next = view.day.find((d) => d.kind === 'round' && times.has(d.round));
  const time = next?.kind === 'round' && times.get(next.round);
  if (!next || next.kind !== 'round' || !time) return '';
  return time.late >= LATE
    ? `Round ${next.round} should start about ${clock(time.at)}, ${lasting(time.late)} late.`
    : `Round ${next.round} starts at ${clock(time.at)}.`;
}

function progress(round: RoundView) {
  const all = round.games.length;
  const done = round.games.filter((g) => g.state === 'final' || g.state === 'off').length;
  if (round.state === 'later') return 'This round has not started.';
  if (round.state === 'next') return round.round === 1 ? '' : 'This round is next.';
  return done === all ? `All ${count(all, 'game')} finished.` : `${done} of ${count(all, 'game')} finished.`;
}

function nextUp(start: StartRound, round: RoundView, byHand: ByHand) {
  if (start.round === round.round) {
    const expected = round.games.filter((g) => g.room !== null && !byHand.has(g.room));
    const empty = expected.filter((g) => !g.device).map((g) => g.room_name);
    if (!expected.length) return 'Start when everyone is ready.';
    if (!empty.length) return 'Every room is connected. Start when everyone is ready.';
    if (empty.length === round.games.length)
      return 'No rooms are connected yet. You can type the scores yourself.';
    return `${empty.length > 3 ? count(empty.length, 'room') : list(empty)} ${empty.length === 1 ? 'has' : 'have'} no device yet. You can type ${empty.length === 1 ? 'its' : 'their'} scores yourself.`;
  }
  if (start.after) return `${start.after} comes next, then round ${start.round}.`;
  return start.open.length > 0 && start.open.length <= 3 ? `Still playing: ${list(start.open)}.` : '';
}

/** A tie or a bracket only the director can settle before the day can go on. */
export function Decision({ step, division, waiting }: Deciding & { waiting: boolean }) {
  const of = division?.name ?? '';
  if (step.kind === 'settle-tie')
    return <Tie key={step.teams.map((t) => t.team).join()} step={step} of={of} waiting={waiting} />;
  if (step.kind === 'confirm-brackets') return <Brackets key={step.stage} step={step} of={of} />;
  return null;
}

function Tie({
  step,
  of,
  waiting,
}: {
  step: Extract<NextStep, { kind: 'settle-tie' }>;
  of: string;
  /** The next round waits for it. If not, starting that is the main thing to do. */
  waiting: boolean;
}) {
  const title = useId();
  const { go } = useGo();
  /** Until the director moves a team, this keeps up with the screen. */
  const since = useRef<number>(null);
  const [adding, setAdding] = useState(false);
  const [teams, setTeams] = useState(step.teams);
  const move = (at: number, by: number) => {
    const order = [...teams];
    [order[at], order[at + by]] = [order[at + by], order[at]];
    since.current ??= seen();
    setTeams(order);
  };
  const add = (
    <Button variant={waiting && step.play ? 'primary' : undefined} onPress={() => setAdding(true)}>
      <Icon name="add" /> Add a tiebreaker game
    </Button>
  );
  const use = (
    <Button
      variant={waiting && !step.play ? 'primary' : undefined}
      onPress={() =>
        void go(
          { do: 'break-tie', stage: step.stage, group: step.group, order: teams.map((t) => t.team) },
          since,
        )
      }
    >
      Use this order
    </Button>
  );
  return (
    <section className="decide" aria-labelledby={title}>
      <header>
        <div>
          <h2 id={title}>
            Break a tie in {step.group_name}
            {of && ` for ${of}`}
          </h2>
          <p>
            {step.why}{' '}
            {step.play
              ? 'Your tie rules say to play it off, or you can put them in order yourself.'
              : 'Have them play a tiebreaker, or put them in order yourself.'}
          </p>
        </div>
        {/* What the director's own tie rules ask for is the main button. */}
        {step.play ? add : use}
      </header>
      <ol>
        {teams.map((t, i) => (
          <li key={t.team}>
            <span>{t.name}</span>
            <button
              type="button"
              className="plain-icon"
              disabled={i === 0}
              aria-label={`Move ${t.name} up`}
              onClick={() => move(i, -1)}
            >
              <Icon name="up" />
            </button>
            <button
              type="button"
              className="plain-icon"
              disabled={i === teams.length - 1}
              aria-label={`Move ${t.name} down`}
              onClick={() => move(i, 1)}
            >
              <Icon name="down" />
            </button>
          </li>
        ))}
      </ol>
      {step.play ? use : add}
      {adding && (
        <AddGame
          tiebreaker
          round={step.last_round}
          teams={[teams[0].team, teams[1].team]}
          onClose={() => setAdding(false)}
        />
      )}
    </section>
  );
}

function Brackets({ step, of }: { step: Extract<NextStep, { kind: 'confirm-brackets' }>; of: string }) {
  const title = useId();
  const { go } = useGo();
  const all = step.groups.flatMap((g) => g.seats);
  /** The director's own order. Until there is one, a corrected score can still change the brackets here. */
  const [chosen, setSeats] = useState<number[][] | null>(null);
  const since = useRef<number>(null);
  const seats = chosen ?? step.groups.map((g) => g.seats.map((s) => s.team));
  /** The bracket a team was in, if these brackets put it in another. */
  const left = (team: number, group: number) => {
    const was = step.now?.findIndex((g) => g.includes(team)) ?? group;
    return was === group || was < 0 ? '' : `, was in ${step.groups[was].name}`;
  };
  const use = (groups: number[][]) => void go({ do: 'confirm-brackets', stage: step.stage, groups }, since);
  const swap = (group: number, seat: number, team: number) => {
    const old = seats[group][seat];
    since.current ??= seen();
    setSeats(
      seats.map((g, i) => g.map((id, j) => (i === group && j === seat ? team : id === team ? old : id))),
    );
  };
  return (
    <section className="decide" aria-labelledby={title}>
      <header>
        <div>
          <h2 id={title}>
            {step.now ? `The ${of && `${of} `}standings changed` : `Check the ${of && `${of} `}brackets`}
          </h2>
          {step.now && <p>A score was corrected or a team left after you used these brackets.</p>}
          <p>
            These come from the standings, and round {step.first_round} uses them. To change a place, choose
            another team and the two trade places.
          </p>
          {step.protested.length > 0 && (
            <p className="warn">
              <Icon name="flag" />
              Round {list(step.protested.map(String))} {step.protested.length === 1 ? 'has' : 'have'} an open
              protest that could change these.
            </p>
          )}
        </div>
        <div className="actions">
          {step.now && <Button onPress={() => step.now && use(step.now)}>Keep the old brackets</Button>}
          <Button variant="primary" onPress={() => use(seats)}>
            Use these brackets
          </Button>
        </div>
      </header>
      <div className="brackets">
        {step.groups.map((g, i) => (
          <fieldset key={g.name}>
            <legend>{g.name}</legend>
            {seats[i].map((team, j) => (
              <label key={j}>
                <select
                  className="input"
                  aria-label={`${g.name}, seat ${j + 1}`}
                  value={team}
                  onChange={(e) => swap(i, j, Number(e.target.value))}
                >
                  {all.map((s) => (
                    <option key={s.team} value={s.team}>
                      {s.name}
                    </option>
                  ))}
                </select>
                <small>
                  {all.find((s) => s.team === team)?.from}
                  {left(team, i)}
                </small>
              </label>
            ))}
          </fieldset>
        ))}
      </div>
    </section>
  );
}
