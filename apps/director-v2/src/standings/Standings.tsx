import { useState } from 'react';
import type { GroupTable, RunView, StandingsView } from '@qbsheet/hub-types';
import { Button } from '@qbsheet/ui';
import { useView } from '../hub';
import { Icon } from '../ui/Icon';
import { PageHead } from '../ui/PageHead';
import { count, list, points } from '../ui/words';

const REASONS: Record<string, string> = {
  'Head to head': 'who beat whom',
  'Points per game': 'points per game',
  "Director's decision": 'your decision',
};
const per = (n: number | null) => (n === null ? '–' : n.toFixed(1).replace('-', '−'));

export function Standings({ day }: { day: RunView }) {
  const { view } = useView('standings');
  const [players, setPlayers] = useState(false);
  if (!view) return null;
  if (!view.stages.length) {
    return (
      <main className="standings">
        <PageHead title="Standings">
          These appear once there is a schedule, and update by themselves as games finish.
        </PageHead>
      </main>
    );
  }
  return (
    <main className="standings">
      <div className="print-only print-title">
        <h1>{view.name}</h1>
        <p>
          {players ? 'Player statistics' : 'Standings'}. {asOf(day)}
        </p>
      </div>
      <PageHead
        title="Standings"
        actions={
          <Button onPress={() => window.print()}>
            <Icon name="print" /> Print
          </Button>
        }
      >
        {asOf(day)}
      </PageHead>
      <div className="switch" role="group" aria-label="Show">
        <button type="button" aria-pressed={!players} onClick={() => setPlayers(false)}>
          Teams
        </button>
        <button type="button" aria-pressed={players} onClick={() => setPlayers(true)}>
          Players
        </button>
      </div>
      {players ? <Players view={view} /> : <TeamTables view={view} />}
    </main>
  );
}

function asOf(day: RunView) {
  if (day.finished) return 'Final. Every game is finished.';
  const rounds = day.day.flatMap((d) => (d.kind === 'round' ? [d] : []));
  const playing = rounds.filter((r) => r.state === 'playing').map((r) => String(r.round));
  if (playing.length) return `Round ${list(playing)} is still being played, so these will change.`;
  const done = rounds.filter((r) => r.state === 'done').at(-1);
  return done ? `After round ${done.round}.` : 'No games have finished yet.';
}

function TeamTables({ view }: { view: StandingsView }) {
  return view.stages.map((s) => (
    <section key={s.name}>
      {view.stages.length > 1 && (
        <h2>
          {s.name}
          {s.carries_over && <small>Earlier games between these teams still count</small>}
        </h2>
      )}
      <div className="tables">
        {s.groups.map((g) => (
          <TeamTable key={g.name} group={g} alone={s.groups.length === 1} />
        ))}
      </div>
    </section>
  ));
}

function TeamTable({ group, alone }: { group: GroupTable; alone: boolean }) {
  const ties = group.rows.some((r) => r.ties > 0);
  const reasons = [
    ...new Set(group.rows.flatMap((r) => (r.because ? [REASONS[r.because] ?? r.because] : []))),
  ];
  const begun = group.rows.some((r) => r.wins + r.losses + r.ties > 0);
  return (
    <div>
      <table className="table">
        {!alone && <caption>{group.name}</caption>}
        <thead>
          <tr>
            <th scope="col">
              <span className="sr">Rank</span>
            </th>
            <th scope="col" className="wide">
              Team
            </th>
            <th scope="col">W</th>
            <th scope="col">L</th>
            {ties && <th scope="col">T</th>}
            <th scope="col">Points per game</th>
            <th scope="col">Points against</th>
          </tr>
        </thead>
        <tbody>
          {group.rows.map((r) => (
            <tr key={r.team} className={r.dropped ? 'dropped' : undefined}>
              <td>{begun ? r.rank : ''}</td>
              <th scope="row">
                {r.name}
                {r.dropped && <small>Left the tournament</small>}
              </th>
              <td>{r.wins}</td>
              <td>{r.losses}</td>
              {ties && <td>{r.ties}</td>}
              <td>{per(r.points_per_game)}</td>
              <td>{per(r.points_against_per_game)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {reasons.length > 0 && <p className="table-note">Equal records are separated by {list(reasons)}.</p>}
    </div>
  );
}

function Players({ view }: { view: StandingsView }) {
  const missing = view.games_without_players;
  return (
    <section>
      {missing > 0 && (
        <p className="muted">
          {count(missing, 'game')} {missing === 1 ? 'was' : 'were'} typed in without player scores, so{' '}
          {missing === 1 ? 'it is' : 'they are'} not counted here.
        </p>
      )}
      {view.players.length > 0 && (
        <table className="table players">
          <thead>
            <tr>
              <th scope="col">
                <span className="sr">Rank</span>
              </th>
              <th scope="col" className="wide">
                Player
              </th>
              <th scope="col" className="wide">
                Team
              </th>
              <th scope="col">Games</th>
              {view.values.map((v) => (
                <th key={v} scope="col">
                  {String(v).replace('-', '−')}s
                </th>
              ))}
              <th scope="col">Tossups heard</th>
              <th scope="col">Points</th>
              <th scope="col">Points per game</th>
            </tr>
          </thead>
          <tbody>
            {view.players.map((p, i) => (
              <tr key={`${p.team}/${p.name}`}>
                <td>{i + 1}</td>
                <th scope="row">{p.name}</th>
                <td className="wide">{p.team}</td>
                <td>{p.games}</td>
                {p.counts.map((c, k) => (
                  <td key={k}>{c}</td>
                ))}
                <td>{p.tossups_heard}</td>
                <td>{points(p.points)}</td>
                <td>{per(p.points_per_game)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
