/**
 * A camera, a decoder, and a string handed back.
 *
 * # What it deliberately does not know
 *
 * Nothing about QBTCP, pairing, tournament control, or what a valid payload looks like. It reads a
 * QR code and offers the text to its caller, and the caller says whether that was the right one. A
 * rejection keeps the camera running with a line of explanation, because the realistic mistake is a
 * scorekeeper pointing this at the wrong QR code on a table covered in paperwork, and closing the
 * dialog on them would mean starting over.
 *
 * # The camera is opened by the press that opened this dialog
 *
 * This component only exists after somebody pressed Scan code, so mounting it *is* the user gesture,
 * which is what a browser wants to see before it prompts for camera permission. Nothing probes for a
 * camera before that, and a device that never opens this dialog is never asked.
 *
 * # And it is released the moment the dialog goes away
 *
 * The camera indicator light staying on after a modal closes is the single most alarming thing this
 * feature could do. So every track is stopped in the cleanup, the decode loop is cancelled, and a
 * `getUserMedia` promise that resolves *after* the dialog has already been closed stops the stream it
 * was handed rather than attaching it to a component that is gone.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import NativeDialog from './NativeDialog';
import { IQrDecoder, loadQrDecoder } from './QrDecoding';

/**
 * How often a frame is read.
 *
 * Not `requestAnimationFrame`. Sixty decodes a second is sixty times more than a person can hold a
 * phone still for, and on the devices using the JavaScript decoder it is the difference between a
 * smooth preview and a slideshow. Four a second finds a code as fast as anybody can aim.
 */
export const scanIntervalMs = 250;

/** How many refused payloads are remembered before the set is dropped. See `refused` below. */
const maxRememberedRejections = 32;

export const cameraDeniedMessage =
  'This browser did not allow QBSheet to use the camera. Allow it in the browser’s site settings, or close this and type the address instead.';
export const cameraMissingMessage =
  'No camera is available on this device. Close this and type the address tournament control gave you.';
export const cameraFailedMessage =
  'The camera could not be started. Close this and type the address tournament control gave you.';
export const decoderMissingMessage =
  'This browser cannot read QR codes. Close this and type the address tournament control gave you.';

/** The same, where there is a button for typing the room's code. */
const orType: Record<string, string> = {
  [cameraDeniedMessage]:
    'This browser did not allow QBSheet to use the camera. Allow it in the browser’s site settings, or type the code instead.',
  [cameraMissingMessage]: 'No camera is available on this device. Type the code instead.',
  [cameraFailedMessage]: 'The camera could not be started. Type the code instead.',
  [decoderMissingMessage]: 'This browser cannot read QR codes. Type the code instead.',
};

/** The same, where a camera is the only way. */
const withoutOther: Record<string, string> = {
  [cameraDeniedMessage]:
    'This browser did not allow QBSheet to use the camera. Allow it in the browser’s site settings.',
  [cameraMissingMessage]: 'No camera is available on this device.',
  [cameraFailedMessage]: 'The camera could not be started. Close this and try again.',
  [decoderMissingMessage]: 'This browser cannot read QR codes. Try another browser on this device.',
};

/** What went wrong with the camera, in words for the person holding the device. */
export function cameraFailureMessage(thrown: unknown): string {
  const name = thrown instanceof Error ? thrown.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return cameraDeniedMessage;
  if (name === 'NotFoundError' || name === 'OverconstrainedError' || name === 'DevicesNotFoundError') {
    return cameraMissingMessage;
  }
  return cameraFailedMessage;
}

