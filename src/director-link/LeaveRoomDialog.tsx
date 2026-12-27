/** Leaving is always possible. When something would be left behind, this says what first. */
import NativeDialog from '../app/NativeDialog';

export default function LeaveRoomDialog(props: {
  roomName: string | undefined;
  /** Director has not confirmed everything scored here. */
  unsent: boolean;
  unfinished: number;
  onScan: () => void;
  onLeave: () => void;
  onClose: () => void;
}) {
  const { roomName, unsent, unfinished, onScan, onLeave, onClose } = props;
  return (
    <NativeDialog title={`Leave ${roomName ?? 'this room'}?`} onClose={onClose}>
      {unsent && (
        <p className="shell-warning">
          Director does not have everything scored here yet. If you leave now, it will not be sent. Wait until
          Director is in reach, or save a copy of each game and give it to the director.
        </p>
      )}
      {unfinished > 0 && (
        <p>
          {unfinished === 1
            ? 'One game here is not finished. It stays'
            : `${unfinished} games here are not finished. They stay`}{' '}
          on this device, on the home page.
        </p>
      )}
      <p>
        This device will stop getting games for this room. To come back, scan the room’s code. Moving to
        another room? Just scan that room’s code.
      </p>
      <div className="shell-actions">
        <button type="button" className="shell-button" data-dialog-autofocus onClick={onClose}>
          Stay
        </button>
        <button type="button" className="shell-button" onClick={onScan}>
          Scan another room
        </button>
        <button type="button" className="shell-button is-destructive" onClick={onLeave}>
          {unsent ? 'Leave without sending' : 'Leave'}
        </button>
      </div>
    </NativeDialog>
  );
}
