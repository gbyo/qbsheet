/** What the director has told this room and nobody here has read yet. */
import type { RoomMessage, RoomState } from '@qbsheet/hub-types';
import ControlIcon from '../scorer/ControlIcon';
import type { IScorerAlert } from '../scorer/ConnectionStatus';

export const unread = (room: RoomState | null): RoomMessage[] => room?.messages?.filter((m) => !m.seen) ?? [];

const from = ({ at }: RoomMessage) =>
  `From the director, ${new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;

/** The same during a game, where they share the strip with everything else worth knowing. */
export const messageAlerts = (room: RoomState | null, onRead: (at: number) => void): IScorerAlert[] =>
  unread(room).map((m) => ({
    id: `director-message-${m.at}`,
    // It may be about the next question, so it goes above news that can wait.
    tone: 'warning',
    title: from(m),
    body: m.text,
    mustAnswer: true,
    actions: [{ label: 'OK', onSelect: () => onRead(m.at) }],
  }));

export default function RoomMessages(props: { room: RoomState | null; onRead: (at: number) => void }) {
  return unread(props.room).map((m) => (
    <div key={m.at} className="room-card room-call room-message">
      <ControlIcon name="message" />
      <p role="alert">
        <strong>{m.text}</strong>
        {from(m)}
      </p>
      <button type="button" className="shell-button" onClick={() => props.onRead(m.at)}>
        OK
      </button>
    </div>
  ));
}
