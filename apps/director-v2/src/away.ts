/**
 * These pages also run on a device somewhere else, for somebody the director gave full access. There they are built
 * with `--mode away` into one script, sent by the hub, and run inside a page of Scorer that holds the connection.
 * See docs/director-v2/SPEC.md, section 6.18.
 */
import { createContext, useContext } from 'react';

/** Known when this is built, so what only the laptop can do is left out of the script. */
export const AWAY = import.meta.env.MODE === 'away';

/** What to call the computer that runs the tournament. */
export const HERE = AWAY ? 'the laptop' : 'this computer';

/** The laptop cannot be reached, so what is shown is old and nothing on it can be used. */
export const Off = createContext(false);
export const useOff = () => useContext(Off);

/** What goes over the port to the page around this one. Must match src/director-link/directing/frame.ts. */
export type ToPage =
  | { t: 'ask'; n: number; route: string; body?: unknown }
  | { t: 'look'; n: number; what: unknown }
  | { t: 'leave' };
export type FromPage =
  | { t: 'answer'; n: number; ok: boolean; body: unknown }
  | { t: 'shown'; n: number; text: string; at: number; kept?: boolean }
  /** Whether the laptop can be reached. */
  | { t: 'there'; there: boolean };

export const port = () => (window as unknown as { qbsheet?: { port: MessagePort } }).qbsheet?.port;
