/**
 * The tournament on a projector or a screen in the cafeteria: large, by itself, and always moving on.
 *
 * It shows what everybody wants to know from across a room. Phones do not load this file.
 */

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { renderSVG } from 'uqr';
import type { QbliveDataTable, QbliveScheduledGame, QbliveSnapshot } from '@qbsheet/qblive-protocol';
import { DataTable } from '../components/DataTable';
import { GameCard } from '../components/Games';
import { Logo } from '../components/Logo';
import {
  AWARDS,
  champions,
  fieldsOf,
  gamesInLastRound,
  gamesNext,
  gamesPlaying,
  pick,
} from '../state/derive';
import { Champions } from './Final';
import { topAnnouncement } from './Home';

const EACH_MS = 12_000;
/** What fits on a screen: games, and rows of a table. */
const ROOM = { games: 9, rows: 9 };
const ROOM_UNDER_NEWS = { games: 6, rows: 7 };
/** More columns than this cannot be read from across a room. */
const COLUMNS = 7;

interface Slide {
  title: string;
  show: ReactNode;
}

const pages = <T,>(items: T[], size: number): T[][] =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, page) =>
    items.slice(page * size, (page + 1) * size),
  );

/** Each division's turn at one kind of slide, before the next kind. Every slide says whose it is. */
function slidesOf(snapshot: QbliveSnapshot, room: typeof ROOM): Slide[] {
  const all = fieldsOf(snapshot);
  const turns = all.map(({ division, field }) =>
    slidesOfOne(field, room).map((kind) =>
      kind.map((slide) => (division ? { ...slide, title: `${division.name}: ${slide.title}` } : slide)),
    ),
  );
  const won = snapshot.final && all.some(({ field }) => champions(field).length > 0);
  return [
    ...(won ? [{ title: 'Final results', show: <Champions snapshot={snapshot} /> }] : []),
    ...(turns[0] ?? []).flatMap((_, kind) => turns.flatMap((turn) => turn[kind])),
  ];
}

/** The slides of a tournament with one field, by kind. */
function slidesOfOne(snapshot: QbliveSnapshot, room: typeof ROOM): Slide[][] {
  const games = (title: string, list: QbliveScheduledGame[]): Slide[] =>
    pages(list, room.games).map((page) => ({
      title,
      show: (
        <ul className="scoreboard">
          {page.map((game) => (
            <li key={game.id}>
              <GameCard snapshot={snapshot} game={game} />
            </li>
          ))}
        </ul>
      ),
    }));
  const rows = (title: string, table: QbliveDataTable, all: QbliveDataTable['rows']): Slide[] =>
    pages(all, room.rows).map((page) => ({
      title,
      show: <DataTable table={{ ...table, rows: page }} followedTeamIds={[]} />,
    }));

  const playing = gamesPlaying(snapshot);
  const last = gamesInLastRound(snapshot);
  const next = playing.length > 0 ? [] : gamesNext(snapshot);
  // The latest stage comes first. A table whose teams have all been shown is from earlier in the day.
  const seen = new Set<string>();
  const standings = snapshot.standings.filter((table) => {
    const fresh = table.rows.some((row) => row.teamId && !seen.has(row.teamId));
    for (const { teamId } of table.rows) if (teamId) seen.add(teamId);
    return fresh;
  });
  const players = snapshot.statistics.find((table) => table.rows.some((row) => row.playerId));
  // Who it is, and the rates at the end.
  const topPlayers = (table: QbliveDataTable) => {
    const brief = pick(table, (_, n) => n < 3 || n >= table.columns.length - 3);
    return rows('Top players', brief, brief.rows.slice(0, room.rows));
  };
  const places = standings.flatMap((table) => {
    const brief = pick(table, (_, n) => n < COLUMNS);
    const title = table.scopeLabel ? `Standings: ${table.scopeLabel}` : 'Standings';
    return rows(title, brief, brief.rows);
  });
  // Once it is over, the games matter less than who won.
  if (snapshot.final) {
    const awards = snapshot.statistics.filter((table) => table.scope === AWARDS);
    return [
      awards.flatMap((table) => rows(table.title, table, table.rows)),
      places,
      players && awards.length === 0 ? topPlayers(players) : [],
    ];
  }
  return [
    games(playing.length > 0 ? `${playing[0].roundName}, playing now` : '', playing),
    games(next.length > 0 ? `Next: ${next[0].roundName}` : '', next),
    games(last.length > 0 ? `${last[0].roundName} results` : '', last),
    places,
    players ? topPlayers(players) : [],
  ];
}

