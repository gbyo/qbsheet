import type { FC } from 'react';
import type { ReportView } from '@qbsheet/hub-types';
import { Awards, AwardSettings } from './Awards';
import { Individuals, PlayerDetail } from './Individuals';
import type { PageId } from './parts';
import { Highlights, Packets, Rounds, Scoreboard } from './Rounds';
import { HeadToHead, Standings } from './Standings';
import { TeamDetail } from './Teams';

export interface ReportPage {
  id: PageId;
  title: string;
  /** Printed upright rather than sideways, for reports that are not one wide table. */
  upright?: boolean;
  /** Always about every game, whichever part of the day the other reports show. */
  whole?: boolean;
  /** What the director can change about it. Shown above it, and never printed or published. */
  Settings?: FC<{ view: ReportView }>;
  Page: FC<{ view: ReportView }>;
  /** Whether there is anything to show yet. */
  has: (view: ReportView) => boolean;
}

const played = (v: ReportView) => v.games.length > 0;
const scored = (v: ReportView) => v.players.length > 0;

/** The six reports every statistics program has, then the ones that only exist here. */
export const PAGES: ReportPage[] = [
  { id: 'standings', title: 'Standings', Page: Standings, has: (v) => v.stages.length > 0 },
  { id: 'individuals', title: 'Individuals', Page: Individuals, has: scored },
  { id: 'scoreboard', title: 'Scoreboard', Page: Scoreboard, has: played, upright: true },
  { id: 'teams', title: 'Team detail', Page: TeamDetail, has: played },
  { id: 'players', title: 'Player detail', Page: PlayerDetail, has: scored, upright: true },
  { id: 'rounds', title: 'Round report', Page: Rounds, has: played },
  { id: 'head-to-head', title: 'Head to head', Page: HeadToHead, has: played },
  { id: 'packets', title: 'Packets', Page: Packets, has: (v) => v.packets.length > 0, upright: true },
  { id: 'highlights', title: 'Highlights', Page: Highlights, has: (v) => v.bests.length > 0 },
  {
    id: 'awards',
    title: 'Awards',
    Page: Awards,
    Settings: AwardSettings,
    has: played,
    upright: true,
    whole: true,
  },
];
