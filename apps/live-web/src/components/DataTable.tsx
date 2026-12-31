/**
 * A Director-defined table, rendered without understanding it.
 *
 * The client knows nothing about what the columns mean. It knows how to align a number, how to
 * highlight the followed teams, and how to fall back to the server's `display` string for a column
 * kind it has never heard of — which is what lets a new Director statistic appear here without a
 * release. See `docs/QBLIVE.md#10-dynamic-tables`.
 */

import type { QbliveCell, QbliveColumn, QbliveDataTable, QbliveDivision } from '@qbsheet/qblive-protocol';
import { cellText } from '../state/format';
import { teamLink } from '../state/route';

const numericKinds = new Set(['integer', 'decimal', 'percentage', 'record', 'rank', 'score']);

function alignmentClass(column: QbliveColumn): string {
  if (column.alignment === 'trailing') return 'numeric';
  if (column.alignment === 'center') return 'center';
  if (column.alignment === 'leading') return '';
  // Unknown kinds fall through to leading, which is the safe default for arbitrary text.
  return numericKinds.has(column.kind) ? 'numeric' : '';
}

export function DataTable({
  table,
  followedTeamIds,
  selectedPlayerId = null,
}: {
  table: QbliveDataTable;
  followedTeamIds: string[];
  selectedPlayerId?: string | null;
}) {
  if (table.rows.length === 0) {
    return <p className="empty">No {table.title.toLowerCase()} yet.</p>;
  }
  // The name stays in view while the numbers scroll.
  const named = (...kinds: string[]) => table.columns.findIndex((column) => kinds.includes(column.kind));
  const name = named('player', 'team') === -1 ? named('text') : named('player', 'team');
  return (
    // A wide statistics table scrolls horizontally, and a scroll container that cannot take focus
    // cannot be scrolled from a keyboard at all. `role="region"` with a label is the pattern the
    // ARIA authoring practices give for exactly this; the lint rule only knows that a `div` is not
    // natively interactive.
    <div
      className="table-wrap"
      // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
      tabIndex={0}
      role="region"
      aria-label={table.scopeLabel ? `${table.title}, ${table.scopeLabel}` : table.title}
    >
      <table>
        <caption className="skip-link">
          {table.scopeLabel ? `${table.title} — ${table.scopeLabel}` : table.title}
        </caption>
        <thead>
          <tr>
            {table.columns.map((column, index) => (
              <th
                key={column.id}
                scope="col"
                className={`${alignmentClass(column)} ${index === name ? 'sticky-name' : ''}`.trim()}
                title={column.description}
                abbr={column.description}
              >
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((row) => {
            const highlighted =
              (row.teamId !== undefined &&
                row.playerId === undefined &&
                followedTeamIds.includes(row.teamId)) ||
              (row.playerId !== undefined &&
                (row.playerId === selectedPlayerId ||
                  // Without a player of their own to look for, their team's players stand out.
                  (!selectedPlayerId && row.teamId !== undefined && followedTeamIds.includes(row.teamId))));
            return (
              <tr key={row.id} className={highlighted ? 'is-followed' : undefined}>
                {row.cells.map((cell, index) => {
                  const column = table.columns[index];
                  return (
                    <td
                      key={column.id}
                      className={`${alignmentClass(column)} ${index === name ? 'sticky-name' : ''}`.trim()}
                    >
                      <Cell cell={cell} column={column} />
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Cell({ cell, column }: { cell: QbliveCell; column: QbliveColumn }) {
  const text = cellText(cell, column.precision);
  if (column.kind !== 'team' || !cell.entityId) return text;
  return (
    <a className="plain" href={teamLink(cell.entityId)}>
      {text}
    </a>
  );
}

/** What the short names above the columns stand for. A phone has no pointer to rest on them. */
export function Key({ tables }: { tables: QbliveDataTable[] }) {
  const named = new Map<string, string>();
  for (const { label, description } of tables.flatMap((table) => table.columns)) {
    if (description && description !== label && !named.has(label)) named.set(label, description);
  }
  // "Place" and "Team" need no explaining.
  named.delete('#');
  if (named.size === 0) return null;
  return (
    <details className="key">
      <summary>Stat key</summary>
      <dl>
        {[...named].map(([label, description]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{description}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

/** Which division the page is about. */
export function DivisionPicker({
  divisions,
  at,
  onChange,
}: {
  divisions: QbliveDivision[];
  at: string | undefined;
  onChange: (id: string) => void;
}) {
  if (divisions.length <= 1) return null;
  return (
    <div className="scopes divisions" role="group" aria-label="Division">
      {divisions.map(({ id, name }) => (
        <button key={id} type="button" aria-pressed={id === at} onClick={() => onChange(id)}>
          {name}
        </button>
      ))}
    </div>
  );
}

/** A row of scope chips, for tables published at more than one scope. */
export function ScopePicker({
  tables,
  scope,
  onScope,
}: {
  tables: QbliveDataTable[];
  scope: string;
  onScope: (scope: string) => void;
}) {
  const scopes = [
    ...new Map(tables.map((table) => [table.scope, table.scopeLabel ?? table.scope])).entries(),
  ];
  if (scopes.length <= 1) return null;
  return (
    <div className="scopes" role="group" aria-label="Scope">
      {scopes.map(([id, label]) => (
        <button key={id} type="button" aria-pressed={id === scope} onClick={() => onScope(id)}>
          {label}
        </button>
      ))}
    </div>
  );
}
