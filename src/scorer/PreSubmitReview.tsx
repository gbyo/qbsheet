/**
 * The last look before a result leaves the room, and the halftime score check on the way there.
 *
 * # Review is deliberately not a terminal state
 *
 * A paper scoresheet ends with the teams and moderator agreeing on the score, but that agreement is
 * also the last good moment to catch a mistake. The screen therefore stays editable whether this is
 * the room's first send or a later correction of a result that was already handed off.
 *
 * The score is the visual center. Editing stays beside it. Detailed player lines, exports and other
 * forensic information remain available without competing with the one decision the room is making:
 * is this the result we mean to send?
 */
import { showPoints } from '../scoring/signedPoints';
import { useState } from 'react';
import { LeftOrRight } from '../scoring/types';
import { IScorekeeperFormat } from '../scoring/ScorekeeperFormat';
import { IDerivedGame } from '../scoring/deriveGame';
import ControlIcon from './ControlIcon';
import { protestStatusLabels, protestSubjectLabels } from './ProcedureDialogs';
import SpreadsheetCopyPanel from './SpreadsheetCopyPanel';
import { DisplaySideMapping, identityDisplaySideMapping, mapSides } from './DisplaySideMapping';
import TeamStatLines from './TeamStatLines';

/** The break the room has stopped at. */
export function HalftimeCheck(props: {
  game: IDerivedGame;
  afterQuestion: number;
  /** What this room calls the break it is at. See `roomBreakLabel`. */
  breakName?: string;
  /** Procedure-aware lineup guidance; never assume a tournament permits a change. */
  substitutionMessage?: string;
  onPlayers: () => void;
  onContinue: () => void;
  /** Screen order only; the derived game remains canonical. */
  displaySides?: DisplaySideMapping;
}) {
  const {
    game,
    afterQuestion,
    breakName = 'Halftime',
    substitutionMessage = 'Lineup changes can be recorded here; follow the tournament procedure.',
    onPlayers,
    onContinue,
    displaySides = identityDisplaySideMapping,
  } = props;
  const displayedScore = mapSides({ left: game.left.points, right: game.right.points }, displaySides);

  return (
    <section className="scorer-score-check" aria-label={`${breakName} score check`}>
      <p className="scorer-check-heading">
        {breakName} · after tossup {afterQuestion}
      </p>
      <p className="scorer-complete-score">
        <span>
          {game[displaySides.left].name} <strong>{displayedScore.left}</strong>
        </span>
        <span>
          {game[displaySides.right].name} <strong>{displayedScore.right}</strong>
        </span>
      </p>
      <p className="scorer-dialog-note">Read the score to the moderator. {substitutionMessage}</p>
      <div className="scorer-complete-actions">
        <button type="button" className="scorer-action" onClick={onPlayers}>
          Players
        </button>
        <button type="button" className="scorer-submit" onClick={onContinue}>
          Score confirmed · Continue
        </button>
      </div>
    </section>
  );
}

export interface IPreSubmitReviewProps {
  format: IScorekeeperFormat;
  game: IDerivedGame;
  /** Roster additions this device made that tournament control has not taken yet. */
  unsyncedRosterAdditions: { team: LeftOrRight; playerName: string }[];
  /** Things worth saying that do not stop a submission. */
  warnings: string[];
  submitting: boolean;
  /** Set when the engine says the game cannot be submitted at all. */
  blockers: string[];
  onSubmit: () => void;
  onDownload: () => void;
  /** Opens the auditable question/event editor. */
  onReview: () => void;
  /** Takes back the early finish or forfeit that ended the game. */
  onResume: () => void;
  /** Canonical spreadsheet copy, when the host has a durable game package to export. */
  spreadsheetTsv?: string;
  spreadsheetGameLabel?: string;
  spreadsheetSuggestedTabName?: string;
  /**
   * Plain-text stat sheet for a room transcribing this result by hand. See `serializeDerivedStats`.
   *
   * A presentation of the same derived game the tables above draw, offered next to the canonical
   * spreadsheet copy rather than in place of it.
   */
  statsTsv?: string;
  /**
   * Show the player lines rather than leaving them behind a disclosure.
   *
   * True for a game this device created on its own, where this screen *is* the stat sheet: there is
   * no tournament control to submit to and no other place the room will see these numbers. A
   * connected room is deciding whether to send a score it already agreed on, and keeps the quieter
   * screen it had.
   */
  statsExpanded?: boolean;
  /** Screen order only; canonical event and result semantics are unchanged. */
  displaySides?: DisplaySideMapping;
}

