/** Reports as files: web pages to publish, and the formats other statistics programs read. */
import type { ReportView, SideReport } from '@qbsheet/hub-types';
import { longDate } from '../ui/words';
import { PAGES } from './pages';
import { Going } from './parts';
import styles from './report.css?inline';

const file = (id: string) => (id === 'standings' ? 'index.html' : `${id}.html`);

/** Every report as its own page, linked to each other, in one zip. Needs nothing but a browser. */
export async function webPages(view: ReportView, part: string | null = null): Promise<Uint8Array> {
  const [{ renderToStaticMarkup }, { zipStatReportBundle }] = await Promise.all([
    import('react-dom/server'),
    import('@qbsheet/tournament-formats'),
  ]);
  const pages = PAGES.filter((p) => p.has(view));
  const there = new Set<string>(pages.map((p) => p.id));
  const { date, place, question_set } = view.details;
  return zipStatReportBundle(
    pages.map(({ id, title, Page }) => ({
      name: file(id),
      content: `<!doctype html>\n${renderToStaticMarkup(
        <html lang="en">
          <head>
            <meta charSet="utf-8" />
            <meta name="viewport" content="width=device-width, initial-scale=1" />
            <title>{[title, part, view.name].filter(Boolean).join(', ')}</title>
            <style dangerouslySetInnerHTML={{ __html: styles }} />
          </head>
          <body className="report-page">
            <header>
              <h1>{view.name}</h1>
              <p>{[part, longDate(date), place, question_set].filter(Boolean).join(' · ')}</p>
              <nav aria-label="Reports">
                {pages.map((p) => (
                  <a key={p.id} href={file(p.id)} aria-current={p.id === id ? 'page' : undefined}>
                    {p.title}
                  </a>
                ))}
              </nav>
            </header>
            <main className="report">
              <Going.Provider
                value={(page, anchor) =>
                  there.has(page) ? `${page === id ? '' : file(page)}#${anchor}` : (undefined as never)
                }
              >
                <Page view={view} />
              </Going.Provider>
            </main>
          </body>
        </html>,
      )}`,
    })),
  );
}

/** The file SQBS keeps, which NAQT and the Quizbowl Resource Center both take. */
export async function sqbs(view: ReportView): Promise<string> {
  const { exportSqbsTournamentFile } = await import('@qbsheet/tournament-formats');
  const teams = view.teams.map((t) => ({
    name: t.line.name,
    divisionIndex: -1,
    players: view.players.filter((p) => p.team === t.line.team).map((p) => p.name),
    id: t.line.team,
  }));
  const { rules } = view;
  const four = (counts: number[]) =>
    Array.from({ length: 4 }, (_, i) => counts[i] ?? 0) as [number, number, number, number];
  const side = (s: SideReport, tossups: number | null, overtime: boolean) => {
    const at = teams.findIndex((t) => t.id === s.team);
    const right = view.values.reduce((n, v, i) => n + (v > 0 ? s.counts[i] : 0), 0);
    return {
      teamIndex: at,
      score: s.points,
      bonusesHeard: s.bonuses_heard,
      bonusPoints: s.bonus_points,
      bouncebacksHeard: s.bouncebacks_heard,
      bouncebackPoints: s.bounceback_points,
      tossupsWithoutBonus: overtime && rules.bonuses ? Math.max(right - s.bonuses_heard, 0) : 0,
      lightningPoints: s.lightning,
      players: s.players
        .filter((p) => p.heard > 0)
        .map((p) => ({
          playerIndex: teams[at].players.findIndex((n) => n.toLowerCase() === p.name.toLowerCase()),
          gamesPlayed: tossups ? Math.min(p.heard / tossups, 1) : 1,
          counts: four(p.counts),
          points: p.points,
        })),
    };
  };
  const made = exportSqbsTournamentFile({
    tournamentName: view.name,
    pointValues: view.values,
    useBonuses: rules.bonuses,
    bouncebacks: rules.bouncebacks,
    trackPowers: rules.power !== null,
    trackLightning: rules.lightning,
    divisions: [],
    teams: teams.map(({ name, players, divisionIndex }) => ({ name, players, divisionIndex })),
    // SQBS totals every game it is given, and a tiebreaker counts toward no statistics.
    games: view.games
      .filter((g) => !g.tiebreaker)
      .map((g) => ({
        id: g.id,
        round: g.round,
        left: side(g.sides[0], g.tossups, g.overtime),
        right: side(g.sides[1], g.tossups, g.overtime),
        tossupsHeard: g.tossups,
        overtime: g.overtime,
        forfeitWinner: g.forfeit ? (g.winner === 0 ? 'left' : 'right') : null,
      })),
    packetNames: view.rounds.map((r) => r.packet),
  });
  if (!made.ok) throw new Error(made.errors[0]?.message ?? 'The SQBS file could not be made.');
  return made.value.text;
}

/** Hand a file to the browser's downloads. */
export function download(name: string, contents: BlobPart, type: string) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([contents], { type }));
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}
