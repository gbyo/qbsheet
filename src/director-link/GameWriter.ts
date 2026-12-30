/** Sends one game to Director as it is scored. */
import type { Op } from '@qbsheet/hub-types';
import type { RoomLink } from '@qbsheet/link-client';
import type { ScoreEvent } from '../scoring/ScoreEvents';
import type { IScorekeeperFormat } from '../scoring/ScorekeeperFormat';
import deriveGame, { type IGameSetup } from '../scoring/deriveGame';
import { changes, replay } from './eventLog';

type Log = Pick<RoomLink, 'record' | 'recorded'>;

export class GameWriter {
  /** The events the log already describes. Read back once, so a reload never sends anything twice. */
  private written: Promise<{ events: ScoreEvent[]; summary: string }>;
  private protest = false;
  private latest: { events: ScoreEvent[]; setup: IGameSetup } | null = null;

  constructor(
    private log: Log,
    private game: number,
    private format: IScorekeeperFormat,
  ) {
    this.written = log.recorded(game).then((ops) => ({ events: replay(ops), summary: '' }));
  }

  private queue(make: (before: ScoreEvent[]) => { ops: Op[]; events: ScoreEvent[]; summary: string }) {
    const next = this.written.then(async (before) => {
      const { ops, events, summary } = make(before.events);
      const news = summary !== before.summary || ops.some((o) => o.op !== 'summary');
      if (news) await this.log.record(this.game, ops);
      return { events, summary };
    });
    // A failed write leaves `written` where it was, so the next change includes this one.
    const last = this.written;
    this.written = next.catch(() => last);
    return next.then(() => undefined);
  }

  /** The scoring rules were corrected, so the same answers may be worth something else. */
  use(format: IScorekeeperFormat): Promise<void> {
    if (JSON.stringify(format) === JSON.stringify(this.format)) return Promise.resolve();
    this.format = format;
    return this.latest ? this.events(this.latest.events, this.latest.setup) : Promise.resolve();
  }

  /** The scoresheet changed. */
  events(events: ScoreEvent[], setup: IGameSetup): Promise<void> {
    this.latest = { events, setup };
    const game = deriveGame(this.format, setup, events);
    this.protest = game.protests.some((p) => p.status === 'open');
    const summary: Op = {
      op: 'summary',
      points: [game.left.points, game.right.points],
      question: game.tossupsRead,
    };
    return this.queue((before) => ({
      ops: [...changes(before, events), summary],
      events,
      summary: JSON.stringify(summary),
    }));
  }

  /** The game was submitted. Resolves once this device has saved it for sending. */
  final(qbj: object, points: [number, number], protest = this.protest): Promise<void> {
    const heard = (qbj as { tossups_read?: unknown }).tossups_read;
    const op: Op = {
      op: 'final',
      points,
      tossups: typeof heard === 'number' ? heard : null,
      protest,
      qbj,
    };
    return this.queue((events) => ({ ops: [op], events, summary: 'final' }));
  }
}
