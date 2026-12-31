/** Everything this window knows comes from the hub, and everything it does is a request to it. */
import { useEffect, useRef, useState } from 'react';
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
  Refusal,
  ReportView,
  RoomsView,
  RunView,
  SecondPlace,
  SendTo,
  SetupView,
  SheetView,
  StaffChange,
  Template,
  UndoView,
  Way,
  Offer,
  Shape,
} from '@qbsheet/hub-types';

interface Views {
  setup: SetupView;
  run: RunView;
  reports: ReportView;
  rooms: RoomsView;
  desk: DeskPage;
}

/** The hub opens this page with its token after the `#`. Keep it for reloads and take it out of sight. */
function token(): string {
  const given = /[#&]token=([\w-]+)/.exec(location.hash)?.[1];
  if (given) {
    sessionStorage.setItem('hub-token', given);
    history.replaceState(null, '', location.pathname);
  }
  return sessionStorage.getItem('hub-token') ?? '';
}
const TOKEN = token();

export class Refused extends Error {
  constructor(readonly refusal: Refusal) {
    super(refusal.message);
  }
}

const no = (message: string): Refusal => ({ message, can_force: false, newer: null });

async function ask(route: string, body?: unknown): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(`api${route}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
      body: body === undefined || body instanceof Blob ? body : JSON.stringify(body),
    });
  } catch {
    throw new Refused(no('Director stopped responding. Nothing was changed.'));
  }
  if (response.ok) return response;
  const refusal = (await response.json().catch(() => null)) as Refusal | null;
  throw new Refused(refusal ?? no('Director could not do that.'));
}

const request = async (route: string, body?: unknown): Promise<unknown> => (await ask(route, body)).json();

export const hub = {
  home: () => request('/home') as Promise<Home>,
  open: (name: string) => request('/open', { name }),
  create: (name: string) => request('/create', { name }),
  close: () => request('/close', {}),
  /** The open tournament as one file. */
  copy: async () => (await ask('/copy')).blob(),
  openCopy: (file: File) => request(`/copy?name=${encodeURIComponent(file.name)}`, file),
  /** `seq` is the change the button named. */
  undo: (seq: number) => request('/undo', { id: crypto.randomUUID(), seq }),
  /** Run the open tournament on this computer from now on. */
  runHere: () => request('/host/run', {}),
  /** Ask the computer that is running it, and wait for the answer. */
  askToRun: () => request('/host/ask', {}),
  /** Answer a computer that asked. */
  handOver: (yes: boolean) => request('/host/answer', { yes }),
  /** The whole tournament, for another program. */
  file: (kind: 'qbj' | 'yft') => request(`/export/${kind}`),
  /** One game's scoresheet, to type into. */
  sheet: (game: number) => request(`/sheet/${encodeURIComponent(game)}`) as Promise<SheetView>,
  /** What a format would be like here. Refused, with the reason, if it cannot work. */
  tryFormat: (shape: Shape) => request('/format', shape) as Promise<Offer>,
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
  do: (command: Command, seen: number | null = null) =>
    request('/commands', { id: crypto.randomUUID(), command, seen }),
};

/** The change each view on screen has got to. Every view has a connection of its own, so one can fall behind. */
const showing = new Map<object, number>();

/** How much of the tournament is on screen: what the view furthest behind shows, so nothing unseen is claimed. */
export const seen = () => (showing.size ? Math.min(...showing.values()) : 0);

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
  });
  const socket = useRef<WebSocket | null>(null);
  const watch = useRef('');

  useEffect(() => {
    watch.current = JSON.stringify({ screen, round });
    if (socket.current?.readyState === WebSocket.OPEN) socket.current.send(watch.current);
  }, [screen, round]);

  useEffect(() => {
    let over = false;
    let retry: ReturnType<typeof setTimeout>;
    const mine = {};
    const connect = () => {
      const address = new URL(`api/watch?token=${TOKEN}`, location.href);
      address.protocol = address.protocol === 'https:' ? 'wss:' : 'ws:';
      address.hash = '';
      const ws = new WebSocket(address);
      socket.current = ws;
      ws.onopen = () => ws.send(watch.current);
      ws.onmessage = (e: MessageEvent<string>) => {
        const { seq, ...frame } = JSON.parse(e.data) as Omit<Shown<Views[S]>, 'stale'> & { seq: number };
        if (over) return;
        showing.set(mine, seq);
        setShown({ ...frame, stale: false });
      };
      ws.onclose = () => {
        if (over) return;
        setShown((s) => ({ ...s, stale: true }));
        retry = setTimeout(connect, 700);
      };
    };
    connect();
    return () => {
      over = true;
      showing.delete(mine);
      clearTimeout(retry);
      socket.current?.close();
    };
  }, []);

  return shown;
}
