import { Dispatch, SetStateAction, FormEvent, RefObject, useEffect, useMemo, useRef, useState } from 'react';
import { IGameDefinition } from '../game/GameDefinition';
import {
  IManualBreakInput,
  IManualGameInput,
  IManualRoundOptions,
  IManualTeamInput,
  ManualGameSection,
  defaultManualGameLabel,
  defineManualGame,
  manualRoomProcedure,
  newManualBreak,
} from '../game/ManualGame';
import { readRosterLines } from '../game/Roster';
import { IScoringRulesInput } from '../qbj/ScoringRulesInput';
import {
  SubstitutionPolicy,
  maximumRoomBreakLabelLength,
  maximumRoomBreakTossup,
  maximumRoomBreaks,
  maximumHalfLengthMinutes,
  maximumTimeoutDurationSeconds,
  maximumTimeoutsPerTeam,
  substitutionOpportunityPhrase,
} from '../scoring/RoomProcedure';
import { gameFormatSummary } from '../scoring/gameFormatSummary';
import { numberValue } from './BasicScoringRulesEditor';
import ScoringRulesEditor from './ScoringRulesEditor';
import HelpTooltip from './HelpTooltip';

import {
  DraftSaveState,
  IManualGamePreset,
  builtInManualRulePresets,
  cloneRules,
  hasMeaningfulAdvancedOptions,
} from './ManualGameDraft';

