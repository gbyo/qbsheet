import type { ReactNode } from 'react';
import type { RunView } from '@qbsheet/hub-types';
import { Button } from '@qbsheet/ui';
import { useGo } from '../Answers';
import { hub } from '../hub';
import { Icon } from '../ui/Icon';

/** Every question waiting for a person, with its answers. When this is not on screen, nothing is wrong. */
export function NeedsYou({ view }: { view: RunView }) {
  const { go, run } = useGo();
  const asks = view.round?.games.filter((g) => g.ask) ?? [];
  if (asks.length + view.elsewhere.length + view.joining.length + view.notices.length === 0) return null;
  return (
    <section className="needs" aria-labelledby="needs-title">
      <h2 id="needs-title">
        <Icon name="alert" /> Needs your attention
      </h2>
      <ul>
        {asks.map(
          ({ ask, ...g }) =>
            ask && (
              <Item key={g.id} where={g.room_name} text={ask.question}>
                <Button
                  onPress={() => void go({ do: 'settle-held', game: g.id, accept: true, points: ask.points })}
                >
                  {ask.accept}
                </Button>
                <Button
                  onPress={() =>
                    void go({ do: 'settle-held', game: g.id, accept: false, points: ask.points })
                  }
                >
                  {ask.keep}
                </Button>
              </Item>
            ),
        )}
        {view.joining.map((j) => (
          <Item
            key={j.device}
            where={j.room_name}
            text={`Another device, ${j.name}, is asking to keep score in this room.`}
          >
            <Button onPress={() => void run(() => hub.device(j.device, true))}>Allow</Button>
            <Button onPress={() => void run(() => hub.device(j.device, false))}>Don’t allow</Button>
          </Item>
        ))}
        {view.elsewhere.map((e, i) => (
          <Item key={i} where={`Round ${e.round}`} text={e.text} />
        ))}
        {view.notices.map((n) => (
          <Item key={n} where="Note" text={n} />
        ))}
      </ul>
    </section>
  );
}

function Item({ where, text, children }: { where: string; text: string; children?: ReactNode }) {
  return (
    <li>
      <strong>{where}</strong>
      <p>{text}</p>
      <div className="actions">{children}</div>
    </li>
  );
}
