import type { OpenProtest } from '@qbsheet/hub-types';
import { Button } from '@qbsheet/ui';
import { useGo } from '../Answers';
import { Icon } from '../ui/Icon';

/** Games that count while a protest in them waits. Nothing has to be done about these before the end. */
export function Protests({
  protests,
  onChange,
}: {
  protests: OpenProtest[];
  onChange: (protest: OpenProtest) => void;
}) {
  const { go } = useGo();
  if (!protests.length) return null;
  return (
    <section className="before protests" aria-labelledby="protests-title">
      <h2 id="protests-title">Open protests</h2>
      <ul>
        {protests.map((p) => (
          <li key={p.game}>
            <Icon name="flag" />
            <b>{[`Round ${p.round}`, p.room_name].filter(Boolean).join(', ')}</b>
            <span>
              {p.score}
              {p.details.map((d, i) => (
                <small key={i}>{d}</small>
              ))}
            </span>
            <div className="actions">
              <Button onPress={() => void go({ do: 'settle-protest', game: p.game })}>Score stands</Button>
              <Button onPress={() => onChange(p)}>Change score</Button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
