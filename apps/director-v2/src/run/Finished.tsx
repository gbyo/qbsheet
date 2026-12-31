import { Button } from '@qbsheet/ui';
import type { LiveView } from '@qbsheet/hub-types';
import { useGo } from '../Answers';
import { AWAY } from '../away';
import { hub } from '../hub';

/** What to do once every game is in: look over the standings, and say on QBSheet Live that they are final. */
export function Finished({ live, onStandings }: { live?: LiveView; onStandings: () => void }) {
  const { run } = useGo();
  // A phone leaves Live to the laptop, which refuses it.
  const onLive = !AWAY && !!live && live.status !== 'off';
  const done = onLive && live.over;
  const finalize = (on: boolean) => void run(() => hub.liveShows({ set: 'over', on }));
  return (
    <section className="finished" aria-labelledby="finished-title">
      <div>
        <h2 id="finished-title">{done ? 'Results are final' : 'All games are finished'}</h2>
        {onLive && (
          <p>
            {done ? (
              <>
                QBSheet Live shows the final results.{' '}
                <button type="button" className="link" onClick={() => finalize(false)}>
                  Undo
                </button>
              </>
            ) : (
              'Check the standings, then publish them as final on QBSheet Live.'
            )}
          </p>
        )}
      </div>
      <div className="finished-actions">
        {onLive && !done && (
          <Button variant="primary" onPress={() => finalize(true)}>
            Finalize results
          </Button>
        )}
        <Button variant={onLive && !done ? 'secondary' : 'primary'} onPress={onStandings}>
          See final standings
        </Button>
      </div>
    </section>
  );
}
