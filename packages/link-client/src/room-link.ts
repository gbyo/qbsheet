/** A room's games inside a link. Must match crates/qb-link/src/room_link.rs, which writes them. */
import { unzlibSync } from 'fflate';
import type { RoomCopy } from '@qbsheet/hub-types';

const SIGNS: Record<string, string> = { Zz: 'Z', Za: '+', Zb: '/' };

/** `damaged` when some of the link is missing, as when a message cut it short. */
export function readRoomLink(text: string): RoomCopy | 'damaged' | 'newer' {
  try {
    const raw = atob(text.replace(/Z./g, (two) => SIGNS[two] ?? '!'));
    const small = Uint8Array.from(raw, (c) => c.charCodeAt(0));
    const json = unzlibSync(small);
    if (new DataView(small.buffer).getUint32(small.length - 4) !== adler32(json)) return 'damaged';
    const copy = JSON.parse(new TextDecoder().decode(json)) as RoomCopy;
    return copy.v === 1 ? copy : 'newer';
  } catch {
    return 'damaged';
  }
}

/** The checksum at the end of the compressed bytes, which `unzlibSync` leaves to its caller. */
function adler32(bytes: Uint8Array): number {
  let [a, b] = [1, 0];
  for (const x of bytes) {
    a = (a + x) % 65521;
    b = (b + a) % 65521;
  }
  return b * 65536 + a;
}
