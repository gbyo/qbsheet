/** The room card a QR code holds. Must match crates/qb-link/src/join.rs. */
export interface Card {
  /** Director's permanent identity: the hash of its WebRTC certificate, as hex. */
  identity: string;
  /** The hash of its WebTransport certificate, which changes every couple of weeks. */
  certificate: string;
  rtcPort: number;
  wtPort: number;
  /** A `.local` name that follows Director when its address changes. */
  name: string;
  room: number;
  secret: string;
  /** Where to find Director over the internet. Missing on devices that joined before there was one. */
  mailbox?: string;
  /** The director's own copy of the mailbox, to try before the usual one. */
  host?: string;
  addresses: string[];
}

/** Bytes before the host. The last of them is the host's length. */
const FIXED = 122;

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');

export function readCard(text: string): Card | null {
  let b: Uint8Array;
  try {
    const raw = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
    b = Uint8Array.from(raw, (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
  if (b[0] !== 2 || b.length < FIXED) return null;
  const rest = FIXED + b[FIXED - 1];
  if (b.length < rest || (b.length - rest) % 4 !== 0) return null;
  const n = hex(b.subarray(69, 85));
  const view = new DataView(b.buffer);
  return {
    identity: hex(b.subarray(1, 33)),
    certificate: hex(b.subarray(33, 65)),
    rtcPort: view.getUint16(65),
    wtPort: view.getUint16(67),
    name: `${n.slice(0, 8)}-${n.slice(8, 12)}-${n.slice(12, 16)}-${n.slice(16, 20)}-${n.slice(20)}.local`,
    room: view.getUint32(85),
    secret: hex(b.subarray(89, 105)),
    mailbox: hex(b.subarray(105, 121)),
    ...(rest > FIXED ? { host: new TextDecoder().decode(b.subarray(FIXED, rest)) } : {}),
    addresses: Array.from({ length: (b.length - rest) / 4 }, (_, i) =>
      b.subarray(rest + i * 4, rest + 4 + i * 4).join('.'),
    ),
  };
}

/** Take a card out of the page's address, so it is not left in history or shared by accident. */
export function takeCardFromAddress(): Card | null {
  const found = /[#&]j=([\w-]+)/.exec(location.hash);
  if (!found) return null;
  history.replaceState(history.state, '', location.pathname + location.search);
  return readCard(found[1]);
}
