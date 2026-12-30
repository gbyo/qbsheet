import { useState, type FormEvent } from 'react';
import type { Home as HomeView } from '@qbsheet/hub-types';
import { Button } from '@qbsheet/ui';
import { useGo } from '../Answers';
import { hub } from '../hub';
import { useFocus } from '../ui/useFocus';

const day = new Intl.DateTimeFormat(undefined, { month: 'long', day: 'numeric', year: 'numeric' });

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
        Moving from another computer?{' '}
        <label className="link">
          Open a saved copy
          <input
            className="qbs-visually-hidden"
            type="file"
            accept=".qbst"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) void run(() => hub.openCopy(file)).then((ok) => ok && onOpen());
            }}
          />
        </label>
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
    </main>
  );
}
