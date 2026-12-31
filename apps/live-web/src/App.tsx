/**
 * QBSheet Live Web.
 *
 * Bootstraps from the URL, loads the tournament directly from *its* backend, and renders five tabs.
 * `live.qbsheet.com` serves this file and the Apple association files, and nothing else: the
 * tournament's data never passes through it.
 */

import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  parseBootstrapUrl,
  QbliveBootstrapError,
  QbliveClient,
  type QbliveSnapshot,
} from '@qbsheet/qblive-protocol';
import { DivisionPicker } from './components/DataTable';
import { Icon, type IconName } from './components/Icon';
import { Logo } from './components/Logo';
import { Final } from './views/Final';
import { Game } from './views/Game';
import { TeamHome, TeamPage, TeamsHome, TournamentHome } from './views/Home';
import { Schedule } from './views/Schedule';
import { Standings, Stats } from './views/Tables';
import { Updates } from './views/Updates';
import { FollowTeam, Problem, SelectPlayer } from './views/Onboarding';
import {
  LiveConnection,
  readCache,
  readLastPublication,
  rememberLastPublication,
  writeCache,
  type ConnectionState,
  type LiveWebState,
} from './state/store';
import { formatAge } from './state/format';
import {
  AWARDS,
  divisionOf,
  fieldOf,
  fieldsOf,
  liveGameForTeam,
  playersOf,
  teamName,
  withDivisions,
} from './state/derive';
import { boardLink, useRoute } from './state/route';
import { restoreSelections } from './state/selections';

/** Only a projector needs it, so phones do not load it. */
const Board = lazy(() => import('./views/Board'));

type TabId = 'home' | 'schedule' | 'standings' | 'stats' | 'updates';

const tabs: { id: TabId; label: string; icon: IconName }[] = [
  { id: 'home', label: 'Home', icon: 'home' },
  { id: 'schedule', label: 'Schedule', icon: 'schedule' },
  { id: 'standings', label: 'Standings', icon: 'standings' },
  { id: 'stats', label: 'Stats', icon: 'stats' },
  { id: 'updates', label: 'Updates', icon: 'updates' },
];

const emptyState: LiveWebState = {
  publicationId: null,
  backendOrigin: null,
  snapshot: null,
  manifest: null,
  followedTeamIds: [],
  selectedPlayerId: null,
  everyone: false,
  connection: 'loading',
  receivedAt: null,
  error: null,
};

/**
 * Resolve the bootstrap from the address bar, falling back to the last tournament this device saw
 * only for a bare visit (no tournament bootstrap attempt). A URL that clearly tries to name a
 * tournament but is malformed must show an error for that link, not silently open another
 * tournament.
 *
 * The fallback matters for the notification case: a tap that reopens the app does not always carry
 * the original invocation URL, and reopening on a blank screen would be the wrong answer.
 */
function resolveBootstrap(
  href: string,
): { publicationId: string; backendOrigin: string } | { error: string } {
  let hasBootstrapAttempt = false;
  try {
    hasBootstrapAttempt = hasBootstrapAttemptInUrl(href);
  } catch {
    // If href is not parseable, treat it as an attempt - do not fallback.
    hasBootstrapAttempt = true;
  }
  try {
    const bootstrap = parseBootstrapUrl(href);
    return { publicationId: bootstrap.publicationId, backendOrigin: bootstrap.backendOrigin };
  } catch (reason) {
    if (!hasBootstrapAttempt) {
      const last = readLastPublication();
      if (last) return last;
    }
    return {
      error:
        reason instanceof QbliveBootstrapError
          ? reason.message
          : 'That link does not name a QBSheet Live tournament.',
    };
  }
}

function hasBootstrapAttemptInUrl(href: string): boolean {
  const url = new URL(href, window.location.origin);
  if (/^\/t(\/|$)/.test(url.pathname)) return true;
  if (url.searchParams.has('b') || url.searchParams.has('v')) return true;
  return false;
}

