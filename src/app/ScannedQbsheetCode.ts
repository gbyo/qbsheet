import { IManualGameInput } from '../game/ManualGame';
import { parsePortableGameSetup } from '../game/PortableGameSetup';
import { IPairingLaunchIntent, parsePairingLaunchUrl } from './PairingLaunch';

export type ScannedQbsheetCode =
  | { kind: 'pairing'; intent: IPairingLaunchIntent }
  | { kind: 'game-setup'; input: IManualGameInput }
  | { kind: 'room-card'; card: string }
  /** A room's games, copied into a link. */
  | { kind: 'room-link'; link: string }
  | { kind: 'problem'; message: string }
  | { kind: 'other' };

export function parseScannedQbsheetCode(text: string): ScannedQbsheetCode {
  if (text.startsWith('QBSHEET-SETUP:')) {
    const parsed = parsePortableGameSetup(text);
    return parsed.ok
      ? { kind: 'game-setup', input: parsed.input }
      : { kind: 'problem', message: parsed.message };
  }
  // The code on a door, printed by Director. See `captureRoomCard`.
  const card = /^https?:\/\/\S+#j=([\w-]+)$/.exec(text.trim());
  if (card) return { kind: 'room-card', card: card[1] };
  const link = /^https?:\/\/\S+#r=(\w+)/.exec(text.trim());
  if (link) return { kind: 'room-link', link: link[1] };
  const pairing = parsePairingLaunchUrl(text);
  return pairing.kind === 'intent'
    ? { kind: 'pairing', intent: pairing.intent }
    : pairing.kind === 'problem'
      ? pairing
      : { kind: 'other' };
}

/** Joining a room starts the page again with the card in its address, the way a scanned link opens it. */
function openRoom(hash: string): void {
  window.location.hash = hash;
  window.location.reload();
}

export function readScannedQbsheetCode(
  text: string,
  setScanning: (value: boolean) => void,
  onPairing: (intent: IPairingLaunchIntent) => void,
  onSetup: (input: IManualGameInput) => void,
): string | null {
  const result = parseScannedQbsheetCode(text);
  if (result.kind === 'problem') return result.message;
  if (result.kind === 'other')
    return 'That is not a QBSheet code. Look for the code on your room’s door, or ask the tournament director.';
  setScanning(false);
  if (result.kind === 'room-card') openRoom(`j=${result.card}`);
  else if (result.kind === 'room-link') openRoom(`r=${result.link}`);
  else if (result.kind === 'pairing') onPairing(result.intent);
  else onSetup(result.input);
  return null;
}

/**
 * A camera can open a room's code in the tab that already shows Scorer. Only the end of the address
 * changes then, so the browser does not load the page again. Do it here, or the scan would seem to do
 * nothing. Games are saved as they are scored, so nothing is lost.
 */
export function watchForScannedLinks(target: Window = window): void {
  target.addEventListener('hashchange', () => {
    const { kind } = parseScannedQbsheetCode(target.location.href);
    if (
      kind === 'room-card' ||
      kind === 'room-link' ||
      kind === 'pairing' ||
      target.location.hash === '#join'
    )
      target.location.reload();
  });
}
