/**
 * QBSheet Live Web.
 *
 * Bootstraps from the URL, loads the tournament directly from *its* backend, and renders five tabs.
 * `live.qbsheet.com` serves this file and the Apple association files, and nothing else: the
 * tournament's data never passes through it.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { parseBootstrapUrl, QbliveBootstrapError, QbliveClient } from '@qbsheet/qblive-protocol';
import { Icon, type IconName } from './components/Icon';
import { TeamHome, TournamentHome } from './views/Home';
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
import { publishesPlayers } from './state/derive';
import { restoreSelections } from './state/selections';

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
  followedTeamId: null,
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
        followedTeamId: cached?.followedTeamId ?? null,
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
  const [choosingPlayer, setChoosingPlayer] = useState(false);
  const [showRemovedCache, setShowRemovedCache] = useState(false);
  const [now, setNow] = useState(() => new Date());
  const connectionRef = useRef<LiveConnection | null>(null);

  const name = state.snapshot?.tournament.name;
  useEffect(() => {
    document.title = name ? `${name} · QBSheet Live` : 'QBSheet Live';
  }, [name]);

  // A new page starts at its top.
  useEffect(() => {
    document.documentElement.scrollTop = 0;
  }, [tab, state.followedTeamId, state.everyone]);

  // A ticking clock, so "Last updated 6 minutes ago" and "next event" stay honest without a reload.
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 20_000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if ('error' in bootstrap) return;
    const { publicationId, backendOrigin } = bootstrap;
    rememberLastPublication(publicationId, backendOrigin);
    const cached = readCache(publicationId);

    const client = new QbliveClient({ backendOrigin, publicationId });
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
  }, [bootstrap]);

  const follow = useCallback((teamId: string) => {
    setState((previous) => {
      // Following a different team never carries the previous team's player: the chooser opens
      // next, and skipping it leaves the new team with no stale player selected.
      const next = { ...previous, followedTeamId: teamId, selectedPlayerId: null, everyone: false };
      writeCache(next);
      return next;
    });
    setChoosingPlayer(true);
  }, []);

  const selectPlayer = useCallback((playerId: string | null) => {
    setState((previous) => {
      const next = { ...previous, selectedPlayerId: playerId };
      writeCache(next);
      return next;
    });
    setChoosingPlayer(false);
  }, []);

  const seeEveryone = useCallback(() => {
    setState((previous) => {
      const next = { ...previous, everyone: true };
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
  const snapshot = state.snapshot;

  const choose = () => {
    setState((previous) => {
      const next = { ...previous, followedTeamId: null, selectedPlayerId: null, everyone: false };
      writeCache(next);
      return next;
    });
    setTab('home');
  };

  if (!state.followedTeamId && !state.everyone) {
    return (
      <>
        {state.connection === 'removed' && <RemovedWarning age={savedAge} />}
        <FollowTeam snapshot={snapshot} onFollow={follow} onEveryone={seeEveryone} />
      </>
    );
  }
  if (state.followedTeamId && choosingPlayer && publishesPlayers(snapshot)) {
    return (
      <SelectPlayer
        snapshot={snapshot}
        teamId={state.followedTeamId}
        onSelect={(playerId) => selectPlayer(playerId)}
        onSkip={() => setChoosingPlayer(false)}
      />
    );
  }
  const shown = tabs.filter((entry) => entry.id !== 'stats' || snapshot.statistics.length > 0);
  // The director can stop showing stats while somebody is looking at them.
  const current = shown.some((entry) => entry.id === tab) ? tab : 'home';

  return (
    <>
      <a className="skip-link" href="#main">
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
                aria-current={current === entry.id ? 'page' : undefined}
                onClick={() => setTab(entry.id)}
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

      <main className="app" id="main">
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
        {snapshot.final && (
          <p className="over" role="status">
            Final results. This tournament is over.
          </p>
        )}

        {current === 'home' &&
          (state.followedTeamId ? (
            <TeamHome
              snapshot={snapshot}
              followedTeamId={state.followedTeamId}
              selectedPlayerId={state.selectedPlayerId}
              now={now}
              onChoose={choose}
            />
          ) : (
            <TournamentHome snapshot={snapshot} now={now} onChoose={choose} />
          ))}
        {current === 'schedule' && <Schedule snapshot={snapshot} followedTeamId={state.followedTeamId} />}
        {current === 'standings' && <Standings snapshot={snapshot} followedTeamId={state.followedTeamId} />}
        {current === 'stats' && (
          <Stats
            snapshot={snapshot}
            followedTeamId={state.followedTeamId}
            selectedPlayerId={state.selectedPlayerId}
          />
        )}
        {current === 'updates' && (
          <Updates snapshot={snapshot} followedTeamId={state.followedTeamId} now={now} />
        )}

        <footer className="foot">
          <a href="https://qbsheet.com/about/qblive/">QBSheet Live</a>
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
