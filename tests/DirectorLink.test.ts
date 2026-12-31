import { describe, expect, it } from 'vitest';
import type { Op } from '@qbsheet/hub-types';
import { carriedGame } from '../src/director-link/carryOn';
import { changes, replay } from '../src/director-link/eventLog';
import { directorDefinition, directorGameOf } from '../src/director-link/directorGame';
import { GameWriter } from '../src/director-link/GameWriter';
import { gameDefinitionFixture } from './support/directorLink';
import type { ScoreEvent } from '../src/scoring/ScoreEvents';

const note = (id: number, text = ''): ScoreEvent =>
  ({ id: `e${id}`, questionNumber: 1, type: 'note', text, flagged: false }) as unknown as ScoreEvent;

describe('the event log', () => {
  it('gives back the same scoresheet after any mix of changes', () => {
    let seed = 5;
    const dice = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    for (let run = 0; run < 300; run++) {
      let sheet: ScoreEvent[] = [];
      const log: Op[] = [];
      for (let step = 0; step < 25; step++) {
        const next = [...sheet];
        for (let edits = 1 + dice(3); edits > 0; edits--) {
          const at = dice(next.length + 1);
          const kind = dice(5);
          if (kind < 2 || !next.length) next.splice(at, 0, note(run * 1000 + step * 10 + edits));
          else if (kind === 2) next.splice(at, 1);
          else if (kind === 3 && next[at])
            next[at] = { ...next[at], text: `edit ${step}` } as unknown as ScoreEvent;
          else next.push(...next.splice(at, 1));
        }
        log.push(...changes(sheet, next));
        expect(replay(log)).toEqual(next);
        sheet = next;
      }
    }
  });

  it('writes nothing when nothing changed', () => {
    const sheet = [note(1), note(2)];
    expect(changes(sheet, structuredClone(sheet))).toEqual([]);
  });
});

describe('GameWriter', () => {
  const { room, game } = gameDefinitionFixture;
  const definition = directorDefinition('abc', room, game, [['Ada'], ['Bo']]);
  if (!definition) throw new Error('these rules are playable');
  const setup = {
    left: { name: 'Greenwood', players: ['Ada'] },
    right: { name: 'Riverton', players: ['Bo'] },
  };
  const fakeLog = (failures = 0) => {
    const ops: Op[] = [];
    return {
      ops,
      recorded: async () => [...ops],
      record: async (_: number, more: Op[]) => {
        if (failures-- > 0) throw new Error('the disk is full');
        ops.push(...more);
      },
    };
  };

  it('names the game so its record can be found again', () => {
    expect(directorGameOf(definition)).toEqual({ tournament: 'abc', game: 9 });
    expect(definition.scorekeeperFormat.answerTypes.map((a) => a.value)).toEqual([15, 10, -5]);
  });

  it('includes a change that could not be saved with the next one', async () => {
    const log = fakeLog(1);
    const writer = new GameWriter(log, 9, definition.scorekeeperFormat);
    await expect(writer.events([note(1)], setup as never)).rejects.toThrow('the disk is full');
    await writer.events([note(1), note(2)], setup as never);
    expect(replay(log.ops).map((e) => e.id)).toEqual(['e1', 'e2']);
  });

  it('sends the score again when the scoring rules are corrected', async () => {
    const log = fakeLog();
    const format = definition.scorekeeperFormat;
    const writer = new GameWriter(log, 9, format);
    const buzz = {
      id: 'b1',
      questionNumber: 1,
      type: 'tossup-buzz',
      team: 'left',
      playerName: 'Ada',
      answerTypeIndex: format.answerTypes[0].index,
    } as ScoreEvent;
    const points = () => {
      const last = log.ops.filter((o) => o.op === 'summary').at(-1);
      return last?.op === 'summary' ? last.points : null;
    };
    await writer.events([buzz], setup as never);
    expect(points()).toEqual([15, 0]);
    const answerTypes = format.answerTypes.map((a, i) => (i ? a : { ...a, value: 20 }));
    await writer.use({ ...format, answerTypes });
    expect(points()).toEqual([20, 0]);
  });

  it('logs corrected rules once, for whoever carries the game on', async () => {
    const log = fakeLog();
    const format = definition.scorekeeperFormat;
    log.ops.push({ op: 'begin', teams: [1, 2], rules: room.rules, at: 1 });
    const writer = new GameWriter(log, 9, format);
    await writer.events([note(1)], setup as never);
    expect(log.ops.filter((o) => o.op === 'format')).toEqual([]);
    const corrected = {
      ...format,
      answerTypes: format.answerTypes.map((a, i) => (i ? a : { ...a, value: 20 })),
    };
    await writer.use(corrected);
    // A reload builds a new writer, which reads the log back.
    await new GameWriter(log, 9, corrected).events([note(1), note(2)], setup as never);
    expect(log.ops.filter((o) => o.op === 'format')).toEqual([{ op: 'format', format: corrected }]);
    const carried = carriedGame(game, log.ops);
    const rebuilt = directorDefinition('abc', room, game, [['Ada'], ['Bo']], carried.format);
    expect(rebuilt?.scorekeeperFormat).toEqual(corrected);
    expect(directorDefinition('abc', room, game, [['Ada'], ['Bo']], { version: 99 })).toBeNull();
  });

  it('carries on after a reload without repeating anything', async () => {
    const log = fakeLog();
    await new GameWriter(log, 9, definition.scorekeeperFormat).events([note(1), note(2)], setup as never);
    await new GameWriter(log, 9, definition.scorekeeperFormat).events([note(1), note(3)], setup as never);
    expect(log.ops.filter((o) => o.op !== 'summary').map((o) => o.op)).toEqual([
      'add',
      'add',
      'remove',
      'add',
    ]);
  });
});
