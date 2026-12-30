/** What the director asks to be done with a finished result, and how much of it this device has done. */
import type { SendTo } from '@qbsheet/hub-types';
import type { IFileSent, IStoredGameRecord } from '../game/GameStore';

export type WayBack = NonNullable<IFileSent['to']>[number];
/** `code` and `file` always work, whatever the director asked for. */
export type SendBy = WayBack | 'code' | 'file';
const WAYS: WayBack[] = ['form', 'email', 'folder'];
export const WAY_NAMES: Record<WayBack, string> = {
  form: 'Google Form',
  email: 'Email',
  folder: 'Shared folder',
};

/** A result that was fixed after it was sent has to be sent again. */
export function sentSince(record: IStoredGameRecord): IFileSent | undefined {
  const { fileSent, completedAt } = record;
  return fileSent && (!completedAt || fileSent.at >= completedAt) ? fileSent : undefined;
}

/** What has to be done after every game, and has not been for this one. */
export function stillToDo(send: SendTo | undefined, record: IStoredGameRecord, alone = false) {
  const done = sentSince(record)?.to ?? [];
  return everyGame(send, alone).filter((w) => !done.includes(w));
}
/**
 * `alone` is a device that only has a room link. Nothing sends itself from there, so one of the ways that are
 * usually spare has to be used.
 */
export const everyGame = (send?: SendTo, alone = false) => {
  const always = WAYS.filter((w) => send?.[w]?.always === true);
  return alone && !always.length ? ifMissing(send).slice(0, 1) : always;
};
/** Any one of these will do, and only while Director does not have the result. */
export const ifMissing = (send?: SendTo) => WAYS.filter((w) => send?.[w]?.always === false);

/** What to store after a game went out one way, keeping the ways it already went. */
export function nowSent(record: IStoredGameRecord, how: IFileSent['how'], to?: WayBack): IFileSent {
  const before = sentSince(record)?.to ?? [];
  return { how, at: new Date().toISOString(), to: [...new Set([...before, ...(to ? [to] : [])])] };
}
