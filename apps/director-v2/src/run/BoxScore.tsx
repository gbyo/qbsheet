/** Players and bonuses, laid out like the paper scoresheet they are copied from. */
import { useEffect, useRef, type KeyboardEvent } from 'react';
import type { SheetView } from '@qbsheet/hub-types';
import { Icon } from '../ui/Icon';
import { count, points as minus } from '../ui/words';
import {
  bonusesHeard,
  bonusesVary,
  heardBy,
  number,
  partNames,
  playerPoints,
  total,
  withBlank,
  type Box,
  type BoxPlayer,
  type BoxTeam,
} from './box';

/** Enter goes down a column, as it does in a spreadsheet, and does not save half a scoresheet. */
function down(e: KeyboardEvent<HTMLElement>) {
  const field = e.target as HTMLElement;
  if (e.key !== 'Enter' || field.tagName !== 'INPUT') return;
  e.preventDefault();
  const cell = field.closest('td');
  const next = cell?.closest('tr')?.nextElementSibling?.children[(cell as HTMLTableCellElement).cellIndex];
  next?.querySelector('input')?.focus();
}

export function BoxScore({
  view,
  box,
  points,
  edited,
  fresh,
  onChange,
}: {
  view: SheetView;
  box: Box;
  /** The score at the top. */
  points: [number, number];
  edited: boolean;
  /** It was just asked for, so typing starts at the first player. */
  fresh: boolean;
  onChange: (box: Box) => void;
}) {
  const all = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (fresh) all.current?.querySelector<HTMLInputElement>('.box-team input')?.focus();
  }, [fresh]);
  const set = (to: Partial<Box>) => onChange({ ...box, ...to });
  const team = (i: number, to: Partial<BoxTeam>) =>
    set({ teams: box.teams.map((t, k) => (k === i ? { ...t, ...to } : t)) });
  return (
    // Enter pressed in any box moves down to the next player.
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <div className="box-score" role="group" aria-label="Scoresheet" ref={all} onKeyDown={down}>
      <div className="box-line">
        <Small label="Tossups read" value={box.tossups} onChange={(tossups) => set({ tossups })} />
        <Small label="In overtime" value={box.overtime} onChange={(overtime) => set({ overtime })} />
      </div>
      <div className="box-teams">
        {box.teams.map((t, i) => (
          <Team
            key={i}
            view={view}
            box={box}
            at={i}
            team={t}
            points={points[i]}
            onChange={(to) => team(i, to)}
          />
        ))}
      </div>
      <div className="box-line people">
        <label>
          Moderator
          <input
            className="input"
            value={box.moderator}
            onChange={(e) => set({ moderator: e.target.value })}
          />
        </label>
        <label>
          Scorekeeper
          <input
            className="input"
            value={box.scorekeeper}
            onChange={(e) => set({ scorekeeper: e.target.value })}
          />
        </label>
        <label>
          Notes
          <input className="input" value={box.notes} onChange={(e) => set({ notes: e.target.value })} />
        </label>
      </div>
      {view.questions && edited && (
        <p className="muted">Changing anyone’s answers removes this game’s record of each question.</p>
      )}
    </div>
  );
}

function Small(props: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <label className="small">
      {props.label}
      <input
        className="input"
        inputMode="numeric"
        value={props.value}
        onChange={(e) => props.onChange(e.target.value)}
      />
    </label>
  );
}

function Team({
  view,
  box,
  at,
  team,
  points,
  onChange,
}: {
  view: SheetView;
  box: Box;
  at: number;
  team: BoxTeam;
  points: number;
  onChange: (to: Partial<BoxTeam>) => void;
}) {
  const { rules, values } = view;
  const name = view.names[at];
  const player = (i: number, to: Partial<BoxPlayer>) =>
    onChange({
      players: withBlank(
        view,
        team.players.map((p, k) => (k === i ? { ...p, ...to } : p)),
      ),
    });
  const put = (counts: string[], i: number, value: string) => counts.map((c, k) => (k === i ? value : c));
  const sum = total(view, box, at);
  const heard = bonusesHeard(view, team);
  const listed = team.players.filter((p) => p.listed).length;
  return (
    <section className="box-team" aria-label={name}>
      <table>
        <thead>
          <tr>
            <th scope="col">{name}</th>
            <th scope="col" title="Tossups heard">
              Heard
            </th>
            {values.map((v) => (
              <th key={v} scope="col">
                {minus(v)}
              </th>
            ))}
            <th scope="col">Points</th>
          </tr>
        </thead>
        <tbody>
          {team.players.map((p, i) => {
            const who = p.name || 'another player';
            return (
              <tr key={i}>
                <td>
                  {p.listed ? (
                    p.name
                  ) : (
                    <input
                      className="input"
                      aria-label={`${name}, new player ${i + 1 - listed}`}
                      placeholder="Another player"
                      value={p.name}
                      onChange={(e) => player(i, { name: e.target.value })}
                    />
                  )}
                </td>
                <td>
                  <input
                    className="input"
                    inputMode="numeric"
                    aria-label={`Tossups heard, ${who}`}
                    placeholder={heardBy(box, p)}
                    value={p.heard}
                    onChange={(e) => player(i, { heard: e.target.value })}
                  />
                </td>
                {values.map((v, k) => (
                  <td key={v}>
                    <input
                      className="input"
                      inputMode="numeric"
                      aria-label={`${minus(v)}, ${who}`}
                      value={p.counts[k]}
                      onChange={(e) => player(i, { counts: put(p.counts, k, e.target.value) })}
                    />
                  </td>
                ))}
                <td>{heardBy(box, p) ? minus(playerPoints(view, p)) : ''}</td>
              </tr>
            );
          })}
          {number(box.overtime) > 0 && (
            <tr>
              <td colSpan={2}>Of those, in overtime</td>
              {values.map((v, k) => (
                <td key={v}>
                  <input
                    className="input"
                    inputMode="numeric"
                    aria-label={`${minus(v)} in overtime, ${name}`}
                    value={team.overtime[k]}
                    onChange={(e) => onChange({ overtime: put(team.overtime, k, e.target.value) })}
                  />
                </td>
              ))}
              <td />
            </tr>
          )}
        </tbody>
      </table>
      <div className="box-line">
        {rules.bonuses && (
          <Small
            label={bonusesVary(view) ? 'Bonus points' : `Points on ${count(heard, 'bonus', 'bonuses')}`}
            value={team.bonus}
            onChange={(bonus) => onChange({ bonus })}
          />
        )}
        {rules.bouncebacks && (
          <Small
            label="Bouncebacks"
            value={team.bounceback}
            onChange={(bounceback) => onChange({ bounceback })}
          />
        )}
        {bonusesVary(view) && (
          <Small label="Bonuses heard" value={team.bonuses} onChange={(bonuses) => onChange({ bonuses })} />
        )}
        {partNames(view).map((part, i) => (
          <Small
            key={part}
            label={part}
            value={team.lightning[i] ?? ''}
            onChange={(points) => onChange({ lightning: put(team.lightning, i, points) })}
          />
        ))}
      </div>
      <p className={sum === points ? 'adds-up' : 'adds-up wrong'}>
        <Icon name={sum === points ? 'check' : 'alert'} />
        Adds up to {minus(sum)}
        {sum !== points && `, not ${minus(points)}`}
      </p>
    </section>
  );
}
