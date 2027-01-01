/**
 * First launch.
 *
 * Scan → pick a team → optionally pick a player → done. No account, no email, no password, no
 * profile, no role picker, no tutorial. Following a team is personalization stored on this device;
 * it grants nothing and proves nothing about who is holding the phone.
 */

import { useMemo, useState } from 'react';
import type { QbliveSnapshot } from '@qbsheet/qblive-protocol';
import { divisionOf, playersOf, teamName } from '../state/derive';

export function FollowTeam({
  snapshot,
  followed,
  onFollow,
  onEveryone,
}: {
  snapshot: QbliveSnapshot;
  /** The teams they follow already. The first time there are none, and one tap is enough. */
  followed: string[];
  onFollow: (teamIds: string[]) => void;
  onEveryone: () => void;
}) {
  const [query, setQuery] = useState('');
  const [chosen, setChosen] = useState(followed);
  const several = followed.length > 0;
  const teams = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const sorted = [...snapshot.teams].sort((left, right) => left.name.localeCompare(right.name));
    return needle ? sorted.filter((team) => team.name.toLowerCase().includes(needle)) : sorted;
  }, [snapshot.teams, query]);
  const about = (team: QbliveSnapshot['teams'][number]) => {
    const more = [divisionOf(snapshot, team.id)?.name, team.seed !== null && `Seed ${team.seed}`].filter(
      Boolean,
    );
    return (
      <>
        <span className="row-title">{team.name}</span>
        {more.length > 0 && <span className="row-sub">{more.join(' · ')}</span>}
      </>
    );
  };

  return (
    <div className="gate">
      <h1>{several ? 'Choose teams' : snapshot.tournament.name}</h1>
      <p className="lede">
        {several ? 'Select one or more teams to follow.' : 'Pick a team to follow, or see every game.'}
      </p>
      <button type="button" className="wide" onClick={onEveryone}>
        See the whole tournament
      </button>
      {snapshot.teams.length > 12 && (
        <p className="search">
          <label className="skip-link" htmlFor="team-search">
            Search teams
          </label>
          <input
            id="team-search"
            type="search"
            placeholder="Search teams"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </p>
      )}
      <div className="rows choice-list">
        {teams.map((team) =>
          several ? (
            <label key={team.id}>
              <input
                type="checkbox"
                checked={chosen.includes(team.id)}
                onChange={(event) =>
                  setChosen(
                    event.target.checked ? [...chosen, team.id] : chosen.filter((id) => id !== team.id),
                  )
                }
              />
              {about(team)}
            </label>
          ) : (
            <button key={team.id} type="button" onClick={() => onFollow([team.id])}>
              {about(team)}
            </button>
          ),
        )}
        {teams.length === 0 && <p className="empty">No teams match “{query}”.</p>}
      </div>
      {several && (
        <p className="done">
          <button
            type="button"
            className="primary"
            onClick={() => (chosen.length > 0 ? onFollow(chosen) : onEveryone())}
          >
            Done
          </button>
        </p>
      )}
    </div>
  );
}

/**
 * Optional player selection.
 *
 * Only offered when the tournament publishes rosters. Choosing a player highlights their rows and
 * shows their placement; it verifies nothing, unlocks nothing, and reveals nothing that was not
 * already public.
 */
export function SelectPlayer({
  snapshot,
  teamIds,
  selectedPlayerId,
  onSelect,
}: {
  snapshot: QbliveSnapshot;
  teamIds: string[];
  selectedPlayerId: string | null;
  onSelect: (playerId: string | null) => void;
}) {
  const teams = teamIds.filter((id) => playersOf(snapshot, id).length > 0);
  return (
    <div className="gate">
      <h1>Follow a player</h1>
      <p className="lede">Highlights their stats.</p>
      {teams.map((teamId) => (
        <section key={teamId}>
          {teams.length > 1 && <h3>{teamName(snapshot, teamId)}</h3>}
          <div className="rows choice-list">
            {playersOf(snapshot, teamId).map((player) => (
              <button
                key={player.id}
                type="button"
                aria-pressed={selectedPlayerId ? player.id === selectedPlayerId : undefined}
                onClick={() => onSelect(player.id)}
              >
                <span className="row-title">{player.name}</span>
              </button>
            ))}
          </div>
        </section>
      ))}
      <button type="button" className="wide" onClick={() => onSelect(null)}>
        {selectedPlayerId ? 'No player' : 'Not now'}
      </button>
    </div>
  );
}

/** Shown when the link is malformed, the tournament is gone, or the backend cannot be reached. */
export function Problem({
  title,
  detail,
  onRetry,
  secondaryLabel,
  onSecondary,
}: {
  title: string;
  detail: string;
  onRetry?: () => void;
  secondaryLabel?: string;
  onSecondary?: () => void;
}) {
  return (
    <div className="gate">
      <h1>{title}</h1>
      <p className="lede">{detail}</p>
      {onRetry && (
        <button type="button" className="primary wide" onClick={onRetry}>
          Try again
        </button>
      )}
      {secondaryLabel && onSecondary && (
        <button type="button" className="wide" onClick={onSecondary}>
          {secondaryLabel}
        </button>
      )}
    </div>
  );
}
