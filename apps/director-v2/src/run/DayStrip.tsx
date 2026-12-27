import type { DayItem } from '@qbsheet/hub-types';
import { Icon } from '../ui/Icon';
import { useInSight } from '../ui/useInSight';

interface DayStripProps {
  day: DayItem[];
  shown: number | null;
  onShow: (round: number) => void;
}

/** The day from left to right. Each round is a button that shows it. */
export function DayStrip({ day, shown, onShow }: DayStripProps) {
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
              aria-label={`Round ${d.round}, ${words(d)}`}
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
                ) : d.state === 'next' ? (
                  'Next'
                ) : (
                  'Later'
                )}
              </small>
            </button>
          </li>
        ),
      )}
    </ol>
  );
}

function words(d: Extract<DayItem, { kind: 'round' }>) {
  if (d.needs_you) return `${d.needs_you} need you`;
  if (d.state === 'done') return 'finished';
  if (d.state === 'playing') return `${d.finals} of ${d.games} finished`;
  return d.state === 'next' ? 'next' : 'later';
}