export default function QrScannerDialog(props: {
  onClose: () => void;
  /**
   * Offer the decoded text.
   *
   * Returns null when the payload was accepted — the caller is then responsible for what happens
   * next, including closing this — or the sentence to show when it was not. `so` is a sentence for
   * a payload that was good but is not the last one: the camera stays on, and nothing is wrong.
   */
  onDecoded: (text: string) => string | { so: string } | null;
  /** Go and type the code instead, where that is possible. */
  onType?: () => void;
  title?: string;
  /** What to point the camera at. */
  note?: string;
  /** There is nothing to type instead. */
  alone?: boolean;
  /** How long to wait between frames, for codes that take turns. */
  everyMs?: number;
  /** How sharp a picture to read, for finer codes. */
  edge?: number;
}) {
  const { onClose, onDecoded, onType, alone, everyMs = scanIntervalMs, edge } = props;
  const video = useRef<HTMLVideoElement>(null);
  /** Whether the camera is up. Drives the quiet status line, not an error. */
  const [scanning, setScanning] = useState(false);
  /** Anything the person has to act on: a denial, a missing camera, the wrong QR code. */
  const [failure, setFailure] = useState('');
  /** How far a payload in several codes has got. */
  const [so, setSo] = useState('');

  // The decode loop outlives any one render. Refresh the callback before a timer can run against
  // the newly committed scanner; a passive effect leaves one paint where a decoded code can still
  // be judged by the previous caller.
  const onDecodedRef = useRef(onDecoded);
  useLayoutEffect(() => {
    onDecodedRef.current = onDecoded;
  }, [onDecoded]);

  useEffect(() => {
    let stopped = false;
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const release = () => {
      stopped = true;
      if (timer !== null) clearTimeout(timer);
      timer = null;
      stream?.getTracks().forEach((track) => track.stop());
      stream = null;
      const element = video.current;
      if (element) {
        try {
          element.srcObject = null;
        } catch {
          // A media element implementation without `srcObject`. The tracks above are what actually
          // holds the camera, and they are already stopped.
        }
      }
    };

    void (async () => {
      const media = typeof navigator === 'undefined' ? undefined : navigator.mediaDevices;
      if (media === undefined || typeof media.getUserMedia !== 'function') {
        setFailure(cameraMissingMessage);
        return;
      }

      let opened: MediaStream;
      try {
        // `ideal` rather than `exact`: a phone should use the rear camera, and a Chromebook that has
        // only a front one must still work rather than fail a constraint it cannot satisfy.
        opened = await media.getUserMedia({ video: { facingMode: { ideal: 'environment' } } });
      } catch (thrown) {
        if (!stopped) setFailure(cameraFailureMessage(thrown));
        return;
      }
      if (stopped) {
        // Closed while the permission prompt was up. The stream is real and holds the camera.
        opened.getTracks().forEach((track) => track.stop());
        return;
      }
      stream = opened;

      const element = video.current;
      if (element) {
        try {
          element.srcObject = opened;
          await element.play();
        } catch {
          // Autoplay refused, or a media element that cannot play in this environment. The frames
          // still arrive for the decoder in every browser that matters; nothing here is fatal.
        }
      }
      if (stopped) return;

      let decoder: IQrDecoder | null;
      try {
        decoder = await loadQrDecoder(edge);
      } catch {
        decoder = null;
      }
      if (stopped) return;
      if (decoder === null) {
        setFailure(decoderMissingMessage);
        release();
        return;
      }

      setScanning(true);

      const active = decoder;
      /**
       * Payloads already offered and refused.
       *
       * Without this, a QR code the caller rejects is decoded again a quarter of a second later, and
       * again, for as long as it is in shot — which means the caller's validation runs four times a
       * second on a payload whose answer has not changed. Cleared wholesale when it grows, because a
       * bounded set is the point and which entry to evict is not worth deciding.
       */
      const refused = new Set<string>();

      const tick = async () => {
        if (stopped) return;
        const target = video.current;
        const found = target === null ? null : await active.scan(target);
        if (stopped) return;
        if (found !== null && !refused.has(found)) {
          if (refused.size >= maxRememberedRejections) refused.clear();
          refused.add(found);
          const rejection = onDecodedRef.current(found);
          if (stopped) return;
          if (rejection === null) {
            // Accepted. The camera has done its job and there is no reason to hold it for however
            // long the caller takes to unmount this.
            release();
            return;
          }
          setFailure(typeof rejection === 'string' ? rejection : '');
          setSo(typeof rejection === 'string' ? '' : rejection.so);
        }
        timer = setTimeout(() => void tick(), everyMs);
      };
      timer = setTimeout(() => void tick(), everyMs);
    })();

    return release;
  }, [everyMs, edge]);

  return (
    <NativeDialog
      title={props.title ?? 'Scan the code'}
      onClose={onClose}
      className="qr-dialog"
      bodyClassName="qr-dialog-body"
    >
      <p className="scorer-dialog-note">{props.note ?? 'Point the camera at the code for your room.'}</p>
      {/*
        No alternative text and no label. The preview carries no information a person who cannot see
        it could use — it is the camera pointed at a piece of paper — and naming it would put a
        meaningless announcement between the instruction above and the status below.
      */}
      <div className="qr-preview" hidden={failure !== '' && !scanning}>
        <video ref={video} className="qr-preview-video" muted playsInline autoPlay />
      </div>
      {/*
        Polite, and it changes twice at most: once when the camera comes up and once if a code is
        refused. A live region that reported every frame would be unusable.
      */}
      <p className="qr-status" role="status">
        {failure === ''
          ? so || (scanning ? 'Camera ready. Looking for a QR code…' : 'Starting the camera…')
          : ''}
      </p>
      {failure !== '' && (
        <p className="shell-errors" role="alert">
          {(onType ? orType[failure] : alone && withoutOther[failure]) || failure}
        </p>
      )}
      <div className="shell-modal-actions">
        {onType && (
          <button type="button" className="shell-button" onClick={onType}>
            Type the code
          </button>
        )}
        <button type="button" className="shell-button" data-dialog-autofocus onClick={onClose}>
          Cancel
        </button>
      </div>
    </NativeDialog>
  );
}
