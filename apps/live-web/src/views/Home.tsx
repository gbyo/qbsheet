/**
 * Home: how one team is doing and where it goes next, or every game when nobody is followed.
 *
 * Nothing on it is invented. When the tournament has not stated a time, no time appears.
 */

import type { ReactNode } from 'react';
import type { QbliveSnapshot } from '@qbsheet/qblive-protocol';
import { Scoreboard } from '../components/Games';
import {
  announcementsForTeam,
  gamesInLastRound,
  gamesPlaying,
  liveGameForTeam,
  nextEventForTeam,
  opponentOf,
  placementForPlayer,
  placementForTeam,
  recentResultsForTeam,
  recordForTeam,
  roomDirections,
  roomName,
  teamName,
} from '../state/derive';
import { formatDate, formatTime, ordinal, outcomeOf } from '../state/format';

/** "Lunch is ready" is no use at four o'clock. It stays under Updates. */
const TIMELY_MS = 3 * 60 * 60 * 1000;

interface HomeProps {
  snapshot: QbliveSnapshot;
  now: Date;
  /** Pick a team, or a different one. */
  onChoose: () => void;
}

export function TeamHome({
  snapshot,
  now,
  onChoose,
  followedTeamId,
  selectedPlayerId,
}: HomeProps & { followedTeamId: string; selectedPlayerId: string | null }) {
  const placement = placementForTeam(snapshot, followedTeamId);
  const record = recordForTeam(snapshot, followedTeamId);
  const player = selectedPlayerId ? placementForPlayer(snapshot, selectedPlayerId) : null;
  const recent = recentResultsForTeam(snapshot, followedTeamId, 5);
  const others = gamesPlaying(snapshot).filter((game) => !game.teamIds.includes(followedTeamId));
  return (
    <>
      <header className="page-head">
        <div>
          <h2>{teamName(snapshot, followedTeamId)}</h2>
          {(record || placement) && (
            <p className="standing">
              {record && <b>{record}</b>}
              {placement && (
                <span>
                  {ordinal(placement.rank)} of {placement.of}
                  {placement.table.scope !== 'overall' &&
                    ` in ${placement.table.scopeLabel ?? placement.table.title}`}
                </span>
              )}
            </p>
          )}
          {player && selectedPlayerId && (
            <p className="muted">
              {playerNameOf(snapshot, selectedPlayerId)} is {ordinal(player.rank)} of {player.of} players
            </p>
          )}
        </div>
        <button type="button" onClick={onChoose}>
          Change team
        </button>
      </header>
      <Announcement snapshot={snapshot} teamId={followedTeamId} now={now} />
      <div className="columns">
        <div>
          <section aria-label="Next">
            <Next snapshot={snapshot} teamId={followedTeamId} now={now} />
          </section>
          {recent.length > 0 && (
            <section aria-labelledby="results-title">
              <h3 id="results-title">Results</h3>
              <div className="rows">
                {recent.map((result) => {
                  const game = snapshot.schedule.find((entry) => entry.id === result.gameId);
                  const ours = result.scores.find((score) => score.teamId === followedTeamId)?.score ?? 0;
                  const other = result.scores.find((score) => score.teamId !== followedTeamId);
                  return (
                    <div className="row" key={result.gameId}>
                      <Outcome ours={ours} theirs={other?.score ?? 0} />
                      <div className="row-main">
                        <div className="row-title">{teamName(snapshot, other?.teamId)}</div>
                        {game && <div className="row-sub">{game.roundName}</div>}
                      </div>
                      <div className="row-score">
                        {ours}–{other?.score ?? 0}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </div>
        {others.length > 0 && (
          <section aria-labelledby="others-title">
            <h3 id="others-title">Other games now</h3>
            <Scoreboard snapshot={snapshot} games={others} followedTeamId={null} />
          </section>
        )}
      </div>
    </>
  );
}

/** For somebody who is not following a team. */
export function TournamentHome({ snapshot, now, onChoose }: HomeProps) {
  const { venue, date, status } = snapshot.tournament;
  const playing = gamesPlaying(snapshot);
  const last = gamesInLastRound(snapshot);
  const when = formatDate(date);
  return (
    <>
      <header className="page-head">
        <div>
          <h2>Scoreboard</h2>
          {(when || venue) && <p className="muted">{[when, venue].filter(Boolean).join(' · ')}</p>}
        </div>
        <button type="button" onClick={onChoose}>
          Follow a team
        </button>
      </header>
      <Announcement snapshot={snapshot} teamId={null} now={now} />
      {playing.length > 0 && (
        <section aria-labelledby="playing-title">
          <h3 id="playing-title">Playing now</h3>
          <Scoreboard snapshot={snapshot} games={playing} followedTeamId={null} rounds />
        </section>
      )}
      {last.length > 0 && (
        <section aria-labelledby="last-title">
          <h3 id="last-title">{last[0].roundName} results</h3>
          <Scoreboard snapshot={snapshot} games={last} followedTeamId={null} />
        </section>
      )}
      {playing.length === 0 && last.length === 0 && (
        <p className="empty">
          {status === 'complete' ? 'The tournament is over.' : 'No games have started yet.'}
        </p>
      )}
    </>
  );
}

/** W, L or T, in a color as well as a letter. */
export function Outcome({ ours, theirs }: { ours: number; theirs: number }) {
  const outcome = outcomeOf(ours, theirs);
  return (
    <span className="outcome" data-outcome={outcome}>
      {outcome}
    </span>
  );
}

function Announcement({
  snapshot,
  teamId,
  now,
}: {
  snapshot: QbliveSnapshot;
  teamId: string | null;
  now: Date;
}) {
  const all = announcementsForTeam(snapshot, teamId, now);
  const top =
    all.find((entry) => entry.severity === 'urgent') ??
    all.find(
      (entry) => entry.severity === 'important' && now.getTime() - Date.parse(entry.publishedAt) < TIMELY_MS,
    );
  if (!top) return null;
  return (
    <section className="announcement" data-severity={top.severity} aria-label="Announcement">
      <h3>{top.title}</h3>
      {top.body && <p>{top.body}</p>}
    </section>
  );
}

function Next({ snapshot, teamId, now }: { snapshot: QbliveSnapshot; teamId: string; now: Date }) {
  const live = liveGameForTeam(snapshot, teamId);
  if (live) {
    const opponent = live.teamIds.find((id) => id !== teamId) ?? null;
    const scoreOf = (id: string | null) => live.scores?.find((score) => score.teamId === id)?.score ?? 0;
    const [ours, theirs] = [scoreOf(teamId), scoreOf(opponent)];
    return (
      <Card
        kicker={<span className="playing">Playing now</span>}
        details={[
          roomName(snapshot, live.roomId),
          live.tossupsRead !== undefined && `Tossup ${live.tossupsRead}`,
        ]}
      >
        {live.scores ? (
          <div className="big-score">
            <Side name={teamName(snapshot, teamId)} score={ours} leading={ours > theirs} />
            <Side name={teamName(snapshot, opponent)} score={theirs} leading={theirs > ours} />
          </div>
        ) : (
          // The tournament publishes that a game is happening but not the score. Say exactly that.
          <>
            <p className="next-title">vs {teamName(snapshot, opponent)}</p>
            <p>Game in progress</p>
          </>
        )}
      </Card>
    );
  }
  const next = nextEventForTeam(snapshot, teamId, now);
  if (!next)
    return (
      <Card kicker="Next" details={[]}>
        <p className="next-title">
          {snapshot.tournament.status === 'complete' ? 'The tournament is over' : 'No game yet'}
        </p>
      </Card>
    );
  const time = formatTime(next.scheduledStart, snapshot.tournament.timeZone);
  if (next.kind === 'event' && next.event) {
    const { title, location, roomId, description } = next.event;
    return (
      <Card kicker="Next" details={[time, location, roomName(snapshot, roomId)]} note={description}>
        <p className="next-title">{title}</p>
      </Card>
    );
  }
  const game = next.game!;
  return (
    <Card
      kicker={game.state === 'live' ? <span className="playing">Playing now</span> : 'Next'}
      // No time is rendered when the tournament has not stated one. Never an estimate.
      details={[game.roundName, time, roomName(snapshot, game.roomId)]}
      note={roomDirections(snapshot, game.roomId)}
    >
      <p className="next-title">
        {game.state === 'bye' ? 'Bye' : `vs ${teamName(snapshot, opponentOf(game, teamId))}`}
      </p>
    </Card>
  );
}

function Card({
  kicker,
  details,
  note,
  children,
}: {
  kicker: ReactNode;
  details: (string | null | false | undefined)[];
  note?: string | null;
  children: ReactNode;
}) {
  const shown = details.filter((entry): entry is string => Boolean(entry));
  return (
    <div className="next">
      <p className="kicker">{kicker}</p>
      {children}
      {shown.length > 0 && <p className="next-detail">{shown.join(' · ')}</p>}
      {note && <p className="note">{note}</p>}
    </div>
  );
}

function Side({ name, score, leading }: { name: string; score: number; leading: boolean }) {
  return (
    <p className="side" data-leading={leading}>
      <span className="side-name">{name}</span>
      <span className="side-score">{score}</span>
    </p>
  );
}

function playerNameOf(snapshot: QbliveSnapshot, playerId: string): string {
  for (const team of snapshot.teams) {
    const player = team.players?.find((entry) => entry.id === playerId);
    if (player) return player.name;
  }
  return 'Player';
}
