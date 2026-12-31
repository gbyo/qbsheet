/** One game: the score, and how each side got its points. */

import { useEffect, useState } from 'react';
import type { QbliveClient, QbliveGameBox, QbliveSnapshot } from '@qbsheet/qblive-protocol';
import { DataTable, Key } from '../components/DataTable';
import { gameLine, resultFor, roomName, teamName } from '../state/derive';
import { formatTime } from '../state/format';
import { teamLink } from '../state/route';
import { Back } from './Home';

export function Game({
  snapshot,
  gameId,
  client,
  followedTeamIds,
  selectedPlayerId,
  onBack,
}: {
  snapshot: QbliveSnapshot;
  gameId: string;
  client: QbliveClient | null;
  followedTeamIds: string[];
  selectedPlayerId: string | null;
  onBack: () => void;
}) {
  const game = snapshot.schedule.find((entry) => entry.id === gameId);
  const result = resultFor(snapshot, gameId);
  const { box, failed, retry } = useBox(client, gameId, result?.box);
  if (!game)
    return (
      <>
        <Back onBack={onBack} />
        <p className="empty">Game not found</p>
      </>
    );
  const { live, scoreOf, leading } = gameLine(snapshot, game);
  const tossups = live?.tossupsRead ?? box?.tossups;
  const about = [
    result?.outcome === 'forfeit' && 'Forfeit',
    game.state === 'cancelled' && 'Cancelled',
    roomName(snapshot, game.roomId),
    game.state === 'upcoming' && formatTime(game.scheduledStart, snapshot.tournament.timeZone),
    live ? tossups !== undefined && `Tossup ${tossups}` : tossups && `${tossups} tossups`,
    box?.overtime && 'Overtime',
  ].filter(Boolean);
  return (
    <>
      <Back onBack={onBack} />
      <header className="page-head">
        <h2>{[game.roundName, game.poolName].filter(Boolean).join(' · ')}</h2>
      </header>
      <section className="next" aria-label="Score">
        {game.state === 'live' && (
          <p className="kicker">
            <span className="playing">Playing now</span>
          </p>
        )}
        <div className="big-score">
          {game.teamIds.map((teamId) => (
            <p key={teamId} className="side" data-leading={leading === teamId}>
              <a className="plain side-name" href={teamLink(teamId)}>
                {teamName(snapshot, teamId)}
              </a>
              {scoreOf(teamId) !== null && <span className="side-score">{scoreOf(teamId)}</span>}
            </p>
          ))}
        </div>
        {about.length > 0 && <p className="next-detail">{about.join(' · ')}</p>}
      </section>
      {failed && (
        <p className="empty">
          {box ? 'These stats are out of date.' : 'Stats failed to load.'}{' '}
          <button type="button" className="link" onClick={retry}>
            Try again
          </button>
        </p>
      )}
      {box?.tables.map((table) => (
        <section key={table.id}>
          <h3>{table.title}</h3>
          <DataTable table={table} followedTeamIds={followedTeamIds} selectedPlayerId={selectedPlayerId} />
        </section>
      ))}
      {box && <Key tables={box.tables} />}
      {!box && !failed && result?.box && <p className="empty">Loading stats…</p>}
      {result && !result.box && result.outcome === 'played' && <p className="empty">No stats available</p>}
    </>
  );
}

/** Kept while the page is open, and never saved: the director may take players' names off. */
const kept = new Map<string, { version: string; box: QbliveGameBox }>();

/** A game's box score, asked for again when the results say that it changed. */
function useBox(client: QbliveClient | null, gameId: string, version: string | undefined) {
  const key = `${client?.publicationId}/${gameId}`;
  const [, setLoaded] = useState(0);
  const [failed, setFailed] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (!client || !version || kept.get(key)?.version === version) return;
    const asked = new AbortController();
    client
      .game(gameId, asked.signal)
      .then((box) => {
        kept.set(key, { version, box });
        if (!asked.signal.aborted) setLoaded((n) => n + 1);
      })
      .catch(() => {
        if (!asked.signal.aborted) setFailed(`${key}/${version}`);
      });
    return () => asked.abort();
  }, [client, gameId, key, version, tries]);
  return {
    // While a newer one loads, the last one is better than nothing.
    box: version ? kept.get(key)?.box : undefined,
    failed: failed === `${key}/${version}`,
    retry: () => {
      setFailed(null);
      setTries((n) => n + 1);
    },
  };
}
