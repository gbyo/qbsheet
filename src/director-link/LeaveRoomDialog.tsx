/** Leaving is always possible. When something would be left behind, this says what first. */
import NativeDialog from '../app/NativeDialog';
import ControlIcon from '../scorer/ControlIcon';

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
    <NativeDialog title={`Leave ${roomName ?? 'this room'}?`} onClose={onClose} className="room-dialog">
      {unsent && (
        <p className="room-problem">
          The director does not have everything scored here yet. If you leave now, it will not be sent. Wait
          until this page says Connected, or send each game as a file first.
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
      <p>This device will stop getting this room’s games. To come back, scan the room’s code again.</p>
      <div className="room-buttons">
        <button type="button" className="shell-button room-button" data-dialog-autofocus onClick={onClose}>
          <ControlIcon name="undo" />
          Stay in this room
        </button>
        <button type="button" className="shell-button room-button" onClick={onScan}>
          <ControlIcon name="qr" />
          Scan another room’s code
        </button>
        <button type="button" className="shell-button room-button is-destructive" onClick={onLeave}>
          <ControlIcon name="leave" />
          {unsent ? 'Leave without sending' : 'Leave'}
        </button>
      </div>
    </NativeDialog>
  );
}
