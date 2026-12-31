/** Everything this window knows comes from the hub, and everything it does is a request to it. */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type {
  Command,
  Connect,
  DeskPage,
  FormCheck,
  FoundPlace,
  Home,
  HostView,
  Imported,
  ImportFile,
  DivisionReport,
  RoomsView,
  RunView,
  SecondPlace,
  SendTo,
  SetupView,
  SheetView,
  LiveChange,
  StaffChange,
  Template,
  UndoView,
  Way,
  Offer,
  Shape,
} from '@qbsheet/hub-types';
import { fetchHere, request, watchHub, type Watcher } from './transport';

export { Refused } from './transport';

interface Views {
  setup: SetupView;
  run: RunView;
  reports: DivisionReport[];
  rooms: RoomsView;
  desk: DeskPage;
}

/** Made here rather than with `randomUUID`, which not every page may use. */
const newId = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');

export const hub = {
  home: () => request('/home') as Promise<Home>,
  open: (name: string) => request('/open', { name }),
  create: (name: string) => request('/create', { name }),
  close: () => request('/close', {}),
  /** The open tournament as one file. */
  copy: async () => (await fetchHere('/copy')).blob(),
  /** What has gone wrong on this computer, for a bug report. */
  log: async () => (await fetchHere('/log')).text(),
  openCopy: (file: File) => request(`/copy?name=${encodeURIComponent(file.name)}`, file),
  /** `seq` is the change the button named. */
  undo: (seq: number) => request('/undo', { id: newId(), seq }),
  /** Run the open tournament on this computer from now on. */
  runHere: () => request('/host/run', {}),
  /** Ask the computer that is running it, and wait for the answer. */
  askToRun: () => request('/host/ask', {}),
  /** Answer a computer that asked. */
  handOver: (yes: boolean) => request('/host/answer', { yes }),
  /** The whole tournament, or one division of it, for another program. */
  file: (kind: 'qbj' | 'yft', division: number | null) =>
    request(`/export/${kind}${division === null ? '' : `?division=${division}`}`),
  /** One game's scoresheet, to type into. */
  sheet: (game: number) => request(`/sheet/${encodeURIComponent(game)}`) as Promise<SheetView>,
  /** What a format would be like here. Refused, with the reason, if it cannot work. */
  tryFormat: (division: number | null, shape: Shape) =>
    request('/format', { division, shape }) as Promise<Offer>,
  device: (device: string, allow: boolean) => request('/devices', { device, allow }),
  /** Whether rooms may also connect over the internet. On also takes the connection from another computer. */
  mailbox: (on: boolean) => request('/mailbox', { on }),
  /** Also use a copy the director deployed, or stop using it. */
  ownMailbox: (own: { address: string; secret: string } | null) => request('/mailbox/own', own),
  /** How one room keeps score, or every room if `room` is null. */
  keepScore: (room: number | null, way: Way) => request('/ways', { room, way }),
  /** How rooms that use QBSheet connect. */
  connect: (how: Connect) => request('/connect', { how }),
  /** Whether the director is done with the choices on the Rooms screen. */
  settled: (on: boolean) => request('/settled', { on }),
  setUpLive: (at: { address: string; secret: string }) => request('/live/setup', at),
  live: (on: boolean) => request('/live', { on }),
  /** Go from the director's own copy of Live to the one QBSheet runs. */
  hostedLive: () => request('/live/hosted', {}),
  /** Change what the page shows. */
  liveShows: (change: LiveChange) => request('/live/shows', change),
  /** Look at a Google Form as a scorekeeper would see it. */
  checkForm: (link: string) => request('/form', { link }) as Promise<FormCheck>,
  /** Where rooms are told to send files. */
  sendTo: (to: SendTo) => request('/send-to', to),
  /** The director copied these rooms' links. Each is the room and the link's `at`. */
  gaveLinks: (rooms: [number, number][]) => request('/links', { rooms }),
  /** Read one file of results, and say what became of each game in it. */
  import: (file: ImportFile) => request('/import', file) as Promise<Imported[]>,
  /** The director is on the way to a room, or the room no longer needs anyone. */
  answerCall: (room: number, coming: boolean) => request('/calls', { room, coming }),
  /** What staff devices may do, which may let others in, or a new staff code. */
  staff: (change: StaffChange) => request('/staff', change),
  /** Tell one room something, or every room if `room` is null. */
  tell: (text: string, room: number | null) => request('/messages', { text, room }),
  takeBack: (at: number) => request('/messages/take-back', { at }),
  /** Drives and online folders where backups could also go. */
  places: () => request('/places') as Promise<FoundPlace[]>,
  /** Also keep backups there, or only on this computer if `path` is null. */
  keepCopies: (path: string | null) => request('/places', { path }),
  /** Rules the director saved, on this computer, for any tournament. */
  templates: () => request('/templates') as Promise<Template[]>,
  /** Save one under a name, or delete the one with that name. Answers with them all. */
  keepTemplate: (name: string, template: Template | null) =>
    request('/templates', { name, template }) as Promise<Template[]>,
  /**
   * The id makes a repeated request harmless. `seen` is how much of the tournament was on the screen that this
   * came from, and it is refused if something it depends on has changed since.
   */
  do: (command: Command, seen: number | null = null) => request('/commands', { id: newId(), command, seen }),
};

