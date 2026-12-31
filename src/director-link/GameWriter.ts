/** Sends one game to Director as it is scored. */
import type { Op, RoomProtest } from '@qbsheet/hub-types';
import type { RoomLink } from '@qbsheet/link-client';
import type { ScoreEvent } from '../scoring/ScoreEvents';
import type { IScorekeeperFormat } from '../scoring/ScorekeeperFormat';
import deriveGame, { type IDerivedGame, type IGameSetup } from '../scoring/deriveGame';
import { protestSubjectText } from '../scoring/toQbjMatch';
import { formatOf } from './directorGame';
import { changes, replay } from './eventLog';

type Log = Pick<RoomLink, 'record' | 'recorded'>;

/** The rules a log says it is scored by, as text to compare. Null when it has not said. */
function rulesIn(ops: Op[]): string | null {
  const said = ops.filter((o) => o.op === 'begin' || o.op === 'format').at(-1);
  if (!said) return null;
  return JSON.stringify(said.op === 'begin' ? formatOf(said.rules) : said.format);
}

/** The protests nobody has settled, for the director. */
export const openProtests = (game: IDerivedGame): RoomProtest[] =>
  game.protests
    .filter((p) => p.status === 'open')
    .map((p) => ({
      question: p.questionNumber,
      team: p.team === 'left' ? 0 : 1,
      about: protestSubjectText[p.subject],
      text: p.description,
    }));

export class GameWriter {
  /** What the log already describes. Read back once, so a reload never sends anything twice. */
  private written: Promise<{ events: ScoreEvent[]; summary: string; rules: string }>;
  private protests: RoomProtest[] = [];
  private latest: { events: ScoreEvent[]; setup: IGameSetup } | null = null;

  constructor(
    private log: Log,
    private game: number,
    private format: IScorekeeperFormat,
  ) {
    const rules = JSON.stringify(format);
    this.written = log
      .recorded(game)
      .then((ops) => ({ events: replay(ops), summary: '', rules: rulesIn(ops) ?? rules }));
  }

  private queue(make: (before: ScoreEvent[]) => { ops: Op[]; events: ScoreEvent[]; summary: string }) {
    const { format } = this;
    const next = this.written.then(async (before) => {
      const made = make(before.events);
      const { events, summary } = made;
      const rules = JSON.stringify(format);
      // A device carrying this game on has to score it by the rules as they were corrected here.
      const ops: Op[] = rules === before.rules ? made.ops : [{ op: 'format', format }, ...made.ops];
      const news = summary !== before.summary || ops.some((o) => o.op !== 'summary');
      if (news) await this.log.record(this.game, ops);
      return { events, summary, rules };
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
    this.protests = openProtests(game);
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
  final(qbj: object, points: [number, number], protests = this.protests): Promise<void> {
    const heard = (qbj as { tossups_read?: unknown }).tossups_read;
    const op: Op = {
      op: 'final',
      points,
      tossups: typeof heard === 'number' ? heard : null,
      protest: protests.length > 0,
      ...(protests.length ? { protests } : {}),
      qbj,
    };
    return this.queue((events) => ({ ops: [op], events, summary: 'final' }));
  }
}
