import { useState, type ReactNode } from 'react';
import type { Ask, Joining, RoomCall, RunView } from '@qbsheet/hub-types';
import { Button } from '@qbsheet/ui';
import { useGo } from '../Answers';
import { hub } from '../hub';
import { Icon } from '../ui/Icon';
import { useNow } from '../ui/useNow';
import { ago } from '../ui/words';

/** Every question waiting for a person, with its answers. When this is not on screen, nothing is wrong. */
export function NeedsYou({ view, onPacket }: { view: RunView; onPacket?: (game: number) => void }) {
  const { go } = useGo();
  const choices = (ask: Ask) =>
    ask.choices.map((c) => (
      <Button key={c.label} onPress={() => void go(c.command)}>
        {c.label}
      </Button>
    ));
  const asks = view.round?.games.filter((g) => g.ask) ?? [];
  if (
    asks.length +
      view.calls.length +
      view.packets.length +
      view.elsewhere.length +
      view.joining.length +
      view.strays.length +
      view.notices.length ===
    0
  )
    return null;
  return (
    <section className="needs" aria-labelledby="needs-title">
      <h2 id="needs-title">
        <Icon name="alert" /> Needs your attention
      </h2>
      <ul>
        {view.calls.map((c) => (
          <Call key={`${c.room} ${c.at}`} {...c} onPacket={onPacket} />
        ))}
        {view.packets.map((p) => (
          <Item
            key={`packet${p.game}`}
            where={`Round ${p.round}, ${p.room_name}`}
            text={p.ask.question}
            details={p.ask.details}
          >
            {choices(p.ask)}
            {onPacket && <Button onPress={() => onPacket(p.game)}>Another packet</Button>}
          </Item>
        ))}
        {asks.map(
          (g) =>
            g.ask && (
              <Item key={g.id} where={g.room_name} text={g.ask.question} details={g.ask.details}>
                {choices(g.ask)}
              </Item>
            ),
        )}
        {view.strays.map((s, i) => (
          <Item key={`stray${i}`} where="Extra score" text={s.question} details={s.details}>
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

/** A room asked for the director. It stays until the director says it is dealt with, or the room does. */
function Call({
  room,
  room_name,
  reason,
  packet,
  at,
  coming,
  who,
  phone,
  send,
  onPacket,
}: RoomCall & { onPacket?: (game: number) => void }) {
  const { go, run } = useGo();
  const now = useNow();
  const [sent, setSent] = useState(false);
  return (
    <Item
      where={room_name}
      text={
        <>
          {reason}
          {phone.map((p) => (
            <span key={p} className="phone">
              <Icon name="phone" /> {p}
            </span>
          ))}
          <small>
            {coming ? (who ? `${who} is on the way. ` : 'They know you are coming. ') : ''}Asked{' '}
            {ago(at, now)} ago
          </small>
        </>
      }
    >
      {packet !== null && onPacket && <Button onPress={() => onPacket(packet)}>Change the packet</Button>}
      {!sent &&
        send.map((c) => (
          <Button
            key={c.label}
            onPress={() =>
              void go(c.command).then((ok) => {
                if (!ok) return;
                setSent(true);
                void run(() => hub.answerCall(room, true));
              })
            }
          >
            {c.label}
          </Button>
        ))}
      {!coming && <Button onPress={() => void run(() => hub.answerCall(room, true))}>On my way</Button>}
      <Button onPress={() => void run(() => hub.answerCall(room, false))}>Done</Button>
    </Item>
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

function Asking({ device, name, room_name, who, known, number }: Joining) {
  const { run } = useGo();
  const asker = who ? `${who}, on ${name},` : name;
  const listed = who && (known === null ? 'Not on your staff list.' : `On your staff list as ${known}.`);
  const wants = !room_name
    ? `${asker} is asking to join as staff.`
    : number
      ? `${asker} typed this room’s code.`
      : `${who ? asker : `Another device, ${name},`} is asking to keep score in this room.`;
  const text = (
    <>
      {wants} {listed}
      {number && (
        <>
          {' '}
          Allow it only if its screen shows <b className="join-number">{number}</b>
        </>
      )}
    </>
  );
  return (
    <Item where={room_name || 'Staff'} text={text}>
      <Button onPress={() => void run(() => hub.device(device, true))}>Allow</Button>
      <Button onPress={() => void run(() => hub.device(device, false))}>Don’t allow</Button>
    </Item>
  );
}

function Item(props: { where: string; text: ReactNode; details?: string[]; children?: ReactNode }) {
  const { where, text, details = [], children } = props;
  return (
    <li>
      <strong>{where}</strong>
      <p>
        {text}
        {details.map((d, i) => (
          <small key={i}>{d}</small>
        ))}
      </p>
      <div className="actions">{children}</div>
    </li>
  );
}
