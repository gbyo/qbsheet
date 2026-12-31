/**
 * Schedule.
 *
 * A followed team's day is one list, in order. Every game, by round, is one tap away.
 *
 * Only what the director shows reaches the client at all. That filtering happens in Director, not here, so there is
 * nothing on this screen to hide.
 */

import { useMemo, useState } from 'react';
import type { QbliveScheduledGame, QbliveSnapshot } from '@qbsheet/qblive-protocol';
import { Scoreboard } from '../components/Games';
import {
  compareOptionalSequence,
  dayOfTeam,
  opponentOf,
  resultFor,
  roomName,
  teamName,
  type DayEntry,
} from '../state/derive';
import { formatTime } from '../state/format';
import { Outcome } from './Home';

export function Schedule({
  snapshot,
  followedTeamId,
}: {
  snapshot: QbliveSnapshot;
  followedTeamId: string | null;
}) {
  const [everyone, setEveryone] = useState(false);
  const all = everyone || !followedTeamId;
  return (
    <>
      <header className="page-head">
        <h2>Schedule</h2>
        {followedTeamId && (
          <div className="scopes" role="group" aria-label="Whose games">
            <button type="button" aria-pressed={!all} onClick={() => setEveryone(false)}>
              {teamName(snapshot, followedTeamId)}
            </button>
            <button type="button" aria-pressed={all} onClick={() => setEveryone(true)}>
              All games
            </button>
          </div>
        )}
      </header>
      {all ? (
        <Rounds snapshot={snapshot} followedTeamId={followedTeamId} />
      ) : (
        <TeamDay snapshot={snapshot} teamId={followedTeamId} />
      )}
    </>
  );
}

const Nothing = () => <p className="empty">No games to show yet.</p>;

function Rounds({ snapshot, followedTeamId }: { snapshot: QbliveSnapshot; followedTeamId: string | null }) {
  const sections = useMemo(() => {
    // Round and pool together, so that pools playing at the same time do not run into each other.
    const found = new Map<string, QbliveScheduledGame[]>();
    for (const game of snapshot.schedule) {
      const key = `${game.roundId}::${game.poolId ?? ''}`;
      found.set(key, [...(found.get(key) ?? []), game]);
    }
    return [...found.entries()].sort(([, [left]], [, [right]]) => {
      const sequence = compareOptionalSequence(left.sequence, right.sequence);
      if (sequence !== 0) return sequence;
      const number = compareOptionalSequence(left.roundNumber, right.roundNumber);
      return number || (left.poolName ?? '').localeCompare(right.poolName ?? '');
    });
  }, [snapshot.schedule]);
  if (sections.length === 0) return <Nothing />;
  return sections.map(([key, games]) => {
    const title = [games[0].roundName, games[0].poolName].filter(Boolean).join(' · ');
    return (
      <section key={key} aria-label={title}>
        <h3>{title}</h3>
        <Scoreboard snapshot={snapshot} games={games} followedTeamId={followedTeamId} />
      </section>
    );
  });
}

function TeamDay({ snapshot, teamId }: { snapshot: QbliveSnapshot; teamId: string }) {
  const day = dayOfTeam(snapshot, teamId);
  if (day.length === 0) return <Nothing />;
  return (
    <div className="rows">
      {day.map((entry) => (
        <DayRow key={(entry.game ?? entry.event).id} snapshot={snapshot} teamId={teamId} entry={entry} />
      ))}
    </div>
  );
}

function DayRow({ snapshot, teamId, entry }: { snapshot: QbliveSnapshot; teamId: string; entry: DayEntry }) {
  const zone = snapshot.tournament.timeZone;
  if (entry.event) {
    const { title, location, description, roomId, scheduledStart } = entry.event;
    const about = location ?? roomName(snapshot, roomId) ?? description;
    return (
      <div className="row" data-event>
        <div className="row-main">
          <div className="row-title">{title}</div>
          {about && <div className="row-sub">{about}</div>}
        </div>
        <div className="row-time">{formatTime(scheduledStart, zone)}</div>
      </div>
    );
  }
  const { game } = entry;
  const result = resultFor(snapshot, game.id);
  const scores = result?.scores ?? snapshot.liveGames.find((live) => live.gameId === game.id)?.scores;
  const ours = scores?.find((score) => score.teamId === teamId)?.score ?? 0;
  const theirs = scores?.find((score) => score.teamId !== teamId)?.score ?? 0;
  return (
    <div className="row" aria-current={game.state === 'live' || undefined}>
      <div className="row-main">
        <div className="row-title">
          {game.state === 'bye' ? 'Bye' : `vs ${teamName(snapshot, opponentOf(game, teamId))}`}
        </div>
        <div className="row-sub">
          {[game.roundName, roomName(snapshot, game.roomId)].filter(Boolean).join(' · ')}
        </div>
      </div>
      {game.state === 'cancelled' ? (
        <div className="row-time">Cancelled</div>
      ) : game.state === 'live' && !result ? (
        <div className="playing">
          {scores ? <span className="row-score">{`${ours}–${theirs}`}</span> : 'Playing'}
        </div>
      ) : result ? (
        <>
          <div className="row-score">
            {ours}–{theirs}
          </div>
          <Outcome ours={ours} theirs={theirs} />
        </>
      ) : (
        // A time only if the tournament stated one.
        <div className="row-time">{formatTime(game.scheduledStart, zone)}</div>
      )}
    </div>
  );
}
