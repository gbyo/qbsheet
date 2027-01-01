/**
 * Home: how the followed teams are doing and where they go next, or every game when nobody is followed.
 *
 * Nothing on it is invented. When the tournament has not stated a time, no time appears.
 */

import type { ReactNode } from 'react';
import type { QbliveSnapshot } from '@qbsheet/qblive-protocol';
import { Scoreboard } from '../components/Games';
import { DataTable } from '../components/DataTable';
import {
  announcementsForTeams,
  divisionOf,
  fieldOf,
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
  statsOfTeam,
  teamName,
} from '../state/derive';
import { formatDate, formatTime, ordinal, outcomeOf } from '../state/format';
import { gameLink, teamLink } from '../state/route';

/** "Lunch is ready" is no use at four o'clock. It stays under Updates. */
export const TIMELY_MS = 3 * 60 * 60 * 1000;

interface HomeProps {
  snapshot: QbliveSnapshot;
  now: Date;
  /** Pick teams, or different ones. */
  onChoose: () => void;
}

interface TeamProps {
  snapshot: QbliveSnapshot;
  teamId: string;
  selectedPlayerId: string | null;
  now: Date;
}

/** For somebody who follows one team. */
export function TeamHome({ onChoose, ...team }: HomeProps & TeamProps) {
  const { snapshot, teamId, now } = team;
  return (
    <>
      <TeamHead {...team}>
        <button type="button" onClick={onChoose}>
          Choose teams
        </button>
      </TeamHead>
      <Announcement snapshot={snapshot} teamIds={[teamId]} now={now} />
      <TeamBody {...team} />
    </>
  );
}

/** For somebody who follows several, such as a coach. Each one opens. */
export function TeamsHome({ snapshot, now, onChoose, teamIds }: HomeProps & { teamIds: string[] }) {
  return (
    <>
      <header className="page-head">
        <h2>Your teams</h2>
        <button type="button" onClick={onChoose}>
          Choose teams
        </button>
      </header>
      <Announcement snapshot={snapshot} teamIds={teamIds} now={now} />
      <div className="teams">
        {teamIds.map((teamId) => (
          <section key={teamId} aria-label={teamName(snapshot, teamId)}>
            <h3>
              <a href={teamLink(teamId)}>{teamName(snapshot, teamId)}</a>
            </h3>
            <Standing snapshot={snapshot} teamId={teamId} />
            <Next snapshot={snapshot} teamId={teamId} now={now} />
          </section>
        ))}
      </div>
      <OtherGames snapshot={snapshot} teamIds={teamIds} />
    </>
  );
}

/** Any team, opened from a game or a table. */
export function TeamPage({
  onBack,
  following,
  onFollow,
  ...team
}: TeamProps & { onBack: () => void; following: boolean; onFollow: () => void }) {
  if (!team.snapshot.teams.some((entry) => entry.id === team.teamId))
    return (
      <>
        <Back onBack={onBack} />
        <p className="empty">Team not found</p>
      </>
    );
  return (
    <>
      <Back onBack={onBack} />
      <TeamHead {...team}>
        <button type="button" onClick={onFollow}>
          {following ? 'Following' : 'Follow'}
        </button>
      </TeamHead>
      <TeamBody {...team} all />
    </>
  );
}

export function Back({ onBack }: { onBack: () => void }) {
  return (
    <button type="button" className="back" onClick={onBack}>
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="m15 5-7 7 7 7" />
      </svg>
      Back
    </button>
  );
}

function TeamHead({
  snapshot,
  teamId,
  selectedPlayerId,
  children,
}: Omit<TeamProps, 'now'> & { children: ReactNode }) {
  const players = snapshot.teams.find((team) => team.id === teamId)?.players;
  const player = players?.find((entry) => entry.id === selectedPlayerId);
  const place = player && placementForPlayer(snapshot, player.id);
  return (
    <header className="page-head">
      <div>
        <h2>{teamName(snapshot, teamId)}</h2>
        <Standing snapshot={snapshot} teamId={teamId} />
        {place && (
          <p className="muted">
            {player.name} is {ordinal(place.rank)} of {place.of} players
          </p>
        )}
      </div>
      {children}
    </header>
  );
}

/** A team's record and place, once it has them. */
function Standing({ snapshot, teamId }: { snapshot: QbliveSnapshot; teamId: string }) {
  const placement = placementForTeam(snapshot, teamId);
  const record = recordForTeam(snapshot, teamId);
  const division = divisionOf(snapshot, teamId);
  if (!record && !placement && !division) return null;
  return (
    <p className="standing">
      {division && <span>{division.name}</span>}
      {record && <b>{record}</b>}
      {placement && (
        <span>
          {ordinal(placement.rank)} of {placement.of}
          {placement.table.scope !== 'overall' &&
            ` in ${placement.table.scopeLabel ?? placement.table.title}`}
        </span>
      )}
    </p>
  );
}

