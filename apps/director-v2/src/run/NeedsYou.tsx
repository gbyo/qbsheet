import type { ReactNode } from 'react';
import type { Ask, RunView } from '@qbsheet/hub-types';
import { Button } from '@qbsheet/ui';
import { useGo } from '../Answers';
import { hub } from '../hub';
import { Icon } from '../ui/Icon';

/** Every question waiting for a person, with its answers. When this is not on screen, nothing is wrong. */
export function NeedsYou({ view }: { view: RunView }) {
  const { go, run } = useGo();
  const choices = (ask: Ask) =>
    ask.choices.map((c) => (
      <Button key={c.label} onPress={() => void go(c.command)}>
        {c.label}
      </Button>
    ));
  const asks = view.round?.games.filter((g) => g.ask) ?? [];
  if (
    asks.length + view.elsewhere.length + view.joining.length + view.strays.length + view.notices.length ===
    0
  )
    return null;
  return (
    <section className="needs" aria-labelledby="needs-title">
      <h2 id="needs-title">
        <Icon name="alert" /> Needs your attention
      </h2>
      <ul>
        {asks.map(
          (g) =>
            g.ask && (
              <Item key={g.id} where={g.room_name} text={g.ask.question}>
                {choices(g.ask)}
              </Item>
            ),
        )}
        {view.strays.map((s, i) => (
          <Item key={`stray${i}`} where="Extra score" text={s.question}>
            {choices(s)}
          </Item>
        ))}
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
