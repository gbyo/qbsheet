/** Reads a result from another room's screen and gives it to the director over this device's connection. */
import { useCallback, useRef, useState } from 'react';
import { CodeReader, isResultCode, type Handed, type RoomLink } from '@qbsheet/link-client';
import { resultDecodeEdge } from '@qbsheet/link-client/qr';
import NativeDialog from '../app/NativeDialog';
import QrScannerDialog from '../app/QrScannerDialog';
import ControlIcon from '../scorer/ControlIcon';
import { Check } from './Task';
import './director-room.css';

export default function ScanResultDialog(props: { link: Pick<RoomLink, 'hand'>; onClose: () => void }) {
  const { link, onClose } = props;
  const reader = useRef(new CodeReader());
  const [text, setText] = useState<string | null>(null);
  const [answer, setAnswer] = useState<Handed | 'lost' | null>(null);
  const hand = useCallback(
    (result: string) => {
      setText(result);
      setAnswer(null);
      void link.hand(result).then((said) => setAnswer(said ?? 'lost'));
    },
    [link],
  );

  if (text === null) {
    return (
      <QrScannerDialog
        title="Scan a result"
        note="On the other device, press Send result, then Show a code. Point this camera at its screen."
        alone
        everyMs={90}
        edge={resultDecodeEdge}
        onClose={onClose}
        onDecoded={(code) => {
          const read = reader.current.add(code);
          if (!read) {
            return isResultCode(code)
              ? 'That device has a newer version of QBSheet. Reload this page, then try again.'
              : 'That is not a result. On the other device, press Send result, then Show a code.';
          }
          if (read.text === null) return { so: `Read ${read.have} of ${read.of} parts. Hold still…` };
          hand(read.text);
          return null;
        }}
      />
    );
  }
  const lost = answer === 'lost';
  return (
    <NativeDialog title="Scan a result" onClose={onClose} className="room-dialog">
      <div className="room-task room-scanned" role="status">
        {answer === null && (
          <p className="room-line">
            <ControlIcon name="upload" />
            <span>Sending it to the director…</span>
          </p>
        )}
        {lost && (
          <p className="room-line">
            <ControlIcon name="wifi-off" />
            <span>This device is not connected, so the director does not have the result yet.</span>
          </p>
        )}
        {answer && !lost && (
          <>
            <h3>{answer.title}</h3>
            {answer.score && <p>{answer.score}</p>}
            <p className="room-line">
              {answer.kept ? <Check /> : <ControlIcon name="issue" />}
              <span>{answer.text}</span>
            </p>
          </>
        )}
      </div>
      <button
        type="button"
        className="shell-button room-button is-primary"
        disabled={answer === null}
        onClick={lost ? () => hand(text) : onClose}
      >
        <ControlIcon name={lost ? 'reload' : 'check'} />
        {lost ? 'Try again' : 'Done'}
      </button>
      {answer && (
        <p className="room-links">
          <button
            type="button"
            onClick={() => {
              reader.current = new CodeReader();
              setText(null);
            }}
          >
            <ControlIcon name="qr" />
            Scan another result
          </button>
        </p>
      )}
    </NativeDialog>
  );
}
