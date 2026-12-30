/** Reads results from a scorekeeper's screen with this computer's camera, one after another. */
import { useEffect, useRef, useState } from 'react';
import { CodeReader, isResultCode } from '@qbsheet/link-client';
import { loadQrDecoder, resultDecodeEdge } from '@qbsheet/link-client/qr';
import { Button } from '@qbsheet/ui';

const EVERY_MS = 90;

export function Scan({ onResult, onClose }: { onResult: (text: string) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [on, setOn] = useState(false);
  const [facing, setFacing] = useState(false);
  const [parts, setParts] = useState<boolean[]>([]);
  const [said, setSaid] = useState('');
  const [problem, setProblem] = useState('');
  const give = useRef(onResult);
  useEffect(() => {
    give.current = onResult;
  }, [onResult]);

  useEffect(() => {
    let over = false;
    let stream: MediaStream | undefined;
    let timer: ReturnType<typeof setTimeout>;
    const reader = new CodeReader();
    // The same screen stays in view after it has been read.
    const read = new Set<string>();
    const look = (code: string) => {
      const found = reader.add(code);
      if (!found) {
        return setSaid(
          isResultCode(code)
            ? 'This is from a newer version of QBSheet. Update Director to read it.'
            : 'That is not a result. On the scorekeeper’s device, press Send result, then Show a code.',
        );
      }
      setParts(found.got);
      if (found.text === null) return setSaid('Hold still…');
      setSaid('Read. Show the next one, or press Done.');
      if (read.has(found.text)) return;
      read.add(found.text);
      give.current(found.text);
    };
    void (async () => {
      try {
        const wanted = { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } };
        stream = await navigator.mediaDevices.getUserMedia({ video: wanted });
      } catch (e) {
        if (over) return;
        const denied = e instanceof DOMException && e.name === 'NotAllowedError';
        return setProblem(
          denied
            ? 'The camera is blocked. Allow it for this page or app, then try again.'
            : 'No camera was found on this computer. A connected room can scan the code instead.',
        );
      }
      const decoder = over ? null : await loadQrDecoder(resultDecodeEdge).catch(() => null);
      const shown = video.current;
      if (over || !shown) return stream.getTracks().forEach((t) => t.stop());
      if (!decoder) {
        stream.getTracks().forEach((t) => t.stop());
        return setProblem('This computer could not start reading codes. Close this and try again.');
      }
      shown.srcObject = stream;
      await shown.play().catch(() => undefined);
      // A person aims better in a mirror, unless the camera looks away from them.
      setFacing(stream.getVideoTracks()[0]?.getSettings().facingMode !== 'environment');
      setOn(true);
      const tick = async () => {
        const code = await decoder.scan(shown);
        if (over) return;
        if (code) look(code);
        timer = setTimeout(() => void tick(), EVERY_MS);
      };
      void tick();
    })();
    return () => {
      over = true;
      clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  return (
    <div className="scan">
      {!problem && <video ref={video} className={facing ? 'mirror' : ''} muted playsInline />}
      <div>
        <h3>Scan a result</h3>
        {problem ? (
          <p role="alert">{problem}</p>
        ) : (
          <>
            <p>
              On the scorekeeper’s device, press <b>Send result</b>, then <b>Show a code</b>. Hold its screen
              up to this camera.
            </p>
            {parts.length > 1 && (
              <p
                className="scan-parts"
                role="img"
                aria-label={`${parts.filter(Boolean).length} of ${parts.length} parts read`}
              >
                {parts.map((got, i) => (
                  <i key={i} className={got ? 'got' : ''} />
                ))}
              </p>
            )}
            <p role="status">{said || (on ? 'Looking for a code…' : 'Starting the camera…')}</p>
          </>
        )}
        <Button onPress={onClose}>{problem ? 'Close' : 'Done'}</Button>
      </div>
    </div>
  );
}
