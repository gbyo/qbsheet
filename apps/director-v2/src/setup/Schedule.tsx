import { Fragment, useState } from 'react';
import type { SetupView } from '@qbsheet/hub-types';
import { Button } from '@qbsheet/ui';
import { useGo } from '../Answers';
import { Icon } from '../ui/Icon';
import { Print } from '../ui/Print';
import { PageHead } from '../ui/PageHead';
import { clock, count } from '../ui/words';
import { SchedulePaper } from '../print/SchedulePaper';
import { AddGame, ChangeGame } from './ChangeGames';
import { About, Packets } from './Packets';
import { packetsOf, stageOf } from './rounds';
import { Times } from './Times';

export function Schedule({ view, onNext }: { view: SetupView; onNext: () => void }) {
  const { go } = useGo();
  const [open, setOpen] = useState<number | 'new' | null>(null);
  const used = view.rooms.filter((r) => view.schedule.some((s) => s.games.some((g) => g.room === r.id)));
  const byes = view.schedule.some((s) => s.byes.length > 0);
  const lunch = view.schedule.find((s) => s.then)?.round ?? 0;
  const length = view.schedule.find((s) => s.then)?.then_minutes || 45;
  const setLunch = async (after: number) => {
    if (lunch && !(await go({ do: 'set-break', after_round: lunch, name: null, minutes: 0 }))) return;
    if (after) await go({ do: 'set-break', after_round: after, name: 'Lunch', minutes: length });
  };
  return (
    <>
      <SchedulePaper view={view} />
      <PageHead
        title="Schedule"
        aside={`${count(view.schedule.length, 'round')} in ${count(used.length, 'room')}`}
        actions={
          <>
            <Button onPress={() => setOpen('new')}>
              <Icon name="add" /> Add a game
            </Button>
            <Print />
            {!view.locked && (
              <Button variant="primary" onPress={onNext}>
                Next: Rooms
              </Button>
            )}
          </>
        }
      >
        {view.schedule.some((s) => s.games.some((g) => !g.teams)) &&
          'The later rounds fill in as results arrive. '}
        Select a game to change its teams, round or room.
      </PageHead>
      <div className="settings">
        <label className="setting">
          <span>Lunch break</span>
          <select className="input" value={lunch} onChange={(e) => void setLunch(Number(e.target.value))}>
            <option value={0}>No break</option>
            {view.schedule.slice(0, -1).map((s) => (
              <option key={s.round} value={s.round}>
                After round {s.round}
              </option>
            ))}
          </select>
        </label>
        <Times view={view} />
        <Packets view={view} />
        <About view={view} />
      </div>
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- so the arrow keys can scroll it */}
      <div className="schedule-scroll" tabIndex={0} role="region" aria-label="Schedule">
        <table className={used.length > 8 ? 'schedule many' : 'schedule'}>
          <thead>
            <tr>
              <th scope="col">Round</th>
              {used.map((r) => (
                <th key={r.id} scope="col">
                  {r.name}
                </th>
              ))}
              {byes && <th scope="col">Bye</th>}
            </tr>
          </thead>
          <tbody>
            {view.schedule.map((s, i) => (
              <Fragment key={s.round}>
                {stageOf(s) !== (i ? stageOf(view.schedule[i - 1]) : undefined) &&
                  view.schedule.some((x) => stageOf(x) !== stageOf(s)) && (
                    <tr className="stage-row">
                      <th colSpan={used.length + 1 + Number(byes)} scope="rowgroup">
                        {stageOf(s)}
                      </th>
                    </tr>
                  )}
                <tr>
                  <th scope="row">
                    {s.round}
                    {s.planned !== null && <small>{clock(s.planned)}</small>}
                    {packetsOf(s).map((p) => (
                      <small key={p}>{p}</small>
                    ))}
                  </th>
                  {used.map((r) => {
                    const games = s.games.filter((x) => x.room === r.id);
                    return (
                      <td key={r.id} data-room={r.name}>
                        {games.map((g) => {
                          const inside = (
                            <>
                              {g.names.map((n, k) => (
                                <span key={k}>{n}</span>
                              ))}
                              {g.division && <small>{g.division.name}</small>}
                              {g.reading?.packet && <small>{g.reading.packet}</small>}
                              {g.tiebreaker && <small>Tiebreaker</small>}
                              {g.if_needed && <small>If needed</small>}
                            </>
                          );
                          return g.fixed ? (
                            <div key={g.id}>{inside}</div>
                          ) : (
                            <button key={g.id} type="button" onClick={() => setOpen(g.id)}>
                              {inside}
                            </button>
                          );
                        })}
                      </td>
                    );
                  })}
                  {byes && (
                    <td className="muted" data-room="Bye">
                      {s.parts.length
                        ? s.parts
                            .filter((p) => p.byes.length)
                            .map((p) => (
                              <div key={p.division.id}>
                                {p.byes.map((b) => (
                                  <span key={b}>{b}</span>
                                ))}
                                <small>{p.division.name}</small>
                              </div>
                            ))
                        : s.byes.map((b) => <span key={b}>{b}</span>)}
                    </td>
                  )}
                </tr>
                {s.then && (
                  <tr className="break-row">
                    <th colSpan={used.length + 1 + Number(byes)}>{s.then}</th>
                  </tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
      {open === 'new' ? (
        <AddGame onClose={() => setOpen(null)} />
      ) : (
        open !== null && <ChangeGame key={open} id={open} view={view} onClose={() => setOpen(null)} />
      )}
    </>
  );
}
