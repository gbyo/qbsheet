/** One line about the connection, and the button that helps when there is one. */
import type { LinkStatus } from '@qbsheet/link-client';
import type { Room } from './useRoomLink';

interface Said {
  text: string;
  action?: 'scan' | 'reload' | 'here';
}

/** Before the first answer there is nothing to score, so "keep scoring" would be wrong. */
const JOINED: Record<LinkStatus, Said> = {
  none: { text: 'Opening your room…' },
  connecting: { text: 'Connecting to Director…' },
  connected: { text: 'Connected to Director' },
  waiting: {
    text: 'Another device already scores this room. Ask the director to let this one in. This page changes by itself.',
  },
  offline: { text: 'Director is out of reach. Keep scoring. Everything is saved here and sent later.' },
  refused: { text: 'Director turned this device away. Scan the code for your room again.', action: 'scan' },
  version: {
    text: 'This page and Director are different versions. Reload the page. If that does not help, tell the director. You can keep scoring.',
    action: 'reload',
  },
  elsewhere: { text: 'This room is open in another tab.', action: 'here' },
};
const JOINING: Partial<Record<LinkStatus, Said>> = {
  offline: {
    text: 'This device cannot reach Director. Check that it is on the tournament’s Wi-Fi. It keeps trying by itself.',
    action: 'scan',
  },
  version: {
    text: 'This page and Director are different versions. Reload the page. If that does not help, tell the director.',
    action: 'reload',
  },
};

export default function RoomStatus(props: { room: Room; onScan: () => void }) {
  const { room, onScan } = props;
  const { state, link, failed } = room;
  let said = (!state.room && JOINING[state.status]) || JOINED[state.status];
  if (failed) said = { text: 'Your room did not open. Reload the page to try again.', action: 'reload' };
  else if (link && state.status === 'none') {
    said = { text: 'This device is not in a room. Scan the code for your room.', action: 'scan' };
  }
  // Until Director answers, only say that it is being sent. The connection may just have dropped.
  else if (state.status === 'connected' && state.unsent > 0) {
    said = { text: 'Sending what you scored to Director…' };
  }
  const tone = failed ? 'refused' : state.status;

  return (
    <>
      <div className={`director-room-status ${tone}`}>
        <p role="status">{said.text}</p>
        {said.action === 'scan' && (
          <button type="button" className="shell-button" onClick={onScan}>
            Scan code
          </button>
        )}
        {said.action === 'reload' && (
          <button type="button" className="shell-button" onClick={() => window.location.reload()}>
            Reload
          </button>
        )}
        {said.action === 'here' && (
          <button type="button" className="shell-button" onClick={() => link?.takeOver()}>
            Use this tab
          </button>
        )}
      </div>
      {!state.durable && (
        <p className="shell-warning" role="alert">
          This browser is not saving anything. Keep this tab open until Director has your results.
        </p>
      )}
    </>
  );
}
