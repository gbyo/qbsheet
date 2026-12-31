/** Games as a scoreboard shows them: two teams, their scores, and where it is being played. */

import type { QbliveScheduledGame, QbliveSnapshot } from '@qbsheet/qblive-protocol';
import { resultFor, roomName, teamName } from '../state/derive';
import { formatTime } from '../state/format';

/** A scoreboard of games. The followed team's is marked. */
export function Scoreboard({
  snapshot,
  games,
  followedTeamId,
  rounds,
}: {
  snapshot: QbliveSnapshot;
  games: QbliveScheduledGame[];
  followedTeamId: string | null;
  /** Say which round each game is in, where the heading does not. */
  rounds?: boolean;
}) {
  return (
    <ul className="scoreboard">
      {games.map((game) => (
        <li key={game.id} data-followed={followedTeamId !== null && game.teamIds.includes(followedTeamId)}>
          <GameCard snapshot={snapshot} game={game} rounds={rounds} />
        </li>
      ))}
    </ul>
  );
}

function GameCard({
  snapshot,
  game,
  rounds,
}: {
  snapshot: QbliveSnapshot;
  game: QbliveScheduledGame;
  rounds?: boolean;
}) {
  const live = game.state === 'live' ? snapshot.liveGames.find((entry) => entry.gameId === game.id) : null;
  const scores = resultFor(snapshot, game.id)?.scores ?? live?.scores;
  const scoreOf = (teamId: string) => scores?.find((score) => score.teamId === teamId)?.score ?? null;
  const best = scores ? Math.max(...scores.map((score) => score.score)) : null;
  const tied = scores !== undefined && scores.every((score) => score.score === best);
  const time = formatTime(game.scheduledStart, snapshot.tournament.timeZone);
  const about = [
    rounds && game.roundName,
    roomName(snapshot, game.roomId),
    game.state === 'upcoming' && time,
    live?.tossupsRead !== undefined && `Tossup ${live.tossupsRead}`,
  ].filter(Boolean);
  return (
    <>
      {game.teamIds.map((teamId) => {
        const score = scoreOf(teamId);
        return (
          <p key={teamId} className="side" data-leading={score !== null && score === best && !tied}>
            <span className="side-name">{teamName(snapshot, teamId)}</span>
            {score !== null && <span className="side-score">{score}</span>}
          </p>
        );
      })}
      <p className="about">
        {game.state === 'live' && (
          <span className="playing">{live?.scores ? 'Playing' : 'Game in progress'}</span>
        )}
        {game.state === 'cancelled' && <span>Cancelled</span>}
        {game.state === 'bye' && <span>Bye</span>}
        <span>{about.join(' · ')}</span>
      </p>
    </>
  );
}
