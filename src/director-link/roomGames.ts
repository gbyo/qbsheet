/** Which game a room should score next, and where every other game belongs on its screen. */
import type { RoomGame } from '@qbsheet/hub-types';
import type { IStoredGameRecord } from '../game/GameStore';
import type { IScorerAlert } from '../scorer/ConnectionStatus';
import { isActive } from '../game/GameStore';
import { directorGameOf, isSheetFor } from './directorGame';

export interface RoomGames {
  /** The one to score now. */
  now: RoomGame | undefined;
  later: RoomGame[];
  /** Finished here, but the director needs another score. */
  again: RoomGame[];
  /** Newest first. */
  done: RoomGame[];
  /** Scored on this device, then moved to another room or taken off the schedule. Newest first. */
  moved: IStoredGameRecord[];
  /** This device's own scoresheet for each game. */
  mine: Map<number, IStoredGameRecord>;
}

export const matchup = (g: RoomGame) => `${g.teams[0].name} and ${g.teams[1].name}`;

/**
 * @param picked a game the scorekeeper chose out of order, so a round that was never played here
 * cannot stand in the way of the ones after it.
 */
export function roomGames(
  games: RoomGame[],
  records: IStoredGameRecord[],
  tournament: string | null,
  picked: number | null,
): RoomGames {
  const mine = new Map<number, IStoredGameRecord>();
  const moved = new Map<string, IStoredGameRecord>();
  for (const r of [...records].sort((a, b) => a.updatedAt.localeCompare(b.updatedAt))) {
    const g = directorGameOf(r.package);
    if (!g || g.tournament !== tournament) continue;
    if (games.some((x) => isSheetFor(r.package, x))) mine.set(g.game, r);
    else moved.set(r.package.scheduledMatchId ?? '', r);
  }
  // Director's word is final: a game it called off or already has a score for is over, even when this
  // device is in the middle of it. The scoresheet stays, and can still be opened and submitted.
  const isDone = (g: RoomGame) => {
    if (g.state === 'accepted' || g.state === 'checking' || g.state === 'off') return true;
    const record = mine.get(g.id);
    return record !== undefined && !isActive(record);
  };
  const isAgain = (g: RoomGame) => {
    const record = mine.get(g.id);
    return g.state === 'again' && record !== undefined && !isActive(record);
  };
  const open = games.filter((g) => !isDone(g));
  const now = open.find((g) => g.id === picked) ?? open.find((g) => mine.has(g.id)) ?? open[0];
  return {
    now,
    later: open.filter((g) => g !== now),
    again: games.filter(isAgain),
    done: games.filter((g) => isDone(g) && !isAgain(g)).reverse(),
    moved: [...moved.values()].reverse(),
    mine,
  };
}

/**
 * What the director did to a game while it is being scored. The scoresheet never closes by itself: the
 * people in the room know better than this device whether they are still playing.
 */
export function newsAbout(games: RoomGame[] | undefined, record: IStoredGameRecord): IScorerAlert | null {
  // A finished game that was opened again to fix it is meant to have a score already.
  if (!games || !directorGameOf(record.package) || record.finalQbj) return null;
  const game = games.find((g) => isSheetFor(record.package, g));
  const say = (title: string, body: string): IScorerAlert => ({
    id: 'director-news',
    tone: 'warning',
    title,
    body,
  });
  if (!game)
    return say(
      'This game is no longer in this room.',
      'The director moved it or changed the schedule. If you are still playing, finish it here.',
    );
  if (game.state === 'off')
    return say('The director called this game off.', 'What you scored is saved. Ask the director if unsure.');
  if (game.state === 'accepted' || game.state === 'checking')
    return say(
      'The director already has a score for this game.',
      'If you are still playing, finish it here and submit it.',
    );
  return null;
}
