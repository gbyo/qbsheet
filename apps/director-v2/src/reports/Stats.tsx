import { useEffect, useMemo, useState } from 'react';
import type { ReportView, RunView } from '@qbsheet/hub-types';
import { Button } from '@qbsheet/ui';
import { useGo } from '../Answers';
import { hub, useView } from '../hub';
import { Letterhead, Paper } from '../print/Paper';
import { Icon } from '../ui/Icon';
import { PageHead } from '../ui/PageHead';
import { Sheet } from '../ui/Sheet';
import { list, longDate } from '../ui/words';
import { download, sqbs, webPages } from './files';
import { PAGES } from './pages';
import { Places } from './Places';
import { Going, type PageId } from './parts';
import './report.css';

/** Every report, always up to date. Names lead from one to another. */
export function Stats({ day }: { day: RunView }) {
  const { view } = useView('reports');
  const [at, setAt] = useState<{ page: PageId; id?: string }>({ page: 'standings' });
  const [saving, setSaving] = useState(false);
  const [places, setPlaces] = useState(false);
  useEffect(() => {
    if (at.id) document.getElementById(at.id)?.scrollIntoView();
    else window.scrollTo(0, 0);
  }, [at]);
  const going = useMemo(() => (page: PageId, id: string) => () => setAt({ page, id }), []);
  if (!view) return null;
  const pages = PAGES.filter((p) => p.has(view));
  const shown = pages.find((p) => p.id === at.page) ?? pages[0];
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
            {day.finished && shown.id === 'standings' && (
              <Button onPress={() => setPlaces(true)}>
                <Icon name="edit" /> Change places
              </Button>
            )}
            <Button onPress={() => window.print()}>
              <Icon name="print" /> Print
            </Button>
            <Button onPress={() => setSaving(true)}>
              <Icon name="save" /> Export
            </Button>
          </>
        }
      >
        {asOf(day)}
      </PageHead>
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
      <div className="report">
        <Going.Provider value={going}>
          <shown.Page view={view} />
        </Going.Provider>
      </div>
      <Paper title={`${view.name} - ${shown.title}`} wide={!shown.upright}>
        <Letterhead name={view.name} details={[longDate(date), place, question_set, asOf(day)]}>
          {shown.title}
        </Letterhead>
        <div className="report">
          <shown.Page view={view} />
        </div>
      </Paper>
      {places && <Places view={view} onClose={() => setPlaces(false)} />}
      {saving && <Export view={view} onClose={() => setSaving(false)} />}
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

function Export({ view, onClose }: { view: ReportView; onClose: () => void }) {
  const { run } = useGo();
  const name = view.name.replace(/[/\\:*?"<>|]/g, ' ').trim();
  const kinds: { title: string; about: string; make: () => Promise<void> }[] = [
    {
      title: 'Web pages',
      about: 'Every report as a linked page, in one zip. Post them on a website, or open them in a browser.',
      make: async () =>
        download(`${name} reports.zip`, (await webPages(view)) as BlobPart, 'application/zip'),
    },
    {
      title: 'SQBS file',
      about: 'For NAQT, the Quizbowl Resource Center, and programs that read SQBS.',
      make: async () => download(`${name}.sqbs`, await sqbs(view), 'text/plain'),
    },
    {
      title: 'QBJ file',
      about: 'The open quiz bowl format. It has the most detail, including every buzz the rooms recorded.',
      make: async () => download(`${name}.qbj`, JSON.stringify(await hub.file('qbj')), 'application/json'),
    },
    {
      title: 'YellowFruit file',
      about:
        'To carry on in YellowFruit. It holds finished games only, because YellowFruit keeps no schedule.',
      make: async () => download(`${name}.yft`, JSON.stringify(await hub.file('yft')), 'application/json'),
    },
  ];
  return (
    <Sheet title="Export" onClose={onClose}>
      <ul className="exports">
        {kinds.map((k) => (
          <li key={k.title}>
            <div>
              <h3>{k.title}</h3>
              <p>{k.about}</p>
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
