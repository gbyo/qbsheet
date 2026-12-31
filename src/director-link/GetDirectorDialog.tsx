/** Asks the director to come to this room, and says whether they know. */
import { useEffect, useRef, useState } from 'react';
import type { RoomState } from '@qbsheet/hub-types';
import type { Call, LinkState } from '@qbsheet/link-client';
import NativeDialog from '../app/NativeDialog';
import ControlIcon, { type ControlIconName } from '../scorer/ControlIcon';
import type { IScorerAlert } from '../scorer/ConnectionStatus';

/** What else Director is told about a call. */
export type CallAbout = Pick<Call, 'packet' | 'ruling'>;

const REASONS: { words: string; icon: ControlIconName; packet?: boolean; ruling?: boolean }[] = [
  { words: 'Wrong packet, or a team has heard it', icon: 'file', packet: true },
  { words: 'A team is not here', icon: 'players' },
  { words: 'Protest or rules question', icon: 'flag', ruling: true },
  { words: 'Buzzers or device not working', icon: 'device' },
  { words: 'Something else', icon: 'message' },
];

/** Whether this room can call the director. A device that only has a room link cannot. */
export const canCall = (state: LinkState) => state.status !== 'link' && state.room?.calls === true;

/** What to say about a call, wherever it is shown. */
export function callWords(call: Call | null, room: RoomState | null, connected: boolean): string | null {
  if (!call) return null;
  if (room?.call?.at === call.at && room.call.coming)
    return `${room.call.who ?? 'The director'} is on the way.`;
  if (call.known) return 'The director knows you need help.';
  return connected
    ? 'Telling the director…'
    : 'Not connected, so the director does not know yet. Send someone to find them.';
}

export function callAlert(state: LinkState, onOpen: () => void): IScorerAlert | null {
  const title = callWords(state.call, state.room, state.status === 'connected');
  if (!title || !state.call) return null;
  return {
    id: 'director-call',
    tone: state.call.known || state.status === 'connected' ? 'info' : 'warning',
    title,
    body: state.call.reason,
    actions: [{ label: 'Change', onSelect: onOpen }],
  };
}

export default function GetDirectorDialog(props: {
  state: LinkState;
  onCall: (reason: string, about: CallAbout) => void;
  onCallOff: () => void;
  onClose: () => void;
}) {
  const { state, onCall, onCallOff, onClose } = props;
  const [chosen, setChosen] = useState<number | null>(null);
  const [details, setDetails] = useState('');
  const words = callWords(state.call, state.room, state.status === 'connected');
  const calling = state.call !== null && state.call !== undefined;
  const called = useRef(calling);
  // The director has been, so there is nothing left to ask.
  useEffect(() => {
    if (called.current && !calling) onClose();
    called.current = calling;
  }, [calling, onClose]);
  if (state.call && words) {
    return (
      <NativeDialog title="Get the director" onClose={onClose} className="room-dialog">
        <p role="status">
          <strong>{words}</strong>
        </p>
        <p>{state.call.reason}</p>
        <div className="room-buttons">
          <button type="button" className="shell-button room-button" data-dialog-autofocus onClick={onClose}>
            <ControlIcon name="check" />
            OK
          </button>
          <button
            type="button"
            className="shell-button room-button"
            onClick={() => {
              onCallOff();
              onClose();
            }}
          >
            <ControlIcon name="undo" />
            We do not need the director now
          </button>
        </div>
      </NativeDialog>
    );
  }
  return (
    <NativeDialog title="Get the director" onClose={onClose} className="room-dialog">
      <fieldset className="room-reasons">
        <legend>What is wrong?</legend>
        {REASONS.map(({ words: reason, icon }, i) => (
          <label key={reason} className="room-reason">
            <input type="radio" name="call-reason" checked={chosen === i} onChange={() => setChosen(i)} />
            <ControlIcon name={icon} />
            {reason}
          </label>
        ))}
      </fieldset>
      <label className="room-field">
        Details (optional)
        <input
          className="shell-input"
          maxLength={120}
          value={details}
          onChange={(e) => setDetails(e.target.value)}
        />
      </label>
      <div className="room-buttons">
        <button
          type="button"
          className="shell-button room-button is-primary"
          disabled={chosen === null}
          onClick={() => {
            if (chosen === null) return;
            const { words: reason, packet = false, ruling } = REASONS[chosen];
            const more = details.trim();
            onCall(more ? `${reason}: ${more}` : reason, { packet, ruling });
          }}
        >
          <ControlIcon name="message" />
          Get the director
        </button>
      </div>
    </NativeDialog>
  );
}
