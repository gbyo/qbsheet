import { useEffect, useMemo, useState } from 'react';
import type { ReportView, RunView } from '@qbsheet/hub-types';
import { Button } from '@qbsheet/ui';
import { useGo } from '../Answers';
import { AWAY } from '../away';
import { hub, useView } from '../hub';
import { Letterhead, Paper } from '../print/Paper';
import { Icon } from '../ui/Icon';
import { PageHead } from '../ui/PageHead';
import { Print } from '../ui/Print';
import { Sheet } from '../ui/Sheet';
import { list, longDate } from '../ui/words';
import { download, sqbs, webPages } from './files';
import { PAGES } from './pages';
import { Places } from './Places';
import { Going, within, type PageId } from './parts';
import './report.css';

/** Every report, always up to date. Names lead from one to another. */
export function Stats({ day }: { day: RunView }) {
  const { view } = useView('reports');
  const [at, setAt] = useState<{ page: PageId; id?: string }>({ page: 'standings' });
  const [saving, setSaving] = useState(false);
  const [places, setPlaces] = useState(false);
  /** One part of the day, such as the prelims, or all of it. */
  const [part, setPart] = useState<string | null>(null);
  useEffect(() => {
    if (at.id) document.getElementById(at.id)?.scrollIntoView();
    else window.scrollTo(0, 0);
  }, [at]);
  const going = useMemo(() => (page: PageId, id: string) => () => setAt({ page, id }), []);
  if (!view) return null;
  const chosen = view.sections.some((s) => s.name === part) ? part : null;
  const pages = PAGES.filter((p) => p.has(within(view, chosen)));
  const shown = pages.find((p) => p.id === at.page) ?? pages[0];
  const only = shown?.whole ? null : chosen;
  const seen = within(view, only);
  if (!shown) {
    return (
      <main className="stats">
        <PageHead title="Stats">Standings and statistics appear once there is a schedule.</PageHead>
      </main>
    );
  }
  const { date, place, question_set } = view.details;
  return (
    <main className="stats">
      <PageHead
        title={shown.title}
        actions={
          <>
            {day.finished && !only && shown.id === 'standings' && (
              <Button onPress={() => setPlaces(true)}>
                <Icon name="edit" /> Change places
              </Button>
            )}
            <Print />
            {!AWAY && (
              <Button onPress={() => setSaving(true)}>
                <Icon name="save" /> Export
              </Button>
            )}
          </>
        }
      >
        {asOf(day)}
      </PageHead>
      {view.sections.length > 1 && !shown.whole && (
        <div className="report-scope" role="group" aria-label="Which games">
          {[null, ...view.sections.map((s) => s.name)].map((name) => (
            <button key={name ?? ''} type="button" aria-pressed={name === only} onClick={() => setPart(name)}>
              {name ?? 'All games'}
            </button>
          ))}
        </div>
      )}
      <nav className="report-tabs" aria-label="Reports">
        {pages.map((p) => (
          <button
            key={p.id}
            type="button"
            aria-current={p === shown ? 'page' : undefined}
            onClick={() => setAt({ page: p.id })}
          >
            {p.title}
          </button>
        ))}
      </nav>
      {shown.Settings && <shown.Settings view={view} />}
      <div className="report">
        <Going.Provider value={going}>
          <shown.Page view={seen} />
        </Going.Provider>
      </div>
      <Paper title={`${view.name} - ${shown.title}`} wide={!shown.upright}>
        <Letterhead name={view.name} details={[longDate(date), place, question_set, asOf(day)]}>
          {only ? `${shown.title}, ${only}` : shown.title}
        </Letterhead>
        <div className="report">
          <shown.Page view={seen} />
        </div>
      </Paper>
      {places && <Places view={view} onClose={() => setPlaces(false)} />}
      {!AWAY && saving && <Export view={view} first={chosen} onClose={() => setSaving(false)} />}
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

function Export({
  view: all,
  first,
  onClose,
}: {
  view: ReportView;
  /** What the screen is showing, which is most likely what they want. */
  first: string | null;
  onClose: () => void;
}) {
  const { run } = useGo();
  const [part, setPart] = useState(first);
  const view = within(all, part);
  const whole = all.name.replace(/[/\\:*?"<>|]/g, ' ').trim();
  const name = (part ? `${all.name} ${part}` : all.name).replace(/[/\\:*?"<>|]/g, ' ').trim();
  const kinds: { title: string; about: string; whole?: boolean; make: () => Promise<void> }[] = [
    {
      title: 'Web pages',
      about: 'Every report as a linked page, in one zip. Post them on a website, or open them in a browser.',
      make: async () =>
        download(`${name} reports.zip`, (await webPages(view, part)) as BlobPart, 'application/zip'),
    },
    {
      title: 'SQBS file',
      about: 'For NAQT, the Quizbowl Resource Center, and programs that read SQBS.',
      make: async () => download(`${name}.sqbs`, await sqbs(view), 'text/plain'),
    },
    {
      title: 'QBJ file',
      whole: true,
      about: 'The open quiz bowl format. It has the most detail, including every buzz the rooms recorded.',
      make: async () => download(`${whole}.qbj`, JSON.stringify(await hub.file('qbj')), 'application/json'),
    },
    {
      title: 'YellowFruit file',
      whole: true,
      about:
        'To carry on in YellowFruit. It holds finished games only, because YellowFruit keeps no schedule.',
      make: async () => download(`${whole}.yft`, JSON.stringify(await hub.file('yft')), 'application/json'),
    },
  ];
  return (
    <Sheet title="Export" onClose={onClose}>
      {all.sections.length > 1 && (
        <label className="setting export-scope">
          <span>Games</span>
          <select className="input" value={part ?? ''} onChange={(e) => setPart(e.target.value || null)}>
            <option value="">All games</option>
            {all.sections.map((s) => (
              <option key={s.name} value={s.name}>
                {s.name} only
              </option>
            ))}
          </select>
        </label>
      )}
      <ul className="exports">
        {kinds.map((k) => (
          <li key={k.title}>
            <div>
              <h3>{k.title}</h3>
              <p>
                {k.about}
                {part && k.whole && ' Always has every game.'}
              </p>
            </div>
            <Button onPress={() => void run(k.make)}>Save</Button>
          </li>
        ))}
      </ul>
      {!view.finished && (
        <p className="muted">Some games are not finished, so these files will not have them.</p>
      )}
    </Sheet>
  );
}
