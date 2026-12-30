/**
 * Makes sure every finished game reaches Director, and marks it once it has.
 *
 * Submitting already queues the result. This covers the moment between the two saves: if the page
 * closed after the scoresheet was saved but before the result was queued, it is queued here.
 */
import { useEffect, useRef } from 'react';
import type { GameStore, IStoredGameRecord } from '../game/GameStore';
import { isActive } from '../game/GameStore';
import deriveGame from '../scoring/deriveGame';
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
  /** Finals known to be saved for sending, and those being looked at now. */
  const checked = useRef(new Set<string>());
  const busy = useRef(new Set<string>());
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
          if (busy.current.has(version)) continue;
          busy.current.add(version);
          try {
            const last = (await link.recorded(mine.game)).filter((o) => o.op === 'final').at(-1);
            const score = points(qbj);
            if (!score) continue;
            if (JSON.stringify(last?.qbj) !== JSON.stringify(qbj)) {
              const { scorekeeperFormat } = record.package;
              const protest = deriveGame(scorekeeperFormat, record.setup, record.events).protests.some(
                (p) => p.status === 'open',
              );
              await new GameWriter(link, mine.game, scorekeeperFormat).final(qbj, score, protest);
            }
            checked.current.add(version);
          } catch {
            // Not saved, so it is tried again. One game must not hold back the others.
            continue;
          } finally {
            busy.current.delete(version);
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
