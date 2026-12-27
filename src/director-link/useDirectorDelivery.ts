/**
 * Makes sure every finished game reaches Director, and marks it once it has.
 *
 * Submitting already queues the result. This covers the moment between the two saves: if the page
 * closed after the scoresheet was saved but before the result was queued, it is queued here.
 */
import { useEffect, useRef } from 'react';
import type { GameStore, IStoredGameRecord } from '../game/GameStore';
import { isActive } from '../game/GameStore';
import { directorGameOf } from './directorGame';
import { GameWriter } from './GameWriter';
import type { Room } from './useRoomLink';

function points(qbj: object): [number, number] | null {
  const teams = (qbj as { match_teams?: { points?: unknown }[] }).match_teams;
  const [a, b] = [teams?.[0]?.points, teams?.[1]?.points];
  return typeof a === 'number' && typeof b === 'number' ? [a, b] : null;
}

export function useDirectorDelivery(
  room: Room,
  store: GameStore | null,
  records: IStoredGameRecord[],
  onChanged: () => void,
) {
  const checked = useRef(new Set<string>());
  const { link, state } = room;
  useEffect(() => {
    if (!link || !store) return;
    void (async () => {
      for (const record of records) {
        const mine = directorGameOf(record.package);
        const qbj = record.finalQbj;
        if (!mine || mine.tournament !== link.tournamentId || isActive(record) || !qbj) continue;
        const version = `${record.id}@${record.completedAt}`;
        if (!checked.current.has(version)) {
          checked.current.add(version);
          const last = (await link.recorded(mine.game)).filter((o) => o.op === 'final').at(-1);
          const score = points(qbj);
          if (score && JSON.stringify(last?.qbj) !== JSON.stringify(qbj)) {
            await new GameWriter(link, mine.game, record.package.scorekeeperFormat).final(qbj, score);
          }
        }
        if (record.serverDelivery !== 'sent' && link.delivered(mine.game)) {
          await store.update(record.id, { serverDelivery: 'sent' });
          onChanged();
        }
      }
    })().catch(() => {});
  }, [link, store, records, onChanged, state.unsent]);
}