/** The change each view on screen has got to. Every view has a connection of its own, so one can fall behind. */
const showing = new Map<object, number>();

/** How much of the tournament is on screen: what the view furthest behind shows, so nothing unseen is claimed. */
export const seen = () => (showing.size ? Math.min(...showing.values()) : 0);

/** Views still showing what this device kept from last time, until the laptop sends them again. */
const behind = new Set<object>();
const told = new Set<() => void>();
function holdKept(view: object, kept: boolean) {
  if (kept === behind.has(view)) return;
  if (kept) behind.add(view);
  else behind.delete(view);
  told.forEach((tell) => tell());
}
const listen = (tell: () => void) => {
  told.add(tell);
  return () => void told.delete(tell);
};
/** Whether any part of the screen is waiting to be brought up to date. */
export const useBehind = () => useSyncExternalStore(listen, () => behind.size > 0);

export interface Shown<V> {
  view: V | null;
  /** What Undo would take back. */
  undo: UndoView | null;
  /** When this computer last backed the tournament up. Milliseconds since 1970. */
  copied: number | null;
  /** The other place backups go. */
  second: SecondPlace | null;
  /** Which computer is running the tournament. */
  host: HostView | null;
  /** The hub has stopped answering, so what is shown may be old. */
  stale: boolean;
  /** When this was sent, on a device somewhere else. Milliseconds since 1970. */
  at: number | null;
}

/** One screen, kept up to date. */
export function useView<S extends keyof Views>(screen: S, round: number | null = null): Shown<Views[S]> {
  const [shown, setShown] = useState<Shown<Views[S]>>({
    view: null,
    undo: null,
    copied: null,
    second: null,
    host: null,
    stale: false,
    at: null,
  });
  const watcher = useRef<Watcher | null>(null);
  const what = JSON.stringify({ screen, round });
  const first = useRef(what);

  useEffect(() => {
    const mine = {};
    const watching = watchHub(first.current, {
      onFrame: (text, at, kept) => {
        const { seq, ...frame } = JSON.parse(text) as Omit<Shown<Views[S]>, 'stale' | 'at'> & { seq: number };
        showing.set(mine, seq);
        holdKept(mine, kept);
        setShown({ ...frame, stale: kept, at });
      },
      onLost: () => setShown((s) => ({ ...s, stale: true })),
    });
    watcher.current = watching;
    return () => {
      showing.delete(mine);
      holdKept(mine, false);
      watching.stop();
    };
  }, []);

  useEffect(() => {
    if (what === first.current) return;
    first.current = what;
    watcher.current?.look(what);
  }, [what]);

  return shown;
}
