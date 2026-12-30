/**
 * One game's log, packed to travel without a connection: inside a `.qbj` file, or as text.
 * Must match crates/qb-link/src/result.rs, which says what the parts are for.
 */
import { zlibSync } from 'fflate';
import { entryHash, hmac, sha256 } from './hash';

/** Where a `.qbj` file carries it. Other programs only look at `version` and `objects`. */
export const SECTION = '_qbsheet';

/** Never `null` and never a key called `id`: some programs stumble over those anywhere in a file. */
export interface Packed {
  v: 1;
  tournament: string;
  game: number;
  log: string;
  device: string;
  tournamentName: string;
  room: string;
  round: number;
  teams: [string, string];
  entries: string[];
  file?: string;
  check: string;
  sign?: string;
}

/** What people call the game, for when its ids lead nowhere. */
export type Labels = Pick<Packed, 'tournamentName' | 'room' | 'round' | 'teams'>;
export type Contents = Omit<Packed, 'v' | 'file' | 'check' | 'sign'>;

/** JSON with its keys in order and no spaces, so saving a file again does not look like a change. */
export function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (typeof v !== 'object' || v === null) return JSON.stringify(v) ?? 'null';
  const pairs = Object.entries(v).filter(([, x]) => x !== undefined);
  pairs.sort(([a], [b]) => (a < b ? -1 : 1));
  return `{${pairs.map(([k, x]) => `${JSON.stringify(k)}:${canonical(x)}`).join(',')}}`;
}

/** `key` is what Director gave this device when it joined. Without one, the director is asked first. */
export function pack(c: Contents, key: string | null, file?: object): Packed {
  const head = c.entries.reduce((hash, body, i) => entryHash(hash, c.log, i + 1, body), '');
  const covers = file && sha256(canonical(file));
  const check = sha256(
    JSON.stringify([
      1,
      c.tournament,
      c.game,
      c.log,
      c.device,
      c.tournamentName,
      c.room,
      c.round,
      c.teams,
      head,
      covers ?? '',
    ]),
  );
  return {
    v: 1,
    ...c,
    ...(covers && { file: covers }),
    check,
    ...(key && { sign: hmac(key, `qbsheet result v1\n${check}`) }),
  };
}

/**
 * A game as text that survives an email, a shared document or a form. Director finds it by its marks and
 * ignores everything around it. The first line is only for people, and names a copy that got damaged.
 * Plain letters: `_`, `*` and `--` are changed by some of the apps this passes through.
 */
export function asText(packed: Packed, score: string): string {
  return `QBSheet result: Round ${packed.round}, ${packed.room}\n${score}\n${marked(squeeze(packed))}`;
}

export const squeeze = (packed: Packed): Uint8Array =>
  zlibSync(new TextEncoder().encode(JSON.stringify(packed)), { level: 9 });

/** A squeezed game between the marks Director looks for. */
export function marked(small: Uint8Array): string {
  let bytes = '';
  for (const b of small) bytes += String.fromCharCode(b);
  return `[[QBSHEET1:${btoa(bytes)}]]`;
}
