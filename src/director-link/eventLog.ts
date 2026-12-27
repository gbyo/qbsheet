/**
 * Turning a scoresheet's event list into log entries, and back.
 *
 * The scoresheet keeps one list of events and may add, edit or remove any of them. Director's log only
 * grows. So each change is written as what it did to the list, and replaying the log gives the list back.
 */
import type { Op } from '@qbsheet/hub-types';
import type { ScoreEvent } from '../scoring/ScoreEvents';

const same = (a: ScoreEvent, b: ScoreEvent) => a === b || JSON.stringify(a) === JSON.stringify(b);

/** The operations that turn `before` into `after`. */
export function changes(before: ScoreEvent[], after: ScoreEvent[]): Op[] {
  const ops: Op[] = [];
  const wanted = new Set(after.map((e) => e.id));
  const list = before.filter((e) => {
    if (!wanted.has(e.id)) ops.push({ op: 'remove', id: e.id });
    return wanted.has(e.id);
  });
  after.forEach((event, at) => {
    if (list[at]?.id === event.id) {
      if (!same(list[at], event)) ops.push({ op: 'replace', event });
      return;
    }
    const moved = list.findIndex((e) => e.id === event.id);
    if (moved >= 0) {
      ops.push({ op: 'remove', id: event.id });
      list.splice(moved, 1);
    }
    ops.push({ op: 'add', event, after: after[at - 1]?.id ?? null });
    list.splice(at, 0, event);
  });
  return ops;
}

/** The event list a log describes. */
export function replay(ops: Op[], start: ScoreEvent[] = []): ScoreEvent[] {
  const list = [...start];
  for (const op of ops) {
    if (op.op === 'remove') {
      const at = list.findIndex((e) => e.id === op.id);
      if (at >= 0) list.splice(at, 1);
    } else if (op.op === 'replace') {
      const event = op.event as ScoreEvent;
      const at = list.findIndex((e) => e.id === event.id);
      if (at >= 0) list[at] = event;
    } else if (op.op === 'add') {
      const at = op.after === null ? 0 : list.findIndex((e) => e.id === op.after) + 1;
      list.splice(at, 0, op.event as ScoreEvent);
    }
  }
  return list;
}
