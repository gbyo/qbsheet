/** What a round is called when its divisions are not all at the same stage, or read different packets. */
import type { RoundPart } from '@qbsheet/hub-types';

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
