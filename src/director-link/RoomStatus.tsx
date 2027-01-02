/** The connection: a quiet corner of the header, or a box when someone has to do something about it. */
import type { LinkStatus } from '@qbsheet/link-client';
import HelpTooltip from '../app/HelpTooltip';
import useNoScanReason from '../app/useNoScanReason';
import ControlIcon, { type ControlIconName } from '../scorer/ControlIcon';
import MailboxWarning from './MailboxWarning';
import type { Room } from './useRoomLink';

interface Said {
  text: string;
  icon?: ControlIconName;
  /** A second line, in the header only. */
  more?: string;
  /** Someone has to do something. */
  ask?: boolean;
  action?: 'scan' | 'reload' | 'here';
}

/** Before the first answer there is nothing to score, so "keep scoring" would be wrong. */
const JOINED: Record<LinkStatus, Said> = {
  none: { text: 'Opening your room…' },
  connecting: { text: 'Connecting…', icon: 'wifi' },
  connected: { text: 'Connected', icon: 'wifi' },
  waiting: {
    text: 'Another device already scores this room. Ask the director to let this one in.',
    ask: true,
  },
  offline: { text: 'Not connected', icon: 'wifi-off', more: 'You can keep scoring' },
  link: { text: 'Opened from a link', icon: 'link' },
  refused: { text: 'This device can no longer use this room. Scan your room’s code again.', action: 'scan' },
  version: {
    text: 'This page is out of date. Reload it to connect. If that does not help, tell the director. You can keep scoring.',
    action: 'reload',
  },
  'director-old': {
    text: 'The director’s computer has an older version of QBSheet, so this device cannot connect. Tell the director. You can keep scoring.',
    ask: true,
  },
  elsewhere: { text: 'This room is open in another tab.', action: 'here' },
};
const JOINING: Partial<Record<LinkStatus, Said>> = {
  offline: {
    text: 'This device cannot reach the director’s computer. Check that it is on the tournament’s Wi-Fi or has internet.',
    action: 'scan',
  },
  version: {
    text: 'This page is out of date. Reload it to connect. If that does not help, tell the director.',
    action: 'reload',
  },
  'director-old': {
    text: 'The director’s computer has an older version of QBSheet, so this device cannot connect. Tell the director.',
    ask: true,
  },
};

/** On the staff page, where nobody is scoring. */
const STAFF: Partial<Record<LinkStatus, Said>> = {
  waiting: { text: 'The director has to let this device in.', ask: true },
  offline: { text: 'Not connected', icon: 'wifi-off', more: 'You can keep going. It is sent later' },
  refused: { text: 'This device is signed out. Scan the staff code again.', action: 'scan' },
  version: {
    text: 'This page and the director’s computer have different versions of QBSheet. Reload the page. If that does not help, tell the director.',
    action: 'reload',
  },
  elsewhere: { text: 'This page is open in another tab.', action: 'here' },
};

export default function RoomStatus(props: { room: Room; onScan: () => void; onTypeCode: () => void }) {
  const { room, onScan, onTypeCode } = props;
  const noScanReason = useNoScanReason();
  const { state, link, failed } = room;
  let said =
    (state.staffed && state.staff && STAFF[state.status]) ||
    (state.staffed && state.status === 'waiting' && STAFF.waiting) ||
    (!state.room && JOINING[state.status]) ||
    JOINED[state.status];
  if (failed) said = { text: 'Your room did not open. Reload the page to try again.', action: 'reload' };
  else if (link && state.status === 'none') {
    said = { text: 'This device is not in a room. Scan the code for your room.', action: 'scan' };
  }
  // Until Director answers, only say that it is being sent. The connection may just have dropped.
  else if (state.status === 'connected' && state.unsent > 0) {
    said = { text: 'Sending scores…', icon: 'upload' };
  } else if (state.status === 'connected' && state.acts > 0) {
    said = { text: 'Sending…', icon: 'upload' };
  }
  // An old link looks like a new one, so say which this is.
  const version =
    state.version === null || state.status === 'connected' ? null : `Link version ${state.version}`;
  const more = [version, said.more].filter(Boolean).join('. ');
  const tone = failed ? 'refused' : state.status;
  const quiet = !said.ask && !said.action;

  return (
    <>
      <div className={`director-room-status ${tone}${quiet ? ' is-quiet' : ''}`}>
        <ControlIcon name={said.icon ?? (quiet || said.ask ? 'clock' : 'issue')} />
        <p role="status">
          {noScanReason ? said.text.replace(/\bScan (the|your)\b/, 'Enter $1') : said.text}
          {quiet && more && <small>{more}</small>}
        </p>
        {said.action === 'scan' &&
          (noScanReason ? (
            <>
              <HelpTooltip label="Why can’t I scan a QR code?" glyph="i">
                {noScanReason}
              </HelpTooltip>
              <button type="button" className="shell-button" onClick={onTypeCode}>
                <ControlIcon name="keyboard" />
                Enter code
              </button>
            </>
          ) : (
            <button type="button" className="shell-button" onClick={onScan}>
              <ControlIcon name="qr" />
              Scan code
            </button>
          ))}
        {said.action === 'reload' && (
          <button type="button" className="shell-button" onClick={() => window.location.reload()}>
            <ControlIcon name="reload" />
            Reload
          </button>
        )}
        {said.action === 'here' && (
          <button type="button" className="shell-button" onClick={() => link?.takeOver()}>
            Use this tab
          </button>
        )}
      </div>
      {!failed && state.status === 'offline' && <MailboxWarning />}
      {!state.durable && (
        <p className="room-problem director-room-unsaved" role="alert">
          This browser is not saving anything. Keep this tab open until the director has your results.
        </p>
      )}
    </>
  );
}
