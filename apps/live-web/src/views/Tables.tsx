/**
 * Standings and Stats.
 *
 * Both render whatever tables Director published, at whatever scopes it advertised. Neither knows what a column means.
 * Adding a statistic in Director makes it appear here with no change to this file, which is the point of the dynamic
 * table.
 */

import { useState, type ReactNode } from 'react';
import type { QbliveSnapshot } from '@qbsheet/qblive-protocol';
import { DataTable, Key, ScopePicker } from '../components/DataTable';
import { AWARDS, placementForTeam } from '../state/derive';

interface TablesProps {
  /** Of one division, if there are several. */
  snapshot: QbliveSnapshot;
  /** The switch between them. */
  picker: ReactNode;
  followedTeamIds: string[];
}

export function Standings({ snapshot, picker, followedTeamIds }: TablesProps) {
  const [chosen, setChosen] = useState<string | null>(null);
  const tables = snapshot.standings;
  const table =
    tables.find((entry) => entry.scope === chosen) ??
    followedTeamIds.map((id) => placementForTeam(snapshot, id)?.table).find(Boolean) ??
    tables.find((entry) => entry.scope === 'overall') ??
    tables[0];
  return (
    <>
      <header className="page-head">
        <h2>Standings</h2>
        {picker}
        {table && <ScopePicker tables={tables} scope={table.scope} onScope={setChosen} />}
      </header>
      {table ? (
        <>
          <DataTable table={table} followedTeamIds={followedTeamIds} />
          <Key tables={[table]} />
        </>
      ) : (
        <p className="empty">Standings appear after the first round starts.</p>
      )}
    </>
  );
}

export function Stats({
  snapshot,
  picker,
  followedTeamIds,
  selectedPlayerId,
}: TablesProps & { selectedPlayerId: string | null }) {
  const [chosen, setChosen] = useState<string | null>(null);
  // Awards have their place with the final results.
  const tables = snapshot.statistics.filter((table) => table.scope !== AWARDS);
  const scope = (
    tables.find((table) => table.scope === chosen) ??
    tables.find((table) => table.scope === 'overall') ??
    tables[0]
  )?.scope;
  // Only what covers the chosen games. A table for the whole day under "Playoffs" would be read as the playoffs'.
  const shown = tables.filter((table) => table.scope === scope);
  return (
    <>
      <header className="page-head">
        <h2>Stats</h2>
        {picker}
        <ScopePicker tables={tables} scope={scope} onScope={setChosen} />
      </header>
      {shown.length === 0 && <p className="empty">No stats yet.</p>}
      {shown.map((table) => (
        <section key={table.id}>
          <h3>{table.title}</h3>
          <DataTable table={table} followedTeamIds={followedTeamIds} selectedPlayerId={selectedPlayerId} />
        </section>
      ))}
      <Key tables={shown} />
    </>
  );
}