/** What is next for a team, how it has done, and its stats. */
function TeamBody({
  snapshot,
  teamId,
  selectedPlayerId,
  now,
  all,
}: TeamProps & {
  /** Every result, and nothing about other teams. */
  all?: boolean;
}) {
  const results = recentResultsForTeam(snapshot, teamId, all ? Infinity : 5);
  return (
    <>
      <div className={all ? undefined : 'columns'}>
        <div>
          <section aria-label="Next">
            <Next snapshot={snapshot} teamId={teamId} now={now} />
          </section>
          {results.length > 0 && (
            <section aria-labelledby="results-title">
              <h3 id="results-title">Results</h3>
              <div className="rows">
                {results.map((result) => {
                  const game = snapshot.schedule.find((entry) => entry.id === result.gameId);
                  const ours = result.scores.find((score) => score.teamId === teamId)?.score ?? 0;
                  const other = result.scores.find((score) => score.teamId !== teamId);
                  return (
                    <a className="row plain" key={result.gameId} href={gameLink(result.gameId)}>
                      <Outcome
                        ours={ours}
                        theirs={other?.score ?? 0}
                        forfeit={result.outcome === 'forfeit'}
                      />
                      <div className="row-main">
                        <div className="row-title">{teamName(snapshot, other?.teamId)}</div>
                        {game && <div className="row-sub">{game.roundName}</div>}
                      </div>
                      <div className="row-score">
                        {ours}–{other?.score ?? 0}
                      </div>
                    </a>
                  );
                })}
              </div>
            </section>
          )}
        </div>
        {!all && (
          <OtherGames snapshot={fieldOf(snapshot, divisionOf(snapshot, teamId)?.id)} teamIds={[teamId]} />
        )}
      </div>
      {statsOfTeam(snapshot, teamId).map((table) => (
        <section key={table.id}>
          <h3>{table.title}</h3>
          <DataTable table={table} followedTeamIds={[]} selectedPlayerId={selectedPlayerId} />
        </section>
      ))}
    </>
  );
}

/** The games being played that none of these teams is in. */
function OtherGames({ snapshot, teamIds }: { snapshot: QbliveSnapshot; teamIds: string[] }) {
  const others = gamesPlaying(snapshot).filter((game) => !game.teamIds.some((id) => teamIds.includes(id)));
  if (others.length === 0) return null;
  return (
    <section aria-labelledby="others-title">
      <h3 id="others-title">Other games now</h3>
      <Scoreboard snapshot={snapshot} games={others} followedTeamIds={[]} />
    </section>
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
      <Announcement snapshot={snapshot} teamIds={[]} now={now} />
      {playing.length > 0 && (
        <section aria-labelledby="playing-title">
          <h3 id="playing-title">Playing now</h3>
          <Scoreboard snapshot={snapshot} games={playing} followedTeamIds={[]} rounds />
        </section>
      )}
      {last.length > 0 && (
        <section aria-labelledby="last-title">
          <h3 id="last-title">{last[0].roundName} results</h3>
          <Scoreboard snapshot={snapshot} games={last} followedTeamIds={[]} />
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
export function Outcome({ ours, theirs, forfeit }: { ours: number; theirs: number; forfeit: boolean }) {
  const outcome = outcomeOf(ours, theirs, forfeit);
  return (
    <span className="outcome" data-outcome={outcome}>
      {outcome}
    </span>
  );
}

/** The one that people should see wherever they are. */
export function topAnnouncement(snapshot: QbliveSnapshot, teamIds: string[], now: Date) {
  const all = announcementsForTeams(snapshot, teamIds, now);
  return (
    all.find((entry) => entry.severity === 'urgent') ??
    all.find(
      (entry) => entry.severity === 'important' && now.getTime() - Date.parse(entry.publishedAt) < TIMELY_MS,
    )
  );
}

export function Announcement({
  snapshot,
  teamIds,
  now,
}: {
  snapshot: QbliveSnapshot;
  teamIds: string[];
  now: Date;
}) {
  const top = topAnnouncement(snapshot, teamIds, now);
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
        href={gameLink(live.gameId)}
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
      href={gameLink(game.id)}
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
  href,
  children,
}: {
  /** The game it is about. */
  href?: string;
  kicker: ReactNode;
  details: (string | null | false | undefined)[];
  note?: string | null;
  children: ReactNode;
}) {
  const shown = details.filter((entry): entry is string => Boolean(entry));
  const about = (
    <>
      <p className="kicker">{kicker}</p>
      {children}
      {shown.length > 0 && <p className="next-detail">{shown.join(' · ')}</p>}
      {note && <p className="note">{note}</p>}
    </>
  );
  if (!href) return <div className="next">{about}</div>;
  return (
    <a className="next plain" href={href}>
      {about}
    </a>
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
