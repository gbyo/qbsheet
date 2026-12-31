/** Games as a scoreboard shows them: two teams, their scores, and where it is being played. */

import type { QbliveScheduledGame, QbliveSnapshot } from '@qbsheet/qblive-protocol';
import { divisionOf, gameLine, roomName, teamName } from '../state/derive';
import { formatTime } from '../state/format';
import { gameLink } from '../state/route';

interface ScoreboardProps {
  snapshot: QbliveSnapshot;
  games: QbliveScheduledGame[];
  followedTeamIds: string[];
  /** Say which round each game is in, where the heading does not. */
  rounds?: boolean;
}

/** A scoreboard of games, each of which opens. The followed teams' are marked. */
export function Scoreboard({ snapshot, games, followedTeamIds, rounds }: ScoreboardProps) {
  return (
    <ul className="scoreboard">
      {games.map((game) => (
        <li key={game.id} data-followed={game.teamIds.some((id) => followedTeamIds.includes(id))}>
          <a className="plain" href={gameLink(game.id)}>
            <GameCard snapshot={snapshot} game={game} rounds={rounds} />
          </a>
        </li>
      ))}
    </ul>
  );
}

export function GameCard({
  snapshot,
  game,
  rounds,
}: {
  snapshot: QbliveSnapshot;
  game: QbliveScheduledGame;
  rounds?: boolean;
}) {
  const { live, scoreOf, leading } = gameLine(snapshot, game);
  const time = formatTime(game.scheduledStart, snapshot.tournament.timeZone);
  const about = [
    rounds && game.roundName,
    divisionOf(snapshot, game.teamIds[0])?.name,
    roomName(snapshot, game.roomId),
    game.state === 'upcoming' && time,
    live?.tossupsRead !== undefined && `Tossup ${live.tossupsRead}`,
  ].filter(Boolean);
  // Spans, because a link may not have paragraphs in it.
  return (
    <>
      {game.teamIds.map((teamId) => (
        <span key={teamId} className="side" data-leading={leading === teamId}>
          <span className="side-name">{teamName(snapshot, teamId)}</span>
          {scoreOf(teamId) !== null && <span className="side-score">{scoreOf(teamId)}</span>}
        </span>
      ))}
      <span className="about">
        {game.state === 'live' && (
          <span className="playing">{live?.scores ? 'Playing' : 'Game in progress'}</span>
        )}
        {game.state === 'cancelled' && <span>Cancelled</span>}
        {game.state === 'bye' && <span>Bye</span>}
        <span>{about.join(' · ')}</span>
      </span>
    </>
  );
}
