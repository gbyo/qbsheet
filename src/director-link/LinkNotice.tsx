/** What to say when a room link did not simply open. */
import type { LinkState } from '@qbsheet/link-client';
import NativeDialog from '../app/NativeDialog';
import ControlIcon from '../scorer/ControlIcon';
import type { LinkNews } from './useRoomLink';

export default function LinkNotice(props: {
  news: LinkNews;
  state: LinkState;
  onSettle: (move: boolean) => Promise<void>;
}) {
  const { news, state, onSettle } = props;
  if (news.kind === 'another-room') {
    const [here, there] = [state.room?.room ?? 'another room', news.copy.room.room];
    return (
      <NativeDialog
        title={`Change to ${there}?`}
        onClose={() => void onSettle(false)}
        className="room-dialog"
      >
        <p>
          This device is in {here}. The link you opened is for {there}. Games you scored in {here} stay on
          this device.
        </p>
        <div className="room-buttons">
          <button
            type="button"
            className="shell-button room-button"
            data-dialog-autofocus
            onClick={() => void onSettle(false)}
          >
            <ControlIcon name="undo" />
            Stay in {here}
          </button>
          <button type="button" className="shell-button room-button" onClick={() => void onSettle(true)}>
            <ControlIcon name="swap" />
            Change to {there}
          </button>
        </div>
      </NativeDialog>
    );
  }
  return (
    <p className="room-notice" role="status">
      {WORDS[news.kind](news.kind === 'older' ? news.copy.version : 0, state.version)}
    </p>
  );
}

const WORDS = {
  damaged: () =>
    'Part of that room link is missing. Copy the whole link, or ask the director to send it again.',
  newer: () => 'That room link needs a newer version of QBSheet. Reload this page, then open the link again.',
  older: (link: number, here: number | null) =>
    here === null
      ? 'That room link is older than the games already on this device, so nothing changed.'
      : `That link is version ${link}. This device already has version ${here}, so nothing changed.`,
};
