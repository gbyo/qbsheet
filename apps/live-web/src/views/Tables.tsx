/**
 * Standings and Stats.
 *
 * Both render whatever tables Director published, at whatever scopes it advertised. Neither knows what a column means.
 * Adding a statistic in Director makes it appear here with no change to this file, which is the point of the dynamic
 * table.
 */

import { useState } from 'react';
import type { QbliveSnapshot } from '@qbsheet/qblive-protocol';
import { DataTable, ScopePicker } from '../components/DataTable';
import { placementForTeam } from '../state/derive';

export function Standings({
  snapshot,
  followedTeamId,
}: {
  snapshot: QbliveSnapshot;
  followedTeamId: string | null;
}) {
  const [chosen, setChosen] = useState<string | null>(null);
  const tables = snapshot.standings;
  const table =
    tables.find((entry) => entry.scope === chosen) ??
    (followedTeamId ? placementForTeam(snapshot, followedTeamId)?.table : undefined) ??
    tables.find((entry) => entry.scope === 'overall') ??
    tables[0];
  return (
    <>
      <header className="page-head">
        <h2>Standings</h2>
        {table && <ScopePicker tables={tables} scope={table.scope} onScope={setChosen} />}
      </header>
      {table ? (
        <DataTable table={table} followedTeamId={followedTeamId} selectedPlayerId={null} />
      ) : (
        <p className="empty">Standings appear after the first round starts.</p>
      )}
    </>
  );
}

export function Stats({
  snapshot,
  followedTeamId,
  selectedPlayerId,
}: {
  snapshot: QbliveSnapshot;
  followedTeamId: string | null;
  selectedPlayerId: string | null;
}) {
  const [scope, setScope] = useState<string>('overall');
  const tables = snapshot.statistics;
  // Grouped by title, so "Team statistics" and "Individual statistics" become separate sections and the scopes apply
  // within each. A tournament that publishes neither shows neither.
  const titles = [...new Set(tables.map((table) => table.title))];
  return (
    <>
      <header className="page-head">
        <h2>Stats</h2>
        <ScopePicker tables={tables} scope={scope} onScope={setScope} />
      </header>
      {titles.map((title) => {
        const forTitle = tables.filter((table) => table.title === title);
        const table = forTitle.find((entry) => entry.scope === scope) ?? forTitle[0];
        return (
          <section key={title}>
            <h3>{title}</h3>
            <DataTable table={table} followedTeamId={followedTeamId} selectedPlayerId={selectedPlayerId} />
          </section>
        );
      })}
    </>
  );
}
