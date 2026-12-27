/** Which game a room should score next, and where every other game belongs on its screen. */
import type { RoomGame } from '@qbsheet/hub-types';
import type { IStoredGameRecord } from '../game/GameStore';
import type { IScorerAlert } from '../scorer/ConnectionStatus';
import { isActive } from '../game/GameStore';
import { directorGameOf } from './directorGame';

export interface RoomGames {
  /** The one to score now. */
  now: RoomGame | undefined;
  later: RoomGame[];
  /** Newest first. */
  done: RoomGame[];
  /** Scored on this device, then given to another room. Newest first. */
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
  for (const r of [...records].sort((a, b) => a.updatedAt.localeCompare(b.updatedAt))) {
    const g = directorGameOf(r.package);
    if (g && g.tournament === tournament) mine.set(g.game, r);
  }
  // Director's word is final: a game it called off or already has a score for is over, even when this
  // device is in the middle of it. The scoresheet stays, and can still be opened and submitted.
  const isDone = (g: RoomGame) => {
    if (g.state === 'accepted' || g.state === 'checking' || g.state === 'off') return true;
    const record = mine.get(g.id);
    return record !== undefined && !isActive(record);
  };
  const open = games.filter((g) => !isDone(g));
  const now = open.find((g) => g.id === picked) ?? open.find((g) => mine.has(g.id)) ?? open[0];
  const here = new Set(games.map((g) => g.id));
  return {
    now,
    later: open.filter((g) => g !== now),
    done: games.filter(isDone).reverse(),
    moved: [...mine]
      .filter(([id]) => !here.has(id))
      .map(([, record]) => record)
      .reverse(),
    mine,
  };
}

/**
 * What the director did to a game while it is being scored. The scoresheet never closes by itself: the
 * people in the room know better than this device whether they are still playing.
 */
export function newsAbout(games: RoomGame[] | undefined, record: IStoredGameRecord): IScorerAlert | null {
  const id = directorGameOf(record.package)?.game;
  // A finished game that was opened again to fix it is meant to have a score already.
  if (!games || id === undefined || record.finalQbj) return null;
  const game = games.find((g) => g.id === id);
  const say = (title: string, body: string): IScorerAlert => ({
    id: 'director-news',
    tone: 'warning',
    title,
    body,
  });
  if (!game)
    return say('The director moved this game to another room.', 'If you are still playing, finish it here.');
  if (game.state === 'off')
    return say('The director called this game off.', 'What you scored is saved. Ask the director if unsure.');
  if (game.state === 'accepted' || game.state === 'checking')
    return say(
      'The director already has a score for this game.',
      'If you are still playing, finish it here and submit it.',
    );
  return null;
}