export default function Board({
  snapshot,
  now,
  live,
  onLeave,
}: {
  snapshot: QbliveSnapshot;
  now: Date;
  live: boolean;
  /** Null on a TV, which has nothing to press. */
  onLeave: (() => void) | null;
}) {
  const news = topAnnouncement(snapshot, [], now);
  const room = news ? ROOM_UNDER_NEWS : ROOM;
  const slides = useMemo(() => slidesOf(snapshot, room), [snapshot, room]);
  const [at, setAt] = useState(0);
  const [paused, setPaused] = useState(false);
  const screen = useRef<HTMLDivElement>(null);
  const link = window.location.href.replace(/#.*$/, '');
  const code = useMemo(() => renderSVG(link, { border: 2, ecc: 'L' }), [link]);
  const current = at % Math.max(slides.length, 1);
  const slide = slides[current];
  useAwake();

  useEffect(() => {
    if (paused) return;
    const timer = setInterval(() => setAt((n) => n + 1), EACH_MS);
    return () => clearInterval(timer);
    // Somebody who moves on by hand gets the whole time for the next one.
  }, [paused, at]);

  return (
    <div className="board" data-tv={!onLeave || undefined} ref={screen}>
      <header>
        <h1>{snapshot.tournament.name}</h1>
        {!live && <p className="muted">Reconnecting</p>}
      </header>
      <main>
        <h2>
          {slide?.title ??
            (snapshot.tournament.status === 'complete'
              ? 'The tournament is over'
              : 'No games have started yet')}
        </h2>
        {slide?.show}
      </main>
      <aside>
        <div
          className="code"
          role="img"
          aria-label="Code that opens this page on a phone"
          dangerouslySetInnerHTML={{ __html: code }}
        />
        <div>
          <p>Live scores and stats</p>
          <Logo />
        </div>
      </aside>
      {news && (
        <section className="announcement" data-severity={news.severity} aria-label="Announcement">
          <h3>{news.title}</h3>
          {news.body && <p>{news.body}</p>}
        </section>
      )}
      {onLeave && (
        <footer>
          <button type="button" onClick={() => setPaused(!paused)}>
            {paused ? 'Resume' : 'Pause'}
          </button>
          <button type="button" onClick={() => setAt(current + 1)}>
            Next
          </button>
          {document.fullscreenEnabled && (
            <button
              type="button"
              onClick={() => {
                if (document.fullscreenElement) void document.exitFullscreen();
                else void screen.current?.requestFullscreen();
              }}
            >
              Full screen
            </button>
          )}
          <button type="button" onClick={onLeave}>
            Close
          </button>
          {slides.length > 1 && (
            <span className="muted">
              {current + 1} of {slides.length}
            </span>
          )}
        </footer>
      )}
    </div>
  );
}

/** Keep the screen on. A browser drops this when the page is hidden, so it is asked for again. */
function useAwake() {
  useEffect(() => {
    let lock: WakeLockSentinel | null = null;
    let left = false;
    const ask = async () => {
      if (document.visibilityState !== 'visible' || !('wakeLock' in navigator)) return;
      try {
        const got = await navigator.wakeLock.request('screen');
        if (left) void got.release();
        else lock = got;
      } catch {
        // Low battery, or not allowed. The computer's own settings decide then.
      }
    };
    void ask();
    document.addEventListener('visibilitychange', ask);
    return () => {
      left = true;
      document.removeEventListener('visibilitychange', ask);
      void lock?.release();
    };
  }, []);
}
