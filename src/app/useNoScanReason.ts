/**
 * Why this device cannot scan a QR code, or null when it can as far as anybody knows.
 *
 * Neither question here asks for the camera, so nobody sees a permission prompt. A browser that will
 * not answer counts as able to scan: the scanner itself says what went wrong.
 */
import { useEffect, useState } from 'react';

export const noCameraReason = 'This device has no camera, so it can’t scan a QR code.';
export const cameraBlockedReason =
  'The camera is blocked for this site. To scan a QR code, allow it in the browser’s site settings.';

export default function useNoScanReason(): string | null {
  const [reason, setReason] = useState<string | null>(null);

  useEffect(() => {
    const media = navigator.mediaDevices;
    if (typeof media?.enumerateDevices !== 'function') return undefined;
    let stopped = false;
    let permission: PermissionStatus | null = null;

    const check = async () => {
      let devices: MediaDeviceInfo[];
      try {
        devices = await media.enumerateDevices();
      } catch {
        return;
      }
      if (stopped) return;
      if (!devices.some((device) => device.kind === 'videoinput')) setReason(noCameraReason);
      else setReason(permission?.state === 'denied' ? cameraBlockedReason : null);
    };
    const changed = () => void check();

    void (async () => {
      try {
        permission = await navigator.permissions.query({ name: 'camera' as PermissionName });
      } catch {
        // Not every browser can be asked about the camera.
      }
      if (stopped) return;
      permission?.addEventListener('change', changed);
      await check();
    })();
    media.addEventListener?.('devicechange', changed);

    return () => {
      stopped = true;
      permission?.removeEventListener('change', changed);
      media.removeEventListener?.('devicechange', changed);
    };
  }, []);

  return reason;
}
