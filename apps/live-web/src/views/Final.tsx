/** What the page shows once the director has said that these are the final results. */

import type { QbliveDataTable, QbliveSnapshot } from '@qbsheet/qblive-protocol';
import { DataTable } from '../components/DataTable';
import {
  AWARDS,
  champions,
  finalTable,
  pick,
  placementForTeam,
  recordForTeam,
  teamName,
} from '../state/derive';
import { formatDate, ordinal } from '../state/format';
import { teamLink } from '../state/route';
import { Announcement } from './Home';

const TOP = 5;

/** Who won, by name, each of them opening. */
export function Champions({ snapshot }: { snapshot: QbliveSnapshot }) {
  const winners = champions(snapshot);
  if (winners.length === 0) return null;
  const apart = winners.some((winner) => winner.group);
  return (
    <section className="champion" aria-labelledby="champion-title">
      <p id="champion-title">{apart ? 'Winners' : winners.length > 1 ? 'Co-champions' : 'Champion'}</p>
      {winners.map(({ teamId, group }) => (
        <div key={teamId}>
          <h3>
            <a href={teamLink(teamId)}>{teamName(snapshot, teamId)}</a>
          </h3>
          <p>{[group, recordForTeam(snapshot, teamId)].filter(Boolean).join(', ')}</p>
        </div>
      ))}
    </section>
  );
}

/** The top scorers of the whole day, with the one number that ranks them. */
function topScorers(snapshot: QbliveSnapshot): QbliveDataTable | null {
  const table = snapshot.statistics.find(
    (entry) => entry.scope === 'overall' && entry.rows.some((row) => row.playerId),
  );
  if (!table) return null;
  // Points per game, unless the tournament counts only per tossup.
  const rate = ['ppg', 'pptuh'].find((id) => {
    const at = table.columns.findIndex((column) => column.id === id);
    return table.rows.some((row) => typeof row.cells[at]?.value === 'number');
  });
  const some = pick(table, (column) => ['rank', 'player', 'team', rate].includes(column.id));
  return { ...some, rows: some.rows.slice(0, TOP) };
}

export function Final({
  snapshot,
  now,
  followedTeamIds,
  selectedPlayerId,
  onChoose,
}: {
  snapshot: QbliveSnapshot;
  now: Date;
  followedTeamIds: string[];
  selectedPlayerId: string | null;
  onChoose: () => void;
}) {
  const { venue, date } = snapshot.tournament;
  const when = formatDate(date);
  const winners = champions(snapshot);
  const table = finalTable(snapshot);
  const standings =
    table && pick(table, (column) => ['rank', 'team', 'record', 'ppg', 'ppb'].includes(column.id));
  // The director's awards say more than a list of the top scorers does.
  const awards = snapshot.statistics.filter((entry) => entry.scope === AWARDS);
  const players = awards.length > 0 ? null : topScorers(snapshot);
  // A champion who is followed is already at the top.
  const others = followedTeamIds.filter((teamId) => !winners.some((winner) => winner.teamId === teamId));
  return (
    <>
      <header className="page-head">
        <div>
          <h2>Final results</h2>
          {(when || venue) && <p className="muted">{[when, venue].filter(Boolean).join(' · ')}</p>}
        </div>
        <button type="button" onClick={onChoose}>
          {followedTeamIds.length > 0 ? 'Choose teams' : 'Follow a team'}
        </button>
      </header>
      <Announcement snapshot={snapshot} teamIds={followedTeamIds} now={now} />
      <Champions snapshot={snapshot} />
      {others.length > 0 && (
        <section aria-labelledby="yours-title">
          <h3 id="yours-title">{others.length > 1 ? 'Your teams' : 'Your team'}</h3>
          <div className="rows">
            {others.map((teamId) => {
              const place = placementForTeam(snapshot, teamId);
              return (
                <a className="row plain" key={teamId} href={teamLink(teamId)}>
                  <div className="row-main">
                    <div className="row-title">{teamName(snapshot, teamId)}</div>
                    <div className="row-sub">{recordForTeam(snapshot, teamId)}</div>
                  </div>
                  <div className="row-score">{place && ordinal(place.rank)}</div>
                </a>
              );
            })}
          </div>
        </section>
      )}
      {awards.map((award) => (
        <section key={award.id} aria-labelledby={award.id}>
          <h3 id={award.id}>{award.title}</h3>
          <DataTable table={award} followedTeamIds={followedTeamIds} selectedPlayerId={selectedPlayerId} />
        </section>
      ))}
      {standings && (
        <section aria-labelledby="final-standings-title">
          <h3 id="final-standings-title">Standings</h3>
          <DataTable table={standings} followedTeamIds={followedTeamIds} />
        </section>
      )}
      {players && (
        <section aria-labelledby="top-title">
          <h3 id="top-title">Top scorers</h3>
          <DataTable table={players} followedTeamIds={followedTeamIds} selectedPlayerId={selectedPlayerId} />
        </section>
      )}
    </>
  );
}
