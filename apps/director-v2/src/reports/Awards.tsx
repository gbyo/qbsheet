import type { Awards as Settings, PlayerWinner, ReportView } from '@qbsheet/hub-types';
import { useGo } from '../Answers';
import { Counter } from '../ui/Counter';
import { percent, playerId, rate, teamId, To, whole } from './parts';

const place = (row: { rank: number; shared: boolean }) => (row.shared ? `${row.rank}=` : row.rank);
const SHARES = [0, 10, 20, 25, 30, 40, 50, 60, 70, 75, 80, 90, 100];

/** Who gets one. Everybody level with the last person on a list is on it too. */
export function Awards({ view }: { view: ReportView }) {
  const { settings, part, teams, players } = view.awards;
  const scored = (p: PlayerWinner) => `${rate(p.per_regulation, 2)} PP${view.rules.tossups}TUH`;
  return (
    <div className="highlights awards">
      {teams.map((a) => (
        <section key={a.title}>
          <h2>{a.title}</h2>
          <ol>
            {a.rows.map((t) => (
              <li key={t.team}>
                <b>{place(t)}</b>
                <span>
                  <To page="teams" id={teamId(t.team)}>
                    {t.name}
                  </To>
                  <small>{[t.wins, t.losses, ...(t.ties ? [t.ties] : [])].map(whole).join('–')}</small>
                </span>
              </li>
            ))}
          </ol>
        </section>
      ))}
      {players.map((a) => (
        <section key={a.title}>
          <h2>
            {a.title}
            {settings.first_part && part && <small>{part}</small>}
          </h2>
          <ol>
            {a.rows.map((p) => (
              <li key={playerId(p.team, p.name)}>
                <b>{place(p)}</b>
                <span>
                  <To page="players" id={playerId(p.team, p.name)}>
                    {p.name}
                  </To>
                  <small>
                    {p.team_name}, {scored(p)}
                  </small>
                </span>
              </li>
            ))}
          </ol>
          {a.left_out.length > 0 && (
            <p className="note">
              Heard less than {settings.least_heard}% of their team’s tossups:{' '}
              {a.left_out
                .map((p) => `${p.name} (${p.team_name}), ${scored(p)}, ${percent(p.heard)}`)
                .join('; ')}
              .
            </p>
          )}
        </section>
      ))}
    </div>
  );
}

/** How many there are, and who can have one. On the screen only. */
export function AwardSettings({ view }: { view: ReportView }) {
  const { go } = useGo();
  const { settings, part } = view.awards;
  const set = (change: Partial<Settings>) =>
    void go({ do: 'set-awards', awards: { ...settings, ...change } });
  const shares = [...new Set([...SHARES, settings.least_heard])].sort((a, b) => a - b);
  return (
    <div className="settings">
      <Counter
        label="Top teams"
        value={settings.teams}
        min={0}
        max={50}
        onChange={(teams) => set({ teams })}
      />
      <Counter
        label="Top scorers"
        value={settings.players}
        min={0}
        max={100}
        onChange={(players) => set({ players })}
      />
      <label className="setting">
        <span>Tossups a player must hear</span>
        <select
          className="input"
          value={settings.least_heard}
          onChange={(e) => set({ least_heard: Number(e.target.value) })}
        >
          {shares.map((n) => (
            <option key={n} value={n}>
              {n ? `${n}% of the team’s` : 'Any number'}
            </option>
          ))}
        </select>
      </label>
      {part && (
        <label className="setting">
          <span>Games that count for scorers</span>
          <select
            className="input"
            value={settings.first_part ? 'first' : 'all'}
            onChange={(e) => set({ first_part: e.target.value === 'first' })}
          >
            <option value="all">All games</option>
            <option value="first">{part} only</option>
          </select>
        </label>
      )}
    </div>
  );
}
