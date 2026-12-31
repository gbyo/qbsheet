import type { BeforeRound, MissingKind } from '@qbsheet/hub-types';
import type { DeskPage } from '../desk/pages';
import { Icon, type IconName } from '../ui/Icon';
import { list } from '../ui/words';

const LINES: Record<MissingKind, { icon: IconName; words: string; page: DeskPage; go: string }> = {
  teams: { icon: 'arrive', words: 'Teams not here', page: 'check-in', go: 'Check in' },
  moderators: { icon: 'people', words: 'No moderator', page: 'staff', go: 'Staff' },
  staff: { icon: 'people', words: 'Staff not here', page: 'staff', go: 'Staff' },
  clashes: { icon: 'people', words: 'Own school', page: 'staff', go: 'Staff' },
  buzzers: { icon: 'buzzer', words: 'No buzzers', page: 'equipment', go: 'Equipment' },
};

/** The first few, and how many more. Every one is on the page the link opens. */
const some = (who: string[]) => list(who.length > 5 ? [...who.slice(0, 4), `${who.length - 4} more`] : who);

/** What a round still lacks, from the lists the director keeps. The round can start anyway. */
export function Before({ round, missing, onDesk }: BeforeRound & { onDesk?: (page: DeskPage) => void }) {
  return (
    <section className="before" aria-labelledby="before-title">
      <h2 id="before-title">Round {round} still needs</h2>
      <ul>
        {missing.map(({ what, who }) => {
          const { icon, words, page, go } = LINES[what];
          return (
            <li key={what}>
              <Icon name={icon} />
              <b>{words}</b>
              <span>{some(who)}</span>
              {onDesk && (
                <button type="button" className="link" onClick={() => onDesk(page)}>
                  {go}
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
