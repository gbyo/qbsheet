import type { DayItem } from '@qbsheet/hub-types';
import { Icon } from '../ui/Icon';
import { LATE, type Expected } from './times';
import { clock } from '../ui/words';
import { useInSight } from '../ui/useInSight';

interface DayStripProps {
  day: DayItem[];
  shown: number | null;
  times: Map<number, Expected>;
  onShow: (round: number) => void;
}

/** The day from left to right. Each round is a button that shows it. */
export function DayStrip({ day, shown, times, onShow }: DayStripProps) {
  const strip = useInSight<HTMLOListElement>(shown);
  return (
    <ol className="day" ref={strip} aria-label="The day">
      {day.map((d) =>
        d.kind === 'break' ? (
          <li key={`b${d.after_round}`} className={d.done ? 'day-break done' : 'day-break'}>
            {d.name}
          </li>
        ) : (
          <li key={d.round}>
            <button
              type="button"
              className={`day-round ${d.state}`}
              aria-current={d.round === shown ? 'true' : undefined}
              aria-label={`Round ${d.round}, ${words(d, times)}`}
              onClick={() => onShow(d.round)}
            >
              Round {d.round}
              <small className={d.needs_you ? 'danger' : undefined}>
                {d.needs_you > 0 ? (
                  'Needs you'
                ) : d.state === 'done' ? (
                  <>
                    <Icon name="check" /> Done
                  </>
                ) : d.state === 'playing' ? (
                  `${d.finals} of ${d.games} done`
                ) : (
                  start(d, times)
                )}
              </small>
            </button>
          </li>
        ),
      )}
    </ol>
  );
}

type Round = Extract<DayItem, { kind: 'round' }>;

/** When it starts, if that is planned. "About" means later than planned. */
function start(d: Round, times: Map<number, Expected>) {
  const time = times.get(d.round);
  if (!time) return d.state === 'next' ? 'Next' : 'Later';
  return time.late >= LATE ? `About ${clock(time.at)}` : clock(time.at);
}

function words(d: Round, times: Map<number, Expected>) {
  if (d.needs_you) return `${d.needs_you} need you`;
  if (d.state === 'done') return 'finished';
  if (d.state === 'playing') return `${d.finals} of ${d.games} finished`;
  const at = times.has(d.round) ? `, ${start(d, times)}` : '';
  return (d.state === 'next' ? 'next' : 'later') + at;
}