/** What the rules menu says once somebody has changed a rule by hand. */
const ownRules = 'own';
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export default function ManualGameEditor(props: {
  input: IManualGameInput;
  setInput: Dispatch<SetStateAction<IManualGameInput>>;
  presets: IManualGamePreset[];
  draftSaveState: DraftSaveState;
  onSubmit: (input: IManualGameInput, definition: IGameDefinition) => void | Promise<void>;
  onCancel: () => void;
  primaryLabel?: string;
  pendingLabel?: string;
  submitErrorMessage?: string;
}) {
  const {
    input,
    setInput,
    presets,
    draftSaveState,
    onSubmit,
    onCancel,
    primaryLabel = 'Start game',
    pendingLabel = 'Starting…',
    submitErrorMessage = 'This game could not be saved locally. Your setup is still here; try again after storage is repaired.',
  } = props;
  /**
   * How many times Start game has been pressed.
   *
   * A counter rather than a flag, because it is also what tells the focus effect that a *new*
   * submission failed. A second press with the same problems still has to move focus back to them,
   * and a boolean that is already true says nothing happened.
   */
  const [submissions, setSubmissions] = useState(0);
  const [startError, setStartError] = useState('');
  const [starting, setStarting] = useState(false);
  const startInFlight = useRef(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [advancedSetupOpen, setAdvancedSetupOpen] = useState(() =>
    hasMeaningfulAdvancedOptions(input.options),
  );

  const set = (patch: Partial<IManualGameInput>) => setInput((current) => ({ ...current, ...patch }));
  const setOptions = (patch: Partial<IManualRoundOptions>) =>
    setInput((current) => ({ ...current, options: { ...current.options, ...patch } }));
  const setTeam = (side: 'left' | 'right', patch: Partial<IManualTeamInput>) =>
    setInput((current) =>
      side === 'left'
        ? { ...current, left: { ...current.left, ...patch } }
        : { ...current, right: { ...current.right, ...patch } },
    );

  const result = useMemo(() => defineManualGame(input), [input]);
  const parsedSummary = useMemo(
    () =>
      result.ok ? gameFormatSummary(result.definition.scorekeeperFormat, result.definition.procedure) : null,
    [result],
  );
  const problems = useMemo(() => (result.ok ? [] : result.problems), [result]);
  const rulePresets = useMemo(() => {
    const all = [...builtInManualRulePresets(), ...presets].map((preset) => ({
      id: preset.id,
      label: preset.label,
      rules: cloneRules(preset.rules),
      options: { ...preset.options },
    }));
    // An earlier game played by one of the common rule sets has nothing to add to the menu.
    return all.filter(
      (p, i) => all.findIndex((o) => same(o.rules, p.rules) && same(o.options, p.options)) === i,
    );
  }, [presets]);
  const problemsIn = (section: ManualGameSection) =>
    problems.filter((problem) => problem.section === section).map((problem) => problem.message);

  // One ref each rather than an object of them, so handing one to a section is handing over the ref
  // itself. The section-to-ref lookup belongs in the effect below, which is the only thing that
  // reads through it.
  const teamsErrors = useRef<HTMLDivElement>(null);
  const rulesErrors = useRef<HTMLDivElement>(null);
  const optionsErrors = useRef<HTMLDivElement>(null);

  // After a refused submission, put the cursor on the first group that has something wrong with it.
  // A form that scrolls is a form where the complaint can be off screen, and an alert nobody sees is
  // indistinguishable from a button that did nothing.
  useEffect(() => {
    if (submissions === 0 || problems.length === 0) return;
    const errorRefs = { teams: teamsErrors, rules: rulesErrors, options: optionsErrors };
    const first = (['teams', 'rules', 'options'] as const).find((section) =>
      problems.some((problem) => problem.section === section),
    );
    if (first) errorRefs[first].current?.focus();
    // Only on a submission. Re-running as somebody types would drag focus out of the field they are
    // fixing the problem in, which is the opposite of helping.
  }, [submissions, problems]);

  const submit = async (event?: FormEvent<HTMLFormElement>) => {
    event?.preventDefault();
    if (startInFlight.current) return;
    setSubmissions((count) => count + 1);
    setStartError('');
    const defined = defineManualGame(input);
    if (!defined.ok) {
      // A problem can be hidden inside a closed disclosure. Open it in the submission handler so the
      // following focus effect lands on an error the operator can see.
      if (defined.problems.some((problem) => problem.section !== 'teams')) setRulesOpen(true);
      if (defined.problems.some((problem) => problem.section === 'options')) setAdvancedSetupOpen(true);
      return;
    }
    startInFlight.current = true;
    setStarting(true);
    try {
      await onSubmit(input, defined.definition);
    } catch {
      setStartError(submitErrorMessage);
    } finally {
      startInFlight.current = false;
      setStarting(false);
    }
  };

  const showErrors = submissions > 0;

  const loadRosters = (id: string) => {
    const preset = presets.find((candidate) => candidate.id === id);
    if (!preset) return;
    const typed = [input.left, input.right].some((t) => t.name.trim() !== '' || t.players.trim() !== '');
    if (typed && !window.confirm('Replace the teams and players you have typed?')) return;
    setInput((current) => ({ ...current, left: { ...preset.left }, right: { ...preset.right } }));
  };

  /** Which ready-made rules are in the fields below. Changing any field makes them the room's own. */
  const rulePresetId =
    rulePresets.find((p) => same(p.rules, input.rules) && same(p.options, input.options))?.id ?? ownRules;
  const loadRules = (id: string) => {
    const preset = rulePresets.find((candidate) => candidate.id === id);
    if (!preset) return;
    if (rulePresetId === ownRules && !window.confirm('Replace the rules you have changed?')) return;
    setInput((current) => ({ ...current, rules: cloneRules(preset.rules), options: { ...preset.options } }));
    if (hasMeaningfulAdvancedOptions(preset.options)) setAdvancedSetupOpen(true);
  };

  const teamSide = (side: 'left' | 'right') => {
    const team = input[side];
    const named = team.name.trim();
    const position = side === 'left' ? 'Left team' : 'Right team';
    // The accessible name of a roster box has to say whose roster it is, and the team may not have
    // been named yet — so it falls back to the column rather than to nothing.
    const rosterLabel = named === '' ? `${position} players` : `${named} players`;
    return (
      <div key={side} className="manual-team">
        <label className="shell-label" htmlFor={`manual-team-${side}`}>
          {position} name
        </label>
        <input
          id={`manual-team-${side}`}
          className="shell-input"
          type="text"
          autoComplete="off"
          value={team.name}
          onChange={(event) => setTeam(side, { name: event.target.value })}
        />

        <label className="shell-label manual-roster-label" htmlFor={`manual-players-${side}`}>
          Players
        </label>
        <p className="shell-hint manual-roster-hint" id={`manual-players-${side}-hint`}>
          One per line. You can paste from a spreadsheet.
        </p>
        <textarea
          id={`manual-players-${side}`}
          className="manual-roster"
          aria-label={rosterLabel}
          aria-describedby={`manual-players-${side}-hint`}
          rows={7}
          spellCheck={false}
          value={team.players}
          onChange={(event) => setTeam(side, { players: event.target.value })}
        />
        <span className="manual-roster-count">{readRosterLines(team.players).length} players</span>
      </div>
    );
  };

  return (
    <>
      <form aria-label="Create a game" noValidate onSubmit={submit}>
        <section className="shell-section" aria-labelledby="manual-teams-heading">
          <h2 id="manual-teams-heading" className="shell-heading">
            Teams
          </h2>
          {presets.length > 0 && (
            <div className="manual-field">
              <label className="shell-label" htmlFor="manual-roster-preset">
                Use teams from an earlier game
              </label>
              <select
                id="manual-roster-preset"
                className="shell-input"
                value=""
                onChange={(event) => loadRosters(event.target.value)}
              >
                <option value="">Choose…</option>
                {presets.map((preset) => (
                  <option key={preset.id} value={preset.id}>
                    {preset.label}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className="manual-teams">
            {teamSide('left')}
            {teamSide('right')}
          </div>
          <p className="shell-hint">
            The teams do not have to be the same size, and substitutes can be added during the game.
          </p>
          <SectionErrors problems={problemsIn('teams')} show={showErrors} anchor={teamsErrors} />
        </section>

        <section className="shell-section" aria-labelledby="manual-rules-heading">
          <h2 id="manual-rules-heading" className="shell-heading">
            Rules
          </h2>
          <div className="manual-field">
            <label className="shell-label" htmlFor="manual-rule-preset">
              How this game is scored
            </label>
            <select
              id="manual-rule-preset"
              className="shell-input"
              value={rulePresetId}
              onChange={(event) => loadRules(event.target.value)}
            >
              {rulePresets.map((preset) => (
                <option key={preset.id} value={preset.id}>
                  {preset.label}
                </option>
              ))}
              {rulePresetId === ownRules && <option value={ownRules}>Your own rules</option>}
            </select>
          </div>
          {parsedSummary && rulePresetId === ownRules && (
            <div className="manual-format-summary">
              <p>{parsedSummary.format}</p>
              <p>{parsedSummary.procedure}</p>
            </div>
          )}
          <details
            className="manual-rules"
            open={rulesOpen}
            onToggle={(event) => setRulesOpen(event.currentTarget.open)}
          >
            <summary>Change the rules</summary>
            <ScoringRulesEditor
              idPrefix="manual-rules"
              basicVariant="full"
              value={input.rules}
              onChange={(rules: IScoringRulesInput) => set({ rules })}
              timedHint="A timed round ends when the moderator calls time rather than after a fixed count. QBSheet can show a clock for each play segment if breaks are configured below; otherwise the moderator keeps time."
            />
            <SectionErrors problems={problemsIn('rules')} show={showErrors} anchor={rulesErrors} />
            <details
              className="manual-advanced-setup"
              open={advancedSetupOpen}
              onToggle={(event) => setAdvancedSetupOpen(event.currentTarget.open)}
            >
              <summary id="manual-options-heading" className="manual-advanced-summary">
                Breaks, timeouts and substitutions
              </summary>
              <div className="manual-advanced-content">
                <fieldset className="field-group">
                  <legend className="field-group-legend">Breaks</legend>
                  <label className="rules-setup-check" htmlFor="manual-halves">
                    <input
                      id="manual-halves"
                      type="checkbox"
                      checked={input.options.halves}
                      onChange={(event) =>
                        // Turning breaks off takes the settings that only exist because they were on with it.
                        // A hidden break list would otherwise reach the procedure from a screen that had stopped
                        // showing it, which is the one way a room gets a rule nobody can see they configured.
                        setOptions(
                          event.target.checked
                            ? { halves: true }
                            : { halves: false, halfLengthMinutes: undefined, breaks: undefined },
                        )
                      }
                    />
                    The round has breaks
                  </label>

                  {input.options.halves && (
                    <div className="manual-field-inset">
                      <div className="manual-field">
                        <label className="shell-label" htmlFor="manual-half-length">
                          Minutes of play between breaks
                        </label>
                        <input
                          id="manual-half-length"
                          className="shell-input manual-number"
                          type="number"
                          min={1}
                          max={maximumHalfLengthMinutes}
                          step={1}
                          value={
                            input.options.halfLengthMinutes === undefined
                              ? ''
                              : String(input.options.halfLengthMinutes)
                          }
                          onChange={(event) =>
                            setOptions({ halfLengthMinutes: numberValue(event.target.value) })
                          }
                        />
                        <p className="shell-hint">Blank means QBSheet does not run the clock.</p>
                      </div>

                      <ManualBreaksEditor
                        breaks={input.options.breaks ?? []}
                        substitutionPolicy={input.options.substitutionPolicy}
                        onChange={(breaks) => setOptions({ breaks })}
                      />
                    </div>
                  )}
                </fieldset>

                <fieldset className="field-group">
                  <legend className="field-group-legend">Timeouts</legend>
                  <div className="manual-field">
                    <label className="shell-label" htmlFor="manual-timeouts">
                      Timeouts per team
                    </label>
                    <input
                      id="manual-timeouts"
                      className="shell-input manual-number"
                      type="number"
                      min={0}
                      max={maximumTimeoutsPerTeam}
                      step={1}
                      value={String(input.options.timeoutsPerTeam)}
                      onChange={(event) =>
                        setOptions({ timeoutsPerTeam: numberValue(event.target.value) ?? 0 })
                      }
                    />
                  </div>

                  {input.options.timeoutsPerTeam > 0 && (
                    <div className="manual-field manual-field-inset">
                      <label className="shell-label" htmlFor="manual-timeout-length">
                        Timeout length in seconds
                      </label>
                      <input
                        id="manual-timeout-length"
                        className="shell-input manual-number"
                        type="number"
                        min={1}
                        max={maximumTimeoutDurationSeconds}
                        step={1}
                        value={
                          input.options.timeoutDurationSeconds === undefined
                            ? ''
                            : String(input.options.timeoutDurationSeconds)
                        }
                        onChange={(event) =>
                          setOptions({ timeoutDurationSeconds: numberValue(event.target.value) })
                        }
                      />
                      <p className="shell-hint">
                        Blank means QBSheet records the timeout but does not count it down.
                      </p>
                    </div>
                  )}
                </fieldset>

                <fieldset className="field-group" aria-labelledby="manual-substitutions-legend">
                  <legend className="field-group-legend">
                    <span className="label-with-help">
                      <span id="manual-substitutions-legend">Substitutions</span>
                      <HelpTooltip label="About substitution timing">
                        A phase checkpoint is a format-defined pause, such as halftime or the end of
                        regulation. The stricter option only offers lineup changes at those pauses, configured
                        breaks, and timeouts.
                      </HelpTooltip>
                    </span>
                  </legend>
                  {(
                    [
                      ['any-boundary', 'Between any tossups'],
                      ['breaks-timeouts-overtime', 'Only at breaks, timeouts, or phase checkpoints'],
                    ] as [SubstitutionPolicy, string][]
                  ).map(([policy, label]) => (
                    <label key={policy} className="rules-setup-check" htmlFor={`manual-subs-${policy}`}>
                      <input
                        id={`manual-subs-${policy}`}
                        type="radio"
                        name="manual-subs"
                        value={policy}
                        checked={input.options.substitutionPolicy === policy}
                        onChange={() => setOptions({ substitutionPolicy: policy })}
                      />
                      {label}
                    </label>
                  ))}
                  {/* The restrictive policy is only as precise as the breaks above it, so it says which ones
              it means rather than leaving the director to work out whether "breaks" covers theirs. */}
                  {input.options.substitutionPolicy === 'breaks-timeouts-overtime' && (
                    <p className="shell-hint manual-subs-hint">
                      {`Lineup changes will be available ${substitutionOpportunityPhrase(manualRoomProcedure(input.options))}.`}
                      {!input.options.halves &&
                        ' This round has no breaks configured, so only timeouts and checkpoints qualify.'}
                    </p>
                  )}
                </fieldset>

                <SectionErrors problems={problemsIn('options')} show={showErrors} anchor={optionsErrors} />
              </div>
            </details>
          </details>
        </section>

        <section className="shell-section">
          <div className="manual-field">
            <label className="shell-label" htmlFor="manual-label">
              Name for this game (optional)
            </label>
            <input
              id="manual-label"
              className="shell-input"
              type="text"
              autoComplete="off"
              placeholder={defaultManualGameLabel}
              value={input.gameLabel}
              onChange={(event) => set({ gameLabel: event.target.value })}
            />
          </div>
        </section>

        {startError !== '' && (
          <p className="shell-warning" role="alert">
            {startError}
          </p>
        )}
        {draftSaveState === 'saved' && (
          <p className="shell-hint">Draft saved on this device while you type.</p>
        )}
        {draftSaveState === 'failed' && (
          <p className="shell-warning" role="status">
            This browser could not save the draft while you type. Keep this tab open or repair storage before
            leaving.
          </p>
        )}
        <div className="shell-actions manual-actions">
          <button type="submit" className="shell-button is-primary" disabled={starting}>
            {starting ? pendingLabel : primaryLabel}
          </button>
          <button type="button" className="shell-button" onClick={onCancel}>
            Cancel
          </button>
        </div>
      </form>
    </>
  );
}

/**
 * The points a round stops at.
 *
 * # Rows, not a comma-separated box
 *
 * "5, 10, 15" is faster to type and worse to live with: it cannot carry the name the tournament uses
 * for each break, and a typo in it is a parse error rather than a field with something wrong in it.
 * The scorer shows these names — a room at "End of set 1" is being told where it is, a room told
 * "Halftime" after tossup 5 of 24 is being told something false — so the name is worth a field.
 *
 * # Empty is a meaningful state
 *
 * No rows means the room takes one break wherever the moderator calls it, which is what every
 * procedure written before scheduled breaks existed says. So the list opens empty and says so, rather
 * than starting with a row that would quietly commit a practice game to a break after tossup 10.
 */
function ManualBreaksEditor(props: {
  breaks: IManualBreakInput[];
  substitutionPolicy: SubstitutionPolicy;
  onChange: (breaks: IManualBreakInput[] | undefined) => void;
}) {
  const { breaks, substitutionPolicy: policy, onChange } = props;

  const replace = (position: number, patch: Partial<IManualBreakInput>) =>
    onChange(breaks.map((row, index) => (index === position ? { ...row, ...patch } : row)));
  // Undefined rather than an empty array when the last row goes, so a procedure with no scheduled
  // breaks is indistinguishable from one that never had the field. See `manualRoomProcedure`.
  const remove = (position: number) => {
    const next = breaks.filter((_, index) => index !== position);
    onChange(next.length === 0 ? undefined : next);
  };

  return (
    <fieldset className="manual-fieldset manual-breaks" aria-labelledby="manual-breaks-legend">
      <legend className="shell-label">
        <span className="label-with-help">
          <span id="manual-breaks-legend">Scheduled breaks</span>
          <HelpTooltip label="Explain automatic break timing">
            Add the exact tossup numbers where QBSheet should pause automatically. Leave the list empty when
            the moderator decides when to call the break.
          </HelpTooltip>
        </span>
      </legend>
      <p className="shell-hint manual-breaks-hint">
        The tossups this round stops after. Leave this empty for a single break the moderator calls.
        {policy === 'breaks-timeouts-overtime' && ' These are the points the lineup may change at.'}
      </p>

      {breaks.length === 0 && <p className="shell-hint">No scheduled breaks.</p>}

      {breaks.map((row, position) => (
        <div key={row.key} className="manual-break-row">
          <div className="manual-break-field">
            <label className="shell-label" htmlFor={`manual-break-after-${row.key}`}>
              After tossup
            </label>
            <input
              id={`manual-break-after-${row.key}`}
              className="shell-input manual-number"
              type="number"
              inputMode="numeric"
              min={1}
              max={maximumRoomBreakTossup}
              step={1}
              value={row.afterTossup === undefined ? '' : String(row.afterTossup)}
              onChange={(event) => replace(position, { afterTossup: numberValue(event.target.value) })}
            />
          </div>
          <div className="manual-break-field manual-break-field-grow">
            <label className="shell-label" htmlFor={`manual-break-label-${row.key}`}>
              Name (optional)
            </label>
            <input
              id={`manual-break-label-${row.key}`}
              className="shell-input"
              type="text"
              autoComplete="off"
              maxLength={maximumRoomBreakLabelLength}
              placeholder={`Break ${position + 1}`}
              value={row.label}
              onChange={(event) => replace(position, { label: event.target.value })}
            />
          </div>
          <button
            type="button"
            className="shell-button manual-break-remove"
            // The row is identified by what it says, not by its position: "Remove break 2" is the same
            // words on every row after one is deleted, and a screen reader user would be pressing a
            // button whose name no longer describes what it removes.
            aria-label={`Remove the break after tossup ${row.afterTossup ?? position + 1}`}
            onClick={() => remove(position)}
          >
            Remove
          </button>
        </div>
      ))}

      {breaks.length < maximumRoomBreaks && (
        <button
          type="button"
          className="shell-button manual-break-add"
          onClick={() => onChange([...breaks, newManualBreak()])}
        >
          Add a break
        </button>
      )}
    </fieldset>
  );
}

/**
 * One group's complaints, under the fields that produced them.
 *
 * Focusable so a refused submission can land on it, and `role="alert"` so a screen reader is told
 * without having to be moved. Not rendered at all until something has been submitted, because a
 * form that complains about a team name before anybody has typed one is shouting at the empty room.
 */
function SectionErrors(props: {
  problems: string[];
  show: boolean;
  anchor: RefObject<HTMLDivElement | null>;
}) {
  const { problems, show, anchor } = props;
  if (!show || problems.length === 0) return null;
  return (
    <div className="shell-errors" role="alert" tabIndex={-1} ref={anchor}>
      <ul>
        {problems.map((problem) => (
          <li key={problem}>{problem}</li>
        ))}
      </ul>
    </div>
  );
}
