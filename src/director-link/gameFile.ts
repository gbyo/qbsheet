/** A game as a file the director can import, holding its whole log as well as the ordinary QBJ. */
import { asCodes, asText, SECTION, type RoomLink } from '@qbsheet/link-client';
import type { IGameDefinition } from '../game/GameDefinition';
import { isActive, type IStoredGameRecord } from '../game/GameStore';
import { portableQbjDocument } from '../game/PortableQbj';
import { qbjFileContents, qbjFileName } from '../integrations/file/QbjDownload';
import { buildResultDocument } from '../qbj/QbjResult';
import deriveGame from '../scoring/deriveGame';
import { directorGameOf } from './directorGame';

export interface GameFile {
  name: string;
  text: string;
  room: string;
  round: number;
  /** The same game to paste somewhere. Null if this device has no log of it, or it is too long to paste. */
  copy: string | null;
  /** The same game as codes to scan. Null for the same reasons. */
  codes: string[] | null;
}
/** A cell in Google Sheets holds 50,000 characters, and a form's answers end up in one. */
const MOST_LETTERS = 45_000;

export async function gameFile(
  link: Pick<RoomLink, 'pack' | 'tournamentId'>,
  record: IStoredGameRecord,
): Promise<GameFile> {
  const definition = record.package as IGameDefinition;
  const { round, room, tournament, left, right, scorekeeperFormat: format } = definition;
  const game = deriveGame(format, record.setup, record.events);
  // Who was in the room: as the finished result has it, or else who the director put there.
  const said = (record.finalQbj ?? {}) as { moderator?: string; scorekeeper?: string };
  const meta = {
    round: round.number,
    location: room?.name,
    moderator: said.moderator ?? definition.officials?.moderator ?? undefined,
    scorekeeper: said.scorekeeper ?? definition.officials?.scorekeeper ?? undefined,
  };
  const document = portableQbjDocument(buildResultDocument({ definition, format, game, meta }));
  const mine = directorGameOf(definition);
  const labels = {
    tournamentName: tournament.name,
    room: room?.name ?? '',
    round: round.number,
    teams: [left.name, right.name] as [string, string],
  };
  const ours = mine && mine.tournament === link.tournamentId ? mine.game : null;
  const packed = ours === null ? null : await link.pack(ours, labels, document);
  const alone = packed && ours !== null ? await link.pack(ours, labels) : null;
  const copy = alone && asText(alone, `${left.name} ${game.left.points}, ${right.name} ${game.right.points}`);
  const name = qbjFileName(definition);
  return {
    name: isActive(record) ? name.replace(/\.qbj$/, '_not-finished.qbj') : name,
    text: qbjFileContents(packed ? { ...document, [SECTION]: packed } : document),
    room: labels.room,
    round: labels.round,
    copy: copy && copy.length <= MOST_LETTERS ? copy : null,
    codes: alone && asCodes(alone),
  };
}

/** How this browser can hand a file to another app, or null if it can only save one. */
export function shareable(file: GameFile): File | null {
  if (typeof navigator === 'undefined' || !navigator.canShare) return null;
  // Chrome and Edge share only a few kinds of file, and a text file is one. Director reads either.
  const asText = /Chrome\//.test(navigator.userAgent);
  const made = asText
    ? new File([file.text], `${file.name}.txt`, { type: 'text/plain' })
    : new File([file.text], file.name, { type: 'application/json' });
  return navigator.canShare({ files: [made] }) ? made : null;
}