export default function App() {
  /**
   * The bootstrap is resolved once, during the first render, rather than in an effect.
   *
   * It is a pure function of the address bar and cannot change while the page is open, so an effect
   * that computed it would only be a way to render an empty screen first and then correct it.
   */
  const [bootstrap] = useState(() => resolveBootstrap(window.location.href));
  const [state, setState] = useState<LiveWebState>(() => {
    if ('error' in bootstrap) return { ...emptyState, connection: 'error', error: bootstrap.error };
    const cached = readCache(bootstrap.publicationId);
    // The cached snapshot re-validates the cached selections on the way in: a team or player
    // that is gone from the saved snapshot must not survive the boot.
    const restored = restoreSelections(
      {
        followedTeamIds: cached?.followedTeamIds ?? [],
        selectedPlayerId: cached?.selectedPlayerId ?? null,
      },
      cached?.snapshot ?? null,
    );
    return {
      ...emptyState,
      ...cached,
      ...restored,
      publicationId: bootstrap.publicationId,
      backendOrigin: bootstrap.backendOrigin,
      connection: cached?.snapshot ? 'offline' : 'loading',
    };
  });
  const [tab, setTab] = useState<TabId>('home');
  /** The division somebody switched to. Until then it is the first followed team's. */
  const [switched, setSwitched] = useState<string | null>(null);
  const [choosing, setChoosing] = useState<'teams' | 'player' | null>(null);
  const { route, back, leave } = useRoute();
  const [showRemovedCache, setShowRemovedCache] = useState(false);
  const [now, setNow] = useState(() => new Date());
  const connectionRef = useRef<LiveConnection | null>(null);
  /** Goes up to connect all over again. */
  const [tries, setTries] = useState(0);
  const client = useMemo(() => ('error' in bootstrap ? null : new QbliveClient(bootstrap)), [bootstrap]);

  const name = state.snapshot?.tournament.name;
  useEffect(() => {
    document.title = name ? `${name} · QBSheet Live` : 'QBSheet Live';
  }, [name]);

  // A new page starts at its top.
  useEffect(() => {
    document.documentElement.scrollTop = 0;
  }, [tab, choosing]);

  // A ticking clock, so "Last updated 6 minutes ago" and "next event" stay honest without a reload.
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 20_000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if ('error' in bootstrap || !client) return;
    const { publicationId, backendOrigin } = bootstrap;
    rememberLastPublication(publicationId, backendOrigin);
    const cached = readCache(publicationId);

    const connection = new LiveConnection(client, {
      onSnapshot: (snapshot) =>
        setState((previous) => {
          // Re-validate personalization against the fresh rosters (see restoreSelections): a
          // withdrawn team clears both choices, a vanished player clears the player, and a
          // player from another team never survives. The corrected state is what persists.
          const restored = restoreSelections(previous, snapshot);
          const next: LiveWebState = {
            ...previous,
            ...restored,
            snapshot,
            receivedAt: Date.now(),
            connection: previous.connection === 'live' ? 'live' : 'polling',
            error: null,
          };
          writeCache(next);
          return next;
        }),
      onConnection: (connectionState: ConnectionState, error?: string) =>
        setState((previous) => ({
          ...previous,
          connection: connectionState,
          error: error ?? (connectionState === 'error' ? previous.error : null),
        })),
    });
    connectionRef.current = connection;
    void connection.start(cached?.snapshot ?? null);

    // Coming back to a backgrounded tab should show current data, not whatever it had on the way out.
    const onVisible = () => {
      if (document.visibilityState === 'visible') void connection.refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      connection.stop();
      connectionRef.current = null;
    };
  }, [bootstrap, client, tries]);

  // A TV may be given its link before the tournament is published, and nobody is there to try again.
  const waiting = route === 'tv' && state.connection === 'removed';
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => setTries((n) => n + 1), 60_000);
    return () => clearInterval(timer);
  }, [waiting]);

  /** Change what this device follows, and remember it. */
  const personalize = useCallback((change: (previous: LiveWebState) => Partial<LiveWebState>) => {
    setSwitched(null);
    setState((previous) => {
      const next = { ...previous, ...change(previous) };
      // A player goes with a team. Leaving the team leaves the player too.
      Object.assign(next, restoreSelections(next, next.snapshot));
      writeCache(next);
      return next;
    });
  }, []);

  const refresh = useCallback(() => {
    setState((previous) => ({
      ...previous,
      connection: previous.snapshot ? 'offline' : 'loading',
    }));
    void connectionRef.current?.refresh();
  }, []);

  const stale =
    state.connection === 'offline' || state.connection === 'polling' || state.connection === 'removed';
  const age = useMemo(() => formatAge(state.receivedAt, now.getTime()), [state.receivedAt, now]);
  const savedAge = age.replace(/^Updated\s*/i, '');

  if (route === 'tv' && 'error' in bootstrap === false && (waiting || !state.snapshot)) {
    return (
      <div className="board" data-tv>
        <main>
          <h2>Waiting for tournament</h2>
        </main>
      </div>
    );
  }
  if (state.connection === 'removed' && (!state.snapshot || !showRemovedCache)) {
    return (
      <Problem
        title="This tournament is no longer available"
        detail={state.error ?? 'The tournament was unpublished or deleted.'}
        {...(state.snapshot
          ? { secondaryLabel: 'View saved copy', onSecondary: () => setShowRemovedCache(true) }
          : {})}
      />
    );
  }
  if (state.connection === 'error' && !state.snapshot) {
    return <Problem title="This link did not open a tournament" detail={state.error ?? 'Unknown problem.'} />;
  }
  if (state.connection === 'offline' && !state.snapshot) {
    return (
      <Problem
        title="The tournament server is offline"
        detail={state.error ?? 'The tournament server could not be reached.'}
        onRetry={refresh}
      />
    );
  }
  if (!state.snapshot) {
    return (
      <div className="gate">
        <h1>Loading…</h1>
        <p className="lede">Fetching the tournament.</p>
      </div>
    );
  }
  const snapshot = withDivisions(state.snapshot);

  const { followedTeamIds, selectedPlayerId } = state;
  if (route === 'board' || route === 'tv') {
    return (
      <Suspense fallback={null}>
        <Board snapshot={snapshot} now={now} live={!stale} onLeave={route === 'board' ? leave : null} />
      </Suspense>
    );
  }
  const choose = () => {
    setTab('home');
    setChoosing('teams');
  };
  const following = followedTeamIds.length > 0;
  if (!route && (choosing === 'teams' || (!following && !state.everyone))) {
    return (
      <>
        {state.connection === 'removed' && <RemovedWarning age={savedAge} />}
        <FollowTeam
          snapshot={snapshot}
          followed={followedTeamIds}
          onFollow={(ids) => {
            const players = ids.some((id) => playersOf(snapshot, id).length > 0);
            personalize(() => ({ followedTeamIds: ids, everyone: false }));
            setChoosing(players ? 'player' : null);
          }}
          onEveryone={() => {
            personalize(() => ({ followedTeamIds: [], everyone: true }));
            setChoosing(null);
          }}
        />
      </>
    );
  }
  if (!route && choosing === 'player') {
    return (
      <SelectPlayer
        snapshot={snapshot}
        teamIds={followedTeamIds}
        selectedPlayerId={selectedPlayerId}
        onSelect={(id) => {
          personalize(() => ({ selectedPlayerId: id }));
          setChoosing(null);
        }}
      />
    );
  }
  const toggle = (teamId: string) =>
    personalize((previous) => {
      const ids = previous.followedTeamIds.includes(teamId)
        ? previous.followedTeamIds.filter((id) => id !== teamId)
        : [...previous.followedTeamIds, teamId];
      return { followedTeamIds: ids, everyone: ids.length === 0 };
    });
  const hasStats = fieldsOf(snapshot).some(({ field }) =>
    field.statistics.some((table) => table.scope !== AWARDS),
  );
  const shown = tabs.filter((entry) => entry.id !== 'stats' || hasStats);
  // The director can stop showing stats while somebody is looking at them.
  const current = shown.some((entry) => entry.id === tab) ? tab : 'home';
  const divisions = snapshot.tournament.divisions ?? [];
  const division =
    divisions.find((entry) => entry.id === switched) ??
    divisionOf(snapshot, followedTeamIds[0]) ??
    divisions.at(0);
  const field = fieldOf(snapshot, division?.id);
  const picker = divisions.length > 1 && (
    <DivisionPicker divisions={divisions} at={division?.id} onChange={setSwitched} />
  );

  return (
    <>
      <a
        className="skip-link"
        href="#main"
        onClick={(event) => {
          // The address says which game or team is open. Following this link would close it.
          event.preventDefault();
          document.getElementById('main')?.focus();
        }}
      >
        Skip to content
      </a>
      <header className="masthead">
        <div className="masthead-inner">
          <h1>{snapshot.tournament.name}</h1>
          <nav className="tabbar" aria-label="Sections">
            {shown.map((entry) => (
              <button
                key={entry.id}
                type="button"
                aria-current={!route && current === entry.id ? 'page' : undefined}
                onClick={() => {
                  setTab(entry.id);
                  leave();
                }}
              >
                <Icon name={entry.icon} />
                {entry.label}
              </button>
            ))}
          </nav>
          <span className="status" data-connection={state.connection}>
            <span className="status-dot" aria-hidden="true" />
            {state.connection === 'live'
              ? 'Live'
              : state.connection === 'offline'
                ? 'Offline'
                : state.connection === 'removed'
                  ? 'Removed'
                  : 'Updated'}
          </span>
        </div>
      </header>

      <main className="app" id="main" tabIndex={-1}>
        {following && !stale && <Spoken snapshot={snapshot} teamIds={followedTeamIds} />}
        {/* An explicit staleness line whenever the data is not arriving over a socket. Live Web
            never lets cached data look current. */}
        {stale && (
          <p className="stale" role="status">
            {state.connection === 'removed'
              ? `Removed · saved copy ${savedAge.toLowerCase()}`
              : `${age}${state.connection === 'offline' ? ' · reconnecting' : ''}`}{' '}
            {state.connection !== 'removed' && (
              <button type="button" className="link" onClick={refresh}>
                Refresh
              </button>
            )}
          </p>
        )}
        {snapshot.final && (route || current !== 'home') && (
          <p className="over" role="status">
            Final results. This tournament is over.
          </p>
        )}

        {route && 'game' in route ? (
          <Game
            snapshot={snapshot}
            gameId={route.game}
            client={client}
            followedTeamIds={followedTeamIds}
            selectedPlayerId={selectedPlayerId}
            onBack={back}
          />
        ) : route ? (
          <TeamPage
            snapshot={snapshot}
            teamId={route.team}
            selectedPlayerId={selectedPlayerId}
            now={now}
            onBack={back}
            following={followedTeamIds.includes(route.team)}
            onFollow={() => toggle(route.team)}
          />
        ) : (
          <>
            {current === 'home' && snapshot.final && (
              <Final
                snapshot={snapshot}
                field={field}
                picker={picker}
                now={now}
                followedTeamIds={followedTeamIds}
                selectedPlayerId={selectedPlayerId}
                onChoose={choose}
              />
            )}
            {current === 'home' &&
              !snapshot.final &&
              (followedTeamIds.length > 1 ? (
                <TeamsHome snapshot={snapshot} teamIds={followedTeamIds} now={now} onChoose={choose} />
              ) : following ? (
                <TeamHome
                  snapshot={snapshot}
                  teamId={followedTeamIds[0]}
                  selectedPlayerId={selectedPlayerId}
                  now={now}
                  onChoose={choose}
                />
              ) : (
                <TournamentHome snapshot={snapshot} now={now} onChoose={choose} />
              ))}
            {current === 'schedule' && (
              <Schedule snapshot={snapshot} field={field} picker={picker} followedTeamIds={followedTeamIds} />
            )}
            {current === 'standings' && (
              <Standings snapshot={field} picker={picker} followedTeamIds={followedTeamIds} />
            )}
            {current === 'stats' && (
              <Stats
                snapshot={field}
                picker={picker}
                followedTeamIds={followedTeamIds}
                selectedPlayerId={selectedPlayerId}
              />
            )}
            {current === 'updates' && (
              <Updates snapshot={snapshot} followedTeamIds={followedTeamIds} now={now} />
            )}
          </>
        )}

        <footer className="foot">
          <a href="https://qbsheet.com/about/qblive/">
            <Logo />
          </a>
          <a className="wide-only" href={boardLink}>
            Projector view
          </a>
          {state.backendOrigin === HOSTED && (
            <a href={reportUrl(snapshot.publicationId)} target="_blank" rel="noreferrer">
              Report this page
            </a>
          )}
        </footer>
      </main>
    </>
  );
}

