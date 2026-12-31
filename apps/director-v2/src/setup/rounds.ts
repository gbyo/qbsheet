/** What a round is called when its divisions are not all at the same stage, or read different packets. */
import type { RoundPart, ScheduleGame } from '@qbsheet/hub-types';

interface Round {
  stage: string;
  packet: string | null;
  parts: RoundPart[];
}

/** "Playoffs", or "Varsity: Playoffs, JV: Prelims". Empty when nothing is named. */
export const stageOf = ({ stage, parts }: Pick<Round, 'stage' | 'parts'>) =>
  stage ||
  parts
    .filter((p) => p.stage)
    .map((p) => `${p.division.name}: ${p.stage}`)
    .join(', ');

/** "Packet 3", or a line for each division. */
export const packetsOf = ({ packet, parts }: Pick<Round, 'packet' | 'parts'>) =>
  packet ? [packet] : parts.filter((p) => p.packet).map((p) => `${p.division.name}: ${p.packet}`);

/** Who sits out, each with its division when there are some and the name does not say. */
export const byesOf = ({ byes, parts }: { byes: string[]; parts: RoundPart[] }) =>
  parts.length
    ? parts.flatMap((p) => p.byes.map((b) => (b.includes(p.division.name) ? b : `${b} (${p.division.name})`)))
    : byes;

/** What one game of the round reads. */
export const packetOf = (
  { packet, parts }: Pick<Round, 'packet' | 'parts'>,
  game: { division: ScheduleGame['division']; packet?: string | null; reading?: ScheduleGame['reading'] },
) =>
  game.packet ??
  game.reading?.packet ??
  (parts.find((p) => p.division.id === game.division?.id)?.packet || packet || '');
