/**
 * A game as codes on a screen, for a camera to read. It holds the same bytes as the copied text.
 *
 * One code that held a whole game would be too fine for a laptop's camera, so there are several, shown in
 * turn and read in any order. Each says which game it belongs to, which one it is, and how many there are.
 */
import { marked, squeeze, type Packed } from './result';

const MARK = 'QBSR1';
/** These letters make a code smaller than any others do. */
const LETTERS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';
/** Two bytes are three letters. This many fill a code of 61 by 61 squares, at the lowest correction. */
const BYTES = 296;
/** More than any game needs. */
const MOST = 99;

export const isResultCode = (text: string) => /^QBSR\d+\//.test(text);

/** Null when there would be too many to read. */
export function asCodes(packed: Packed): string[] | null {
  const small = squeeze(packed);
  const of = Math.ceil(small.length / BYTES);
  if (of > MOST) return null;
  const game = packed.check.slice(0, 8).toUpperCase();
  return Array.from(
    { length: of },
    (_, i) => `${MARK}/${game}/${i + 1}/${of}/${write(small.subarray(i * BYTES, (i + 1) * BYTES))}`,
  );
}

export interface CodesRead {
  have: number;
  of: number;
  /** Which codes, counting from 0. */
  got: boolean[];
  /** The whole game, as Director imports it, once every code has been read. */
  text: string | null;
}

/** Puts codes back together, whatever order they come in and however often. */
export class CodeReader {
  private game = '';
  private parts: (Uint8Array | undefined)[] = [];

  /** Null when this is not part of a result this version can read. */
  add(code: string): CodesRead | null {
    const found = /^QBSR1\/([0-9A-F]{8})\/(\d{1,2})\/(\d{1,2})\/(.+)$/.exec(code);
    if (!found) return null;
    const [at, of] = [Number(found[2]) - 1, Number(found[3])];
    const part = read(found[4]);
    if (!part || at < 0 || at >= of) return null;
    const game = `${found[1]}/${of}`;
    if (game !== this.game) {
      this.game = game;
      this.parts = Array.from({ length: of });
    }
    this.parts[at] = part;
    const got = Array.from(this.parts, Boolean);
    const have = got.filter(Boolean).length;
    return { have, of, got, text: have === of ? marked(joined(this.parts as Uint8Array[])) : null };
  }
}

function joined(parts: Uint8Array[]): Uint8Array {
  const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    all.set(p, at);
    at += p.length;
  }
  return all;
}

/** Base 45, as in RFC 9285. */
function write(bytes: Uint8Array): string {
  let text = '';
  for (let i = 0; i < bytes.length; i += 2) {
    const two = i + 1 < bytes.length;
    let n = two ? bytes[i] * 256 + bytes[i + 1] : bytes[i];
    for (let k = two ? 3 : 2; k > 0; k -= 1) {
      text += LETTERS[n % 45];
      n = Math.floor(n / 45);
    }
  }
  return text;
}
function read(text: string): Uint8Array | null {
  const bytes: number[] = [];
  for (let i = 0; i < text.length; i += 3) {
    const digits = Array.from(text.slice(i, i + 3), (c) => LETTERS.indexOf(c));
    if (digits.length === 1 || digits.includes(-1)) return null;
    const n = digits.reduceRight((sum, d) => sum * 45 + d, 0);
    if (n > (digits.length === 3 ? 0xffff : 0xff)) return null;
    if (digits.length === 3) bytes.push(n >> 8);
    bytes.push(n & 255);
  }
  return Uint8Array.from(bytes);
}
