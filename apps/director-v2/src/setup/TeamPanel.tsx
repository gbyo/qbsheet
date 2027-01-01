import { useEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react';
import type { SetupDivision, SetupTeam, Tag } from '@qbsheet/hub-types';
import { Button } from '@qbsheet/ui';
import { useGo } from '../Answers';
import { seen } from '../hub';
import { Icon } from '../ui/Icon';
import { count } from '../ui/words';
import { player } from './readFile';
import { putRight, same, type Line } from './renames';

const TEAM_TAGS: [Tag, string][] = [
  ['small-school', 'Small school'],
  ['junior-varsity', 'Junior varsity'],
  ['undergraduate', 'Undergraduate'],
  ['division-two', 'Division II'],
];
const PLAYER_TAGS: [Tag, string][] = [
  ['undergraduate', 'UG'],
  ['division-two', 'D2'],
];
const NOBODY: Line = { name: '', grade: '', tags: [] };

/** The players, then empty lines to type in: always one, and at least four in all. */
function lines(players: Line[]): Line[] {
  const filled = players.filter((p) => p.name || p.grade);
  return [...filled, ...Array.from({ length: Math.max(1, 4 - filled.length) }, () => NOBODY)];
}

/**
 * One team, always open for typing. Enter moves down a line, and on an empty line it moves to the next
 * team, so a whole field can be typed without touching the mouse. Leaving the team saves it.
 */
export function TeamPanel({
  team,
  locked,
  divisions,
  focus,
  next,
  onNext,
}: {
  team: SetupTeam;
  locked: boolean;
  /** Those it can move to. Empty when there are none, or it is too late. */
  divisions: SetupDivision[];
  /** Put the cursor on the first empty line. */
  focus: boolean;
  next: string | null;
  onNext: () => void;
}) {
  const { go } = useGo();
  const [name, setName] = useState(team.name);
  const [tags, setTags] = useState(team.tags);
  const opened = () => team.players.map((p) => ({ ...p, was: p.name }));
  const [players, setPlayers] = useState(() => lines(opened()));
  const [awards, setAwards] = useState(
    () => team.tags.length > 0 || team.players.some((p) => p.tags.length > 0),
  );
  const panel = useRef<HTMLElement>(null);
  const [changed, setChanged] = useState(false);
  const since = useRef(0);
  const touch = () => {
    if (!changed) since.current = seen();
    setChanged(true);
  };

  // Undo, or another window, can change the team while it is open here.
  const sent = JSON.stringify([team.name, team.tags, team.players]);
  const [shown, setShown] = useState(sent);
  if (sent !== shown) {
    setShown(sent);
    if (!changed) {
      setName(team.name);
      setTags(team.tags);
      setPlayers(lines(opened()));
    }
  }

  const games = (p: Line) => team.played.find((x) => p.was && same(x.name, p.was))?.games ?? 0;
  // Every changed name is sent: a player's first game may still be on its way from a room.
  const renamed = players.filter((p) => p.name.trim() && p.was && p.name.trim() !== p.was);
  /** Those with finished games, which change too. */
  const played = renamed.filter((p) => games(p) > 0);

  const save = () => {
    if (!changed) return;
    setChanged(false);
    const right = putRight(players, renamed);
    void go({ do: 'set-team', team: team.id, name, tags, ...right }, since).then((ok) => {
      // Keep what was typed, so it can be put right.
      if (!ok) setChanged(true);
    });
  };
  const latest = useRef(save);
  useEffect(() => {
    latest.current = save;
  });
  useEffect(() => () => latest.current(), []);

  const field = (at: number) =>
    panel.current?.querySelectorAll<HTMLInputElement>('.player-name').item(at) ?? null;
  useEffect(() => {
    if (focus) field(players.findIndex((p) => !p.name))?.focus();
    // Only when it is asked for, which can be just after the team opens. Not as players are typed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus]);

  const change = (at: number, to: Partial<Line>) => {
    touch();
    const all = players.map((p, i) => (i === at ? { ...p, ...to } : p));
    setPlayers(all[all.length - 1].name ? [...all, NOBODY] : all);
  };
  const enter = (e: KeyboardEvent, at: number) => {
    if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
    e.preventDefault();
    if (players[at].name.trim()) field(at + 1)?.focus();
    else if (next) onNext();
  };
  /** A list pasted into one line becomes a line for each player. */
  const paste = (e: ClipboardEvent, at: number) => {
    const pasted = e.clipboardData
      .getData('text')
      .split(/\r?\n/)
      .filter((l) => l.trim());
    if (pasted.length < 2) return;
    e.preventDefault();
    touch();
    const added = pasted.map((l) => {
      const [who, grade = ''] = l.split('\t').map((x) => x.trim());
      return grade ? { ...NOBODY, name: who, grade } : player(who);
    });
    setPlayers(lines([...players.slice(0, at), ...added, ...players.slice(at + 1)]));
  };
  const toggle = (all: Tag[], tag: Tag) => (all.includes(tag) ? all.filter((t) => t !== tag) : [...all, tag]);

  return (
    <section
      className="team-panel"
      ref={panel}
      aria-label={team.name}
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && save()}
    >
      <label className="team-title">
        <span>Team</span>
        <input
          className="input"
          value={name}
          onChange={(e) => {
            touch();
            setName(e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') field(0)?.focus();
          }}
        />
      </label>
      {divisions.length > 0 && (
        <label className="team-title">
          <span>Division</span>
          <select
            className="input"
            value={team.division ?? ''}
            onChange={(e) =>
              void go({
                do: 'assign-teams',
                teams: [team.id],
                division: Number(e.target.value),
                order: null,
                force: false,
              })
            }
          >
            {divisions.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <table className="players-entry">
        <thead>
          <tr>
            <th scope="col">Players</th>
            <th scope="col">Grade</th>
            {awards &&
              PLAYER_TAGS.map(([tag, label]) => (
                <th key={tag} scope="col" className="tick">
                  {label}
                </th>
              ))}
          </tr>
        </thead>
        <tbody>
          {players.map((p, i) => (
            <tr key={i}>
              <td>
                <input
                  className="input player-name"
                  aria-label={`Player ${i + 1}`}
                  spellCheck={false}
                  value={p.name}
                  onChange={(e) => change(i, { name: e.target.value })}
                  onKeyDown={(e) => enter(e, i)}
                  onPaste={(e) => paste(e, i)}
                />
              </td>
              <td>
                <input
                  className="input player-grade"
                  aria-label={`Grade of player ${i + 1}`}
                  value={p.grade}
                  onChange={(e) => change(i, { grade: e.target.value })}
                  onKeyDown={(e) => enter(e, i)}
                />
              </td>
              {awards &&
                PLAYER_TAGS.map(([tag, label]) => (
                  <td key={tag} className="tick">
                    <input
                      type="checkbox"
                      aria-label={`${label}, player ${i + 1}`}
                      checked={p.tags.includes(tag)}
                      disabled={!p.name}
                      onChange={() => change(i, { tags: toggle(p.tags, tag) })}
                    />
                  </td>
                ))}
            </tr>
          ))}
        </tbody>
      </table>
      {played.length > 0 && (
        <ul className="renames" role="status">
          {played.map((p) => {
            const twin = players.find((x) => x !== p && same(x.name, p.name));
            return (
              <li key={p.was}>
                {twin
                  ? `${p.was} and ${twin.name.trim()} will count as one player`
                  : `${p.was} becomes ${p.name.trim()}`}
                , in {count(games(p), 'finished game')} too.
              </li>
            );
          })}
        </ul>
      )}
      {awards ? (
        <fieldset className="awards">
          <legend>This team counts as</legend>
          {TEAM_TAGS.map(([tag, label]) => (
            <label key={tag} className="check">
              <input
                type="checkbox"
                checked={tags.includes(tag)}
                onChange={() => {
                  touch();
                  setTags(toggle(tags, tag));
                }}
              />
              {label}
            </label>
          ))}
        </fieldset>
      ) : (
        <button type="button" className="link" onClick={() => setAwards(true)}>
          Mark small school, JV, undergraduate or Division II
        </button>
      )}
      <footer>
        {!team.dropped && (
          <Button variant="quiet" onPress={() => void go({ do: 'remove-team', team: team.id, force: false })}>
            {locked ? 'This team has left' : 'Remove team'}
          </Button>
        )}
        {next && (
          <Button onPress={onNext}>
            {next} <Icon name="next" />
          </Button>
        )}
      </footer>
      <p className="muted">
        <small>
          Press Enter for the next player, and again on an empty line for the next team. Changes save by
          themselves.
        </small>
      </p>
    </section>
  );
}
