import type { ReportGroup, ReportView, TeamLine } from '@qbsheet/hub-types';
import { list } from '../ui/words';
import { Figures, Heads, Key, Missing, Tags, teamColumns, teamId, To, Wide, type Column } from './parts';

const REASONS: Record<string, string> = {
  'Head to head': 'who beat whom',
  Tiebreaker: 'a tiebreaker game',
  "Director's decision": 'the tournament director’s decision',
};

export function Standings({ view }: { view: ReportView }) {
  const ties = view.teams.some((t) => t.line.ties > 0);
  const columns = teamColumns(view, ties);
  return (
    <>
      {view.finished && (view.stages.length > 1 || view.swaps.length > 0) && (
        <section>
          <h2>
            Final places <small>Records count every game</small>
          </h2>
          <Wide>
            <table className="stat">
              <Head columns={columns} />
              <tbody>
                {view.teams.map((t) => (
                  <tr key={t.line.team}>
                    <td>{t.shared ? `${t.rank}=` : t.rank}</td>
                    <Name line={t.line} dropped={t.dropped} />
                    <Figures columns={columns} row={t.line} />
                  </tr>
                ))}
              </tbody>
            </table>
          </Wide>
          <Swaps view={view} />
        </section>
      )}
      {view.stages.map((s) => (
        <section key={s.name}>
          {(view.stages.length > 1 || s.groups.length > 1) && (
            <h2>
              {s.name}
              {s.carries_over && <small>Earlier games between these teams still count</small>}
            </h2>
          )}
          {s.groups.map((g) => (
            <Group key={g.name} group={g} alone={s.groups.length === 1} columns={columns} view={view} />
          ))}
        </section>
      ))}
      <Missing view={view} />
      <Key columns={columns} />
    </>
  );
}

/** Teams that do not finish where the games put them, and why. */
function Swaps({ view }: { view: ReportView }) {
  const name = (id: number) => view.teams.find((t) => t.line.team === id)?.line.name;
  return view.swaps.map((s, i) => (
    <p key={i} className="note">
      The director traded the places of {name(s.teams[0])} and {name(s.teams[1])}. {s.reason}
    </p>
  ));
}

function Head({ columns }: { columns: Column<TeamLine>[] }) {
  return (
    <thead>
      <tr>
        <th scope="col">
          <span className="sr">Rank</span>
        </th>
        <th scope="col" className="name">
          Team
        </th>
        <Heads columns={columns} />
      </tr>
    </thead>
  );
}

function Name({ line, dropped }: { line: TeamLine; dropped?: boolean }) {
  return (
    <th scope="row">
      <To page="teams" id={teamId(line.team)}>
        {line.name}
      </To>
      <Tags tags={line.tags} />
      {dropped && <small>Left the tournament</small>}
    </th>
  );
}

function Group({
  group,
  alone,
  columns,
  view,
}: {
  group: ReportGroup;
  alone: boolean;
  columns: Column<TeamLine>[];
  view: ReportView;
}) {
  const begun = group.rows.some((r) => r.line.wins + r.line.losses + r.line.ties > 0);
  const onward = group.rows.some((r) => r.to);
  const reasons = [
    ...new Set(group.rows.flatMap((r) => (r.because ? [REASONS[r.because] ?? r.because.toLowerCase()] : []))),
  ];
  return (
    <div className="group">
      <Wide>
        <table className="stat">
          {!alone && <caption>{group.name}</caption>}
          <thead>
            <tr>
              <th scope="col">
                <span className="sr">Rank</span>
              </th>
              <th scope="col" className="name">
                Team
              </th>
              <Heads columns={columns} />
              {onward && (
                <th scope="col" className="name">
                  Next
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {group.rows.map((r) => (
              <tr key={r.line.team}>
                <td>{begun && (r.shared ? `${r.rank}=` : r.rank)}</td>
                <Name line={r.line} dropped={view.teams.find((t) => t.line.team === r.line.team)?.dropped} />
                <Figures columns={columns} row={r.line} />
                {onward && <td className="name">{r.to}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </Wide>
      {reasons.length > 0 && <p className="note">Equal records are separated by {list(reasons)}.</p>}
    </div>
  );
}

/** Who beat whom, for every group in every stage. */
export function HeadToHead({ view }: { view: ReportView }) {
  return view.stages.map((s) => (
    <section key={s.name}>
      <h2>{s.name}</h2>
      {s.groups.map((g) => {
        const teams = g.rows.map((r) => r.line);
        const members = new Set(teams.map((t) => t.team));
        const games = view.games.filter(
          (x) => (s.carries_over || x.stage === s.name) && x.sides.every((side) => members.has(side.team)),
        );
        return (
          <div className="group" key={g.name}>
            <Wide>
              <table className="stat grid">
                {s.groups.length > 1 && <caption>{g.name}</caption>}
                <thead>
                  <tr>
                    <th scope="col" className="name">
                      Team
                    </th>
                    {teams.map((t) => (
                      <th key={t.team} scope="col">
                        {t.name}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {teams.map((a) => (
                    <tr key={a.team}>
                      <th scope="row">{a.name}</th>
                      {teams.map((b) => (
                        <td key={b.team} className={a === b ? 'self' : undefined}>
                          {a !== b &&
                            games
                              .filter((x) => x.sides.some((k) => k.team === a.team))
                              .filter((x) => x.sides.some((k) => k.team === b.team))
                              .map((x) => {
                                const me = x.sides[0].team === a.team ? 0 : 1;
                                const how =
                                  x.winner === me ? 'won' : x.winner === null && !x.forfeit ? 'tied' : 'lost';
                                return (
                                  <span key={x.id} className={how}>
                                    {how === 'won' ? 'W' : how === 'lost' ? 'L' : 'T'}{' '}
                                    {x.forfeit
                                      ? 'forfeit'
                                      : `${x.sides[me].points}–${x.sides[1 - me].points}`}
                                  </span>
                                );
                              })}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </Wide>
          </div>
        );
      })}
    </section>
  ));
}
