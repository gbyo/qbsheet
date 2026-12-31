import { Fragment, useCallback, useEffect, useState } from 'react';
import type { Home as HomeView, UndoView } from '@qbsheet/hub-types';
import { ConfirmDialog } from '@qbsheet/ui';
import { useChime } from '@qbsheet/ui/chime';
import { useGo } from './Answers';
import { AWAY, Off } from './away';
import { Home } from './home/Home';
import { Host } from './Host';
import { Importing } from './import/Import';
import { hub, useBehind, useView } from './hub';
import { Run } from './run/Run';
import { Setup, type SetupProps } from './setup/Setup';
import { Stats } from './reports/Stats';
import { leave } from './transport';
import { Icon } from './ui/Icon';
import { timeOf } from './ui/words';

type Place = 'setup' | 'run' | 'stats';
const PLACES: [Place, string][] = [
  ['setup', 'Setup'],
  ['run', 'Run'],
  ['stats', 'Stats'],
];
/** Files are only dropped and pasted on the laptop. */
const Around = AWAY ? Fragment : Importing;

export function App() {
  const [home, setHome] = useState<HomeView | null>(null);
  const refresh = useCallback(() => void hub.home().then(setHome, () => {}), []);
  useEffect(() => {
    refresh();
    // The hub may still be starting.
    const timer = setInterval(() => !home && refresh(), 1000);
    return () => clearInterval(timer);
  }, [refresh, home]);
  if (!home) return null;
  return home.open ? <Tournament key={home.open} onLeave={refresh} /> : <Home home={home} onOpen={refresh} />;
}

/** The same tournament from a device somewhere else. */
export function Away() {
  const [leaving, setLeaving] = useState(false);
  return (
    <>
      <Tournament onLeave={() => setLeaving(true)} />
      <ConfirmDialog
        isOpen={leaving}
        title="Stop directing on this device?"
        confirmLabel="Stop directing"
        onConfirm={leave}
        onCancel={() => setLeaving(false)}
      >
        To direct here again, you need a new code from the laptop.
      </ConfirmDialog>
    </>
  );
}

const whose = ({ mine, by }: UndoView) => (mine ? 'your' : by === null ? 'the laptop’s' : `${by}’s`);

function undoWords(undo: UndoView) {
  const what = `${undo.label[0].toLowerCase()}${undo.label.slice(1)}`;
  return undo.mine ? `Undo: ${what}` : `Undo ${whose(undo)} change: ${what}`;
}

function Tournament({ onLeave }: { onLeave: () => void }) {
  const { run } = useGo();
  const day = useView('run');
  const [chosen, setChosen] = useState<Place | null>(null);
  const [at, setAt] = useState<SetupProps['at']>(null);
  const setPlace = useCallback((next: Place, where: SetupProps['at'] = null) => {
    setAt(where);
    setChosen(next);
  }, []);
  const started = day.view?.day.some((d) => d.kind === 'round' && d.state !== 'next' && d.state !== 'later');
  const place = chosen ?? (started ? 'run' : 'setup');
  const needs = day.view
    ? day.view.joining.length +
      day.view.calls.length +
      day.view.packets.length +
      day.view.strays.length +
      day.view.notices.length +
      day.view.day.reduce((n, d) => n + (d.kind === 'round' ? d.needs_you : 0), 0)
    : 0;

  const { undo } = day;
  const behind = useBehind();
  const stale = day.stale || behind;
  const off = AWAY && stale;
  /** On a phone, which is in a pocket. The laptop is somewhere people can be playing. */
  const [sound, setSound] = useState(AWAY);
  useChime(day.view?.calls.map((c) => `${c.room} ${c.at}`) ?? null, sound);
  /** Somebody else's change, which is asked about first. A phone has no room to say what it is, so it always asks. */
  const [undoing, setUndoing] = useState<UndoView | null>(null);
  const takeBack = useCallback(
    (change: UndoView) => (change.mine && !AWAY ? void run(() => hub.undo(change.seq)) : setUndoing(change)),
    [run],
  );
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement;
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return;
      const at = Number(e.key) - 1;
      if (PLACES[at]) {
        e.preventDefault();
        setPlace(PLACES[at][0]);
      } else if (e.key === 'z' && !typing && undo && !off) {
        e.preventDefault();
        takeBack(undo);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [takeBack, undo, off, setPlace]);

  // If it crashed and could not be opened again, this goes back to the list of tournaments.
  const lost = !AWAY && day.stale;
  useEffect(() => {
    if (!lost) return;
    const timer = setInterval(onLeave, 2000);
    return () => clearInterval(timer);
  }, [lost, onLeave]);

  if (!day.view) return AWAY ? <p className="stale">Getting the tournament…</p> : null;
  return (
    <Around>
      <div className="app">
        <header className="bar">
          <button
            type="button"
            className="bar-home"
            onClick={() => (AWAY ? onLeave() : void run(hub.close).then(onLeave))}
          >
            <Icon name="back" />
            <span>{AWAY ? 'Leave' : 'Tournaments'}</span>
          </button>
          <strong className="bar-name">{day.view.name}</strong>
          <nav aria-label="Tournament">
            {PLACES.map(([id, label]) => (
              <button
                key={id}
                type="button"
                aria-current={place === id ? 'page' : undefined}
                onClick={() => setPlace(id)}
              >
                {label}
                {id === 'run' && needs > 0 && (
                  <span className="needs-count" aria-label={`${needs} need you`}>
                    {needs}
                  </span>
                )}
              </button>
            ))}
          </nav>
          {AWAY && (
            <button
              type="button"
              className="bar-sound"
              aria-label="Sound when a room calls"
              aria-pressed={sound}
              onClick={() => setSound(!sound)}
            >
              <Icon name={sound ? 'bell' : 'bell-off'} />
            </button>
          )}
          <button
            type="button"
            className="bar-undo"
            title={undo?.label}
            aria-label={undo ? undoWords(undo) : 'Undo'}
            disabled={!undo || off}
            onClick={() => undo && takeBack(undo)}
          >
            <Icon name="undo" />
            <span>{undo ? undoWords(undo) : 'Undo'}</span>
          </button>
        </header>
        <ConfirmDialog
          isOpen={undoing !== null}
          title={`Undo ${undoing ? whose(undoing) : 'this'} change?`}
          confirmLabel="Undo it"
          onConfirm={() => {
            if (undoing) void run(() => hub.undo(undoing.seq));
            setUndoing(null);
          }}
          onCancel={() => setUndoing(null)}
        >
          {undoing?.label}
        </ConfirmDialog>
        {!AWAY && day.host && <Host host={day.host} />}
        {stale && (
          <p className="stale" role="alert">
            {off
              ? `Not connected to the laptop. This is from ${timeOf(day.at ?? 0)}. Trying again…`
              : 'Director stopped answering. Trying again…'}
          </p>
        )}
        <Off.Provider value={off}>
          <div className="place" inert={off}>
            {place === 'setup' && <Setup at={at} onRun={() => setPlace('run')} />}
            {place === 'run' && (
              <Run
                onSetup={() => setPlace('setup')}
                onRoom={(room) => setPlace('setup', { step: 'rooms', room })}
                onStandings={() => setPlace('stats')}
                onDesk={(step) => setPlace('setup', { step })}
              />
            )}
            {place === 'stats' && <Stats day={day.view} />}
          </div>
        </Off.Provider>
      </div>
    </Around>
  );
}
