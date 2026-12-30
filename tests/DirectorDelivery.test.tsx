import { renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Op } from '@qbsheet/hub-types';
import { directorDefinition } from '../src/director-link/directorGame';
import { useDirectorDelivery } from '../src/director-link/useDirectorDelivery';
import type { GameStore, IStoredGameRecord } from '../src/game/GameStore';
import { gameDefinitionFixture } from './support/directorLink';

const { room, game } = gameDefinitionFixture;
const definition = directorDefinition('abc', room, game, [['Ada'], ['Bo']]);
if (!definition) throw new Error('these rules are playable');

const record = {
  id: 'r1',
  completedAt: '2026-12-30T12:00:00Z',
  package: definition,
  setup: { left: { name: 'Greenwood', players: ['Ada'] }, right: { name: 'Riverton', players: ['Bo'] } },
  events: [
    {
      id: 'p',
      questionNumber: 3,
      type: 'protest',
      team: 'right',
      subject: 'tossup-answer',
      status: 'open',
      description: 'Should accept Turkey.',
    },
  ],
  finalQbj: { match_teams: [{ points: 10 }, { points: 0 }] },
  serverDelivery: 'pending',
} as unknown as IStoredGameRecord;

describe('a finished game that never got queued', () => {
  it('is tried again after a failed save, keeps its protest, and only then counts as sent', async () => {
    const ops: Op[] = [];
    let failures = 1;
    const link = {
      tournamentId: 'abc',
      recorded: async () => [...ops],
      record: vi.fn(async (_: number, more: Op[]) => {
        if (failures-- > 0) throw new Error('the disk is full');
        ops.push(...more);
      }),
      // Earlier scoring was confirmed, so only the missing final could hold this back.
      delivered: () => true,
    };
    const update = vi.fn(async () => null);
    const store = { update } as unknown as GameStore;
    const connected = { link, state: { unsent: 0 } } as unknown as Parameters<typeof useDirectorDelivery>[0];
    const records = [record];
    const onChanged = () => {};
    const { rerender } = renderHook(({ list }) => useDirectorDelivery(connected, store, list, onChanged), {
      initialProps: { list: records },
    });
    await waitFor(() => expect(link.record).toHaveBeenCalledTimes(1));
    await new Promise((ok) => setTimeout(ok, 20));
    expect(update).not.toHaveBeenCalled();

    rerender({ list: [record] });
    await waitFor(() => expect(update).toHaveBeenCalledWith('r1', { serverDelivery: 'sent' }));
    const protests = [{ question: 3, team: 1, about: 'Tossup answer', text: 'Should accept Turkey.' }];
    expect(ops).toEqual([expect.objectContaining({ op: 'final', protest: true, protests })]);
  });
});
