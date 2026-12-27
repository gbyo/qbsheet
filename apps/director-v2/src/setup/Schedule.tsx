import { Fragment } from 'react';
import type { SetupView } from '@qbsheet/hub-types';
import { Button } from '@qbsheet/ui';
import { useGo } from '../Answers';
import { Icon } from '../ui/Icon';
import { PageHead } from '../ui/PageHead';
import { count } from '../ui/words';
import { SchedulePaper } from '../print/SchedulePaper';
import { About, Packets } from './Packets';

export function Schedule({ view, onNext }: { view: SetupView; onNext: () => void }) {
  const { go } = useGo();
  const used = view.rooms.filter((r) => view.schedule.some((s) => s.games.some((g) => g.room === r.id)));
  const byes = view.schedule.some((s) => s.byes.length > 0);
  const lunch = view.schedule.find((s) => s.then)?.round ?? 0;
  const setLunch = async (after: number) => {
    if (lunch && !(await go({ do: 'set-break', after_round: lunch, name: null }))) return;
    if (after) await go({ do: 'set-break', after_round: after, name: 'Lunch' });
  };
  return (
    <>
      <SchedulePaper view={view} />
      <PageHead
        title="Schedule"
        aside={`${count(view.schedule.length, 'round')} in ${count(used.length, 'room')}`}
        actions={
          <>
            <Button onPress={() => window.print()}>
              <Icon name="print" /> Print
            </Button>
            {!view.locked && (
              <Button variant="primary" onPress={onNext}>
                Next: Rooms
              </Button>
            )}
          </>
        }
      >
        {view.schedule.some((s) => s.stage !== view.schedule[0].stage)
          ? 'Made from your format. The later rounds fill in as results arrive.'
          : 'Made from your format. If the teams or the format change, it is made again.'}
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
                {s.stage !== view.schedule[i - 1]?.stage &&
                  view.schedule.some((x) => x.stage !== s.stage) && (
                    <tr className="stage-row">
                      <th colSpan={used.length + 1 + Number(byes)} scope="rowgroup">
                        {s.stage}
                      </th>
                    </tr>
                  )}
                <tr>
                  <th scope="row">
                    {s.round}
                    {s.packet && <small>{s.packet}</small>}
                  </th>
                  {used.map((r) => {
                    const g = s.games.find((x) => x.room === r.id);
                    return (
                      <td key={r.id} data-room={r.name}>
                        {g?.names.map((n, k) => (
                          <span key={k}>{n}</span>
                        ))}
                      </td>
                    );
                  })}
                  {byes && (
                    <td className="muted" data-room="Bye">
                      {s.byes.map((b) => (
                        <span key={b}>{b}</span>
                      ))}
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
    </>
  );
}
