import type { ReactNode } from 'react';
import type { Ask, Joining, RunView } from '@qbsheet/hub-types';
import { Button } from '@qbsheet/ui';
import { useGo } from '../Answers';
import { hub } from '../hub';
import { Icon } from '../ui/Icon';

/** Every question waiting for a person, with its answers. When this is not on screen, nothing is wrong. */
export function NeedsYou({ view }: { view: RunView }) {
  const { go } = useGo();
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
          <Asking key={j.device} {...j} />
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

/** The devices waiting to be let in, on a screen that is about something else. */
export function NeedLettingIn({ joining }: { joining: Joining[] }) {
  if (!joining.length) return null;
  return (
    <section className="needs" aria-labelledby="joining-title">
      <h2 id="joining-title">
        <Icon name="alert" /> Asking to join
      </h2>
      <ul>
        {joining.map((j) => (
          <Asking key={j.device} {...j} />
        ))}
      </ul>
    </section>
  );
}

function Asking({ device, name, room_name, number }: Joining) {
  const { run } = useGo();
  const text = number ? (
    <>
      {name} typed this room’s code. Allow it only if its screen shows <b className="join-number">{number}</b>
    </>
  ) : (
    `Another device, ${name}, is asking to keep score in this room.`
  );
  return (
    <Item where={room_name} text={text}>
      <Button onPress={() => void run(() => hub.device(device, true))}>Allow</Button>
      <Button onPress={() => void run(() => hub.device(device, false))}>Don’t allow</Button>
    </Item>
  );
}

function Item({ where, text, children }: { where: string; text: ReactNode; children?: ReactNode }) {
  return (
    <li>
      <strong>{where}</strong>
      <p>{text}</p>
      <div className="actions">{children}</div>
    </li>
  );
}