/** The copy that QBSheet runs, so QBSheet can take a page on it down. */
const HOSTED = 'https://live-api.qbsheet.com';
const reportUrl = (id: string) =>
  `https://github.com/gbyo/qbsheet/issues/new?${new URLSearchParams({ title: `Live page ${id}`, body: 'What is wrong with this page?\n\nThis report is public, so leave out names and private details.' })}`;

function RemovedWarning({ age }: { age: string }) {
  return (
    <p className="stale" role="status">
      This tournament is no longer published. Showing a saved copy · {age.toLowerCase()}.
    </p>
  );
}

/** The followed teams' scores in a sentence, for a screen reader. It is read out when a score changes, and not before. */
function Spoken({ snapshot, teamIds }: { snapshot: QbliveSnapshot; teamIds: string[] }) {
  const games = new Map(
    teamIds.flatMap((id) => liveGameForTeam(snapshot, id) ?? []).map((game) => [game.gameId, game]),
  );
  const said = [...games.values()].flatMap(({ scores }) =>
    scores ? [scores.map(({ teamId, score }) => `${teamName(snapshot, teamId)} ${score}`).join(', ')] : [],
  );
  return (
    <p className="skip-link" role="status" aria-atomic="true">
      {said.join('. ')}
    </p>
  );
}
