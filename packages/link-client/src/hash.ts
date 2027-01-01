/**
 * SHA-256, written out because the browser's own version is missing on plain `http://` pages and is
 * asynchronous, which would end an IndexedDB transaction half way through.
 */
const K = new Uint32Array(64);
const START = new Uint32Array(8);
{
  let found = 0;
  for (let n = 2; found < 64; n++) {
    let prime = true;
    for (let d = 2; d * d <= n; d++) if (n % d === 0) prime = false;
    if (!prime) continue;
    if (found < 8) START[found] = (Math.sqrt(n) % 1) * 2 ** 32;
    K[found++] = (Math.cbrt(n) % 1) * 2 ** 32;
  }
}

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');

export const sha256 = (text: string) => hex(digest(new TextEncoder().encode(text)));

/** HMAC with SHA-256. The key must be shorter than 64 bytes. */
export function hmac(key: string, text: string): string {
  const block = new Uint8Array(64);
  block.set(new TextEncoder().encode(key));
  const pad = (x: number, rest: Uint8Array) => new Uint8Array([...block.map((b) => b ^ x), ...rest]);
  return hex(digest(pad(0x5c, digest(pad(0x36, new TextEncoder().encode(text))))));
}

function digest(input: Uint8Array): Uint8Array {
  const bytes = new Uint8Array((((input.length + 8) >> 6) + 1) * 64);
  bytes.set(input);
  bytes[input.length] = 0x80;
  const view = new DataView(bytes.buffer);
  view.setUint32(bytes.length - 8, Math.floor(input.length / 2 ** 29));
  view.setUint32(bytes.length - 4, input.length << 3);

  const h = START.slice();
  const w = new Uint32Array(64);
  const turn = (x: number, by: number) => (x >>> by) | (x << (32 - by));
  for (let at = 0; at < bytes.length; at += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(at + i * 4);
    for (let i = 16; i < 64; i++) {
      const a = w[i - 15];
      const b = w[i - 2];
      const s0 = turn(a, 7) ^ turn(a, 18) ^ (a >>> 3);
      const s1 = turn(b, 17) ^ turn(b, 19) ^ (b >>> 10);
      w[i] = w[i - 16] + s0 + w[i - 7] + s1;
    }
    let [a, b, c, d, e, f, g, k] = h;
    for (let i = 0; i < 64; i++) {
      const s1 = turn(e, 6) ^ turn(e, 11) ^ turn(e, 25);
      const t1 = (k + s1 + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0;
      const s0 = turn(a, 2) ^ turn(a, 13) ^ turn(a, 22);
      const t2 = (s0 + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      [k, g, f, e, d, c, b, a] = [g, f, e, (d + t1) | 0, c, b, a, (t1 + t2) | 0];
    }
    [a, b, c, d, e, f, g, k].forEach((x, i) => (h[i] += x));
  }
  const out = new DataView(new ArrayBuffer(32));
  h.forEach((x, i) => out.setUint32(i * 4, x));
  return new Uint8Array(out.buffer);
}

/** Must match `entry_hash` in crates/qb-link/src/proto.rs. */
export const entryHash = (previous: string, log: string, seq: number, body: string) =>
  sha256(`${previous}\n${log}\n${seq}\n${body}`);