export default function PreSubmitReview(props: IPreSubmitReviewProps) {
  const {
    format,
    game,
    unsyncedRosterAdditions,
    warnings,
    submitting,
    blockers,
    onSubmit,
    onDownload,
    onReview,
    onResume,
    spreadsheetTsv,
    spreadsheetGameLabel,
    spreadsheetSuggestedTabName,
    statsTsv,
    statsExpanded = false,
    displaySides = identityDisplaySideMapping,
  } = props;
  // Confirmation belongs to the exact derived result shown here. A correction, undo, or redo
  // replaces `game`, so identity makes a previous acknowledgement invalid without an effect-driven
  // render in between the new result and its checkbox.
  const [confirmedGame, setConfirmedGame] = useState<IDerivedGame | null>(null);
  const confirmed = confirmedGame === game;

  const openProtests = game.protests.filter((protest) => protest.status === 'open');
  const totalTuh = game.tossupsRead;
  const hasAttention =
    blockers.length > 0 ||
    warnings.length > 0 ||
    openProtests.length > 0 ||
    unsyncedRosterAdditions.length > 0;
  const reversibleFinish =
    game.phase.kind === 'complete' && (game.phase.reason === 'forfeit' || game.phase.reason === 'short');
  return (
    <div className="scorer-presubmit scorer-review-submit">
      <header>
        <h2 className="scorer-review-submit-title">Check the final score</h2>
        <p className="scorer-review-submit-state">
          Read it to both teams. If something is wrong, edit the game first.
        </p>
      </header>

      <section className="scorer-review-score" aria-label="Final score">
        {([displaySides.left, displaySides.right] as const).map((side) => (
          <div
            key={side}
            className={`scorer-review-score-team${game[side].points > Math.min(game.left.points, game.right.points) ? ' is-ahead' : ''}`}
          >
            <span className="scorer-review-score-name">{game[side].name}</span>
            <strong className="scorer-review-score-number">{showPoints(game[side].points)}</strong>
          </div>
        ))}
        <p className="scorer-review-score-detail">
          {totalTuh} tossup{totalTuh === 1 ? '' : 's'} heard
          {game.overtimeTossupsRead > 0 && <>, {game.overtimeTossupsRead} in overtime</>}
          {game.endedEarly && <> · Ended early: {game.endedEarly.reason}</>}
          {game.phase.kind === 'complete' && game.phase.reason === 'forfeit' && <> · Forfeit</>}
        </p>
      </section>

      {hasAttention && (
        <section className="scorer-review-attention" aria-labelledby="scorer-review-attention-title">
          <div className="scorer-review-attention-head">
            <h3 id="scorer-review-attention-title">
              <ControlIcon name="issue" />
              Needs attention
            </h3>
            <button type="button" className="scorer-text-action" onClick={onReview} disabled={submitting}>
              Fix it
            </button>
          </div>

          {blockers.length > 0 && (
            <div className="scorer-review-attention-group is-blocking">
              <p className="scorer-review-attention-label">Must fix before submitting</p>
              <ul>
                {blockers.map((blocker) => (
                  <li key={blocker}>{blocker}</li>
                ))}
              </ul>
            </div>
          )}

          {warnings.length > 0 && (
            <div className="scorer-review-attention-group">
              <p className="scorer-review-attention-label">Check before submitting</p>
              <ul>
                {warnings.map((warning) => (
                  <li key={warning}>{warning}</li>
                ))}
              </ul>
              {blockers.length === 0 && (
                <p className="scorer-review-attention-note">These do not block submission.</p>
              )}
            </div>
          )}

          {openProtests.length > 0 && (
            <div className="scorer-review-attention-group">
              <p className="scorer-review-attention-label">Unresolved protests</p>
              <ul>
                {openProtests.map((protest) => (
                  <li key={protest.eventId}>
                    Q{protest.questionNumber} · {protest.teamName} · {protestSubjectLabels[protest.subject]}{' '}
                    &mdash; {protest.description} ({protestStatusLabels[protest.status]})
                  </li>
                ))}
              </ul>
              <p className="scorer-review-attention-note">
                The result may still be sent. Tournament control will see the open protest before accepting
                it.
              </p>
            </div>
          )}

          {unsyncedRosterAdditions.length > 0 && (
            <div className="scorer-review-attention-group">
              <p className="scorer-review-attention-label">Players added in this room</p>
              <ul>
                {unsyncedRosterAdditions.map((addition) => (
                  <li key={`${addition.team}-${addition.playerName}`}>
                    {addition.playerName} ({game[addition.team].name}) is not on the tournament roster yet.
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}

      <section className="scorer-review-submit-final" aria-label="Submit result">
        <label
          className="scorer-checkbox scorer-confirm scorer-review-confirm"
          htmlFor="scorer-final-confirm"
        >
          <input
            id="scorer-final-confirm"
            type="checkbox"
            checked={confirmed}
            onChange={(e) => setConfirmedGame(e.target.checked ? game : null)}
          />
          Final score confirmed with both teams
        </label>
        <div className="scorer-review-submit-buttons">
          <button type="button" className="scorer-action" onClick={onReview} disabled={submitting}>
            <ControlIcon name="pencil" />
            Edit game
          </button>
          <button
            type="button"
            className="scorer-submit"
            onClick={onSubmit}
            disabled={submitting || !confirmed || blockers.length > 0}
          >
            <ControlIcon name="upload" />
            {submitting ? 'Sending…' : 'Submit result'}
          </button>
        </div>
        {blockers.length > 0 && (
          <p className="scorer-review-submit-blocked">Fix what is listed above first.</p>
        )}
      </section>

      {reversibleFinish && (
        <div className="scorer-review-edit-actions">
          <button type="button" className="scorer-text-action" onClick={onResume} disabled={submitting}>
            <ControlIcon name="undo" />
            Keep playing
          </button>
        </div>
      )}

      <details className="scorer-review-section" open={statsExpanded}>
        <summary>
          <ControlIcon name="players" />
          Player stats
        </summary>
        <div className="scorer-check-teams">
          <TeamStatLines format={format} team={game[displaySides.left]} />
          <TeamStatLines format={format} team={game[displaySides.right]} />
        </div>
        {statsTsv !== undefined && (
          <SpreadsheetCopyPanel
            tsv={statsTsv}
            gameLabel={spreadsheetGameLabel ?? `${game.left.name} v ${game.right.name}`}
            idPrefix="scorer-stats"
            actionLabel="Copy stats"
            guidance="plain"
            panelLabel="Stat sheet copy"
            disabled={submitting || blockers.length > 0}
          />
        )}
      </details>

      <details className="scorer-review-section scorer-review-export">
        <summary>
          <ControlIcon name="download" />
          Backup &amp; export
        </summary>
        <p className="scorer-review-section-note">Copies for you to keep. They do not submit the result.</p>
        <div className="scorer-review-export-actions">
          <button type="button" className="scorer-action" onClick={onDownload}>
            <ControlIcon name="download" />
            Download a backup
          </button>
        </div>
        {spreadsheetTsv !== undefined && spreadsheetGameLabel && (
          <SpreadsheetCopyPanel
            tsv={spreadsheetTsv}
            gameLabel={spreadsheetGameLabel}
            suggestedTabName={spreadsheetSuggestedTabName}
            disabled={submitting || blockers.length > 0}
          />
        )}
      </details>
    </div>
  );
}
