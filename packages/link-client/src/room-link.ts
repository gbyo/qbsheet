/** A room's games inside a link. Must match crates/qb-link/src/room_link.rs, which writes them. */
import { unzlibSync } from 'fflate';
import type {
  RoomCopy,
  RoomGame,
  RoomCalling,
  RoomMessage,
  RoomPart,
  RoomRules,
  RoomState,
  RoomTeam,
  FormFill,
  SendForm,
  SendTo,
  SendWay,
} from '@qbsheet/hub-types';

const SIGNS: Record<string, string> = { Zz: 'Z', Za: '+', Zb: '/' };

/** `damaged` when some of the link is missing, as when a message cut it short. */
export function readRoomLink(text: string): RoomCopy | 'damaged' | 'newer' {
  try {
    const raw = atob(text.replace(/Z./g, (two) => SIGNS[two] ?? '!'));
    const small = Uint8Array.from(raw, (c) => c.charCodeAt(0));
    const json = unzlibSync(small);
    if (new DataView(small.buffer).getUint32(small.length - 4) !== adler32(json)) return 'damaged';
    const copy = JSON.parse(new TextDecoder().decode(json)) as RoomCopy;
    if (typeof copy.v === 'number' && copy.v !== 1) return 'newer';
    // Anyone can write a link, and what it holds is saved and shown from then on.
    return isCopy(copy) ? copy : 'damaged';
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

type Check = (x: unknown) => boolean;
const text: Check = (x) => typeof x === 'string';
const num: Check = (x) => Number.isFinite(x);
const flag: Check = (x) => typeof x === 'boolean';
const maybe =
  (check: Check): Check =>
  (x) =>
    x === null || x === undefined || check(x);
const list =
  (check: Check): Check =>
  (x) =>
    Array.isArray(x) && x.every(check);
const two =
  (check: Check): Check =>
  (x) =>
    list(check)(x) && (x as unknown[]).length === 2;
/** The compiler asks for a check of every field, including ones added later. */
const shape = <T>(fields: Record<keyof Required<T>, Check>): Check => {
  const all = Object.entries<Check>(fields);
  return (x) =>
    typeof x === 'object' &&
    x !== null &&
    all.every(([k, check]) => check((x as Record<string, unknown>)[k]));
};

/** A link that is opened must lead to a web page. A `javascript:` one would run here, with this site's data. */
export const isWebLink = (x: unknown): boolean => typeof x === 'string' && x.startsWith('https://');
const team = shape<RoomTeam>({ id: num, name: text, players: list(text) });
const part: Check = (x) =>
  (x as { kind?: unknown } | null)?.kind === 'tossups'
    ? shape<Extract<RoomPart, { kind: 'tossups' }>>({ kind: text, count: num, bonuses: flag, then: text })(x)
    : shape<Extract<RoomPart, { kind: 'turns' }>>({
        kind: (kind) => kind === 'turns',
        name: text,
        each: num,
        answers: num,
        points: num,
        rebound: flag,
        sweep: num,
        seconds: maybe(num),
        then: text,
      })(x);
const rules = shape<RoomRules>({
  tossups: num,
  tossup: num,
  power: maybe(num),
  super_power: maybe(num),
  neg: maybe(num),
  more: maybe(list(num)),
  bonuses: flag,
  bouncebacks: flag,
  bonus_parts: num,
  bonus_part: num,
  bonus_total: maybe(num),
  overtime: num,
  overtime_bonuses: flag,
  lightning: flag,
  players: num,
  timed: flag,
  halves: maybe(flag),
  half_minutes: maybe(num),
  timeouts: maybe(num),
  timeout_seconds: maybe(num),
  subs_at_breaks: maybe(flag),
  parts: maybe(list(part)),
  overtime_first_to: maybe(num),
  ends_above: maybe(num),
  bonus_limit: maybe(num),
});
const STATES: unknown[] = ['later', 'ready', 'accepted', 'checking', 'again', 'off'];
const game = shape<RoomGame>({
  id: num,
  round: num,
  division: maybe(text),
  packet: maybe(text),
  tiebreaker: maybe(flag),
  teams: two(team),
  state: (x) => STATES.includes(x),
  points: maybe(two(num)),
  begun: flag,
  planned: maybe(num),
  moderator: maybe(text),
  scorekeeper: maybe(text),
  rules: maybe(rules),
});
const way = shape<SendWay>({ to: text, always: flag });
const fill = shape<FormFill>({ result: text, room: maybe(text), round: maybe(text) });
const form = shape<SendForm>({ to: isWebLink, always: flag, fill: maybe(fill) });
const folder = shape<SendWay>({ to: isWebLink, always: flag });
const send = shape<SendTo>({
  form: maybe(form),
  email: maybe(way),
  folder: maybe(folder),
  note: maybe(text),
});
const calling = shape<RoomCalling>({ reason: text, at: num, coming: flag, who: maybe(text) });
const message = shape<RoomMessage>({ at: num, text, seen: flag });
const room = shape<RoomState>({
  tournament: text,
  room: text,
  rules,
  games: list(game),
  send: maybe(send),
  calls: maybe(flag),
  call: maybe(calling),
  messages: maybe(list(message)),
});
const isCopy = shape<RoomCopy>({ v: num, tournament: text, room_id: num, version: num, at: num, room });
