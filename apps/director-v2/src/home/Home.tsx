import { useState, type FormEvent } from 'react';
import type { Home as HomeView } from '@qbsheet/hub-types';
import { Button } from '@qbsheet/ui';
import { useGo } from '../Answers';
import { hub } from '../hub';
import { areDivisions, teamsFrom } from '../setup/fields';
import { isOld, readAny } from '../setup/readOld';
import { Icon } from '../ui/Icon';
import { SaveLog } from '../ui/SaveLog';
import { useFocus } from '../ui/useFocus';

const day = new Intl.DateTimeFormat(undefined, { month: 'long', day: 'numeric', year: 'numeric' });

/** A copy of a tournament is opened as it is. Any other file starts a new one with everything it has. */
async function openFile(file: File) {
  const old = isOld(new Uint8Array(await file.slice(0, 2).arrayBuffer()));
  if (/\.qbst$/i.test(file.name) && !old) return hub.openCopy(file);
  const found = await readAny(file);
  await hub.create(found.name || file.name.replace(/\.[^.]*$/, ''));
  const { rules, details, day } = found;
  const teams = teamsFrom(found.teams, areDivisions(found.divisions));
  try {
    await hub.do({ do: 'import-teams', teams, rules, details, day, force: false });
  } catch (e) {
    await hub.close();
    throw e;
  }
}

export function Home({ home, onOpen }: { home: HomeView; onOpen: () => void }) {
  const { run } = useGo();
  const [name, setName] = useState('');
  const field = useFocus<HTMLInputElement>();
  const first = home.tournaments.length === 0;
  const create = (e: FormEvent) => {
    e.preventDefault();
    if (name.trim()) void run(() => hub.create(name.trim())).then((ok) => ok && onOpen());
  };
  return (
    <main className="home">
      <header>
        <p className="home-brand">QBSheet Director</p>
        <h1>{first ? 'Set up your first tournament' : 'Your tournaments'}</h1>
        {first && (
          <p>Director makes the schedule, collects the score from every room and keeps the standings.</p>
        )}
      </header>
      <form className="fields" onSubmit={create}>
        <label>
          {first ? 'Tournament name' : 'New tournament'}
          <span className="home-new">
            <input
              className="input"
              ref={field}
              placeholder="Greenwood Winter Classic"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <Button type="submit" variant="primary" isDisabled={!name.trim()}>
              Create
            </Button>
          </span>
        </label>
      </form>
      <p className="muted">
        <Icon name="open" />{' '}
        <label className="link">
          Open a file
          <input
            className="qbs-visually-hidden"
            type="file"
            accept=".qbst,.yft,.qbj,.sqbs,.json,.txt"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) void run(() => openFile(file)).then((ok) => ok && onOpen());
            }}
          />
        </label>{' '}
        from another computer, or from YellowFruit or another program
      </p>
      {!first && (
        <section>
          <h2>Open a tournament</h2>
          <ul className="home-list">
            {home.tournaments.map((t) => (
              <li key={t.name}>
                <button
                  type="button"
                  onClick={() => void run(() => hub.open(t.name)).then((ok) => ok && onOpen())}
                >
                  <span>{t.name}</span>
                  <small>Last changed {day.format(t.changed)}</small>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <p className="muted">
        <SaveLog />
      </p>
    </main>
  );
}
