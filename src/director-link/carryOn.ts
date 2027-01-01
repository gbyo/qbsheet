/** Rebuilding a game on this device from what another device recorded. */
import type { Op, RoomGame } from '@qbsheet/hub-types';
import { replay } from './eventLog';
import type { ScoreEvent } from '../scoring/ScoreEvents';
import type { LeftOrRight } from '../scoring/types';

export interface CarriedGame {
  players: [string[], string[]];
  events: ScoreEvent[];
  /** When the other device's attempt began, so this one can be later. */
  began: number;
  /** The rules as the other device corrected them. Undefined when it did not. */
  format?: unknown;
}

/** Everyone the scoring mentions for one team, except players the scoring itself adds. */
function namesIn(events: ScoreEvent[], team: LeftOrRight): string[] {
  const added = new Set<string>();
  const named: string[] = [];
  for (const event of events) {
    if (!('team' in event) || event.team !== team) continue;
    if (event.type === 'roster-add') added.add(event.playerName);
    else if (event.type === 'substitution') named.push(...event.activePlayers);
    else if ('playerName' in event && event.playerName) named.push(event.playerName);
  }
  return named.filter((name) => !added.has(name));
}

export function carriedGame(game: RoomGame, ops: Op[]): CarriedGame {
  const events = replay(ops);
  const side = (i: 0 | 1) => {
    const typed = ops.filter((o) => o.op === 'roster' && o.team === game.teams[i].id).at(-1);
    const names = typed?.op === 'roster' ? typed.players : game.teams[i].players;
    // A name the first device corrected or added is in the scoring but may not be in the list.
    return [...new Set([...names, ...namesIn(events, i === 0 ? 'left' : 'right')])];
  };
  const began = Math.max(0, ...ops.map((o) => (o.op === 'begin' ? o.at : 0)));
  const rules = ops.filter((o) => o.op === 'begin' || o.op === 'format').at(-1);
  const format = rules?.op === 'format' ? rules.format : undefined;
  return { players: [side(0), side(1)], events, began, format };
}
