import type { RoundView, RunGame, Way } from '@qbsheet/hub-types';
import { Icon, type IconName } from '../ui/Icon';
import { useNow } from '../ui/useNow';
import { ago, count, list, points } from '../ui/words';

const ICONS: Record<RunGame['state'], IconName> = {
  undecided: 'waiting',
  waiting: 'waiting',
  playing: 'playing',
  'no-contact': 'quiet',
  'needs-you': 'alert',
  again: 'waiting',
  final: 'check',
  off: 'off',
};

/** The rooms that do not keep score with QBSheet, so nothing arrives from them by itself. */
export type ByHand = ReadonlyMap<number, Way>;

/** The games of a round, under the name of each division when there are some. */
export function Games({ round, ...rest }: { round: RoundView } & Omit<RowsProps, 'games' | 'byes'>) {
  if (!round.parts.length) return <Rows games={round.games} byes={round.byes} {...rest} />;
  return round.parts.map((p) => (
    <section key={p.division.id} className="round-part" aria-label={p.division.name}>
      <h2>
        {p.division.name}{' '}
        <small>{[!round.stage && p.stage, !round.packet && p.packet].filter(Boolean).join(', ')}</small>
      </h2>
      <Rows games={round.games.filter((g) => g.division?.id === p.division.id)} byes={p.byes} {...rest} />
    </section>
  ));
}

interface RowsProps {
  games: RunGame[];
  byHand: ByHand;
  byes: string[];
  started: boolean;
  onOpen: (id: number) => void;
}

/** One line per room, always in room order so each stays where you last saw it. */
function Rows({ games, byHand, byes, started, onOpen }: RowsProps) {
  const now = useNow();
  const mixed = new Set(games.map((g) => g.group)).size > 1;
  return (
    <ul className={games.length > 8 ? 'games two' : 'games'}>
      {games.map((g) => (
        <li key={g.id}>
          <button
            type="button"
            className={`game ${g.state}${g.behind ? ' behind' : ''}${g.protested ? ' protested' : ''}`}
            onClick={() => onOpen(g.id)}
            disabled={g.state === 'undecided'}
          >
            <span className="game-room">
              {g.room_name}
              {mixed && <small>{g.group}</small>}
              {g.moderator && <small>{g.moderator}</small>}
            </span>
            <span className="game-teams">
              {g.names.map((n, i) => (
                <span key={i} className={g.winner === i ? 'side won' : 'side'}>
                  <span>{n}</span>
                  <b>{g.forfeit ? (g.winner === i ? 'W' : 'F') : g.points && points(g.points[i])}</b>
                </span>
              ))}
            </span>
            <span className="game-state">
              <Icon name={g.protested && g.state === 'final' ? 'flag' : ICONS[g.state]} />
              <span>
                {status(g, byHand)}
                <small>{detail(g, now, started)}</small>
              </span>
            </span>
            <span className="row-action">
              {g.state === 'undecided'
                ? ''
                : g.state === 'final' || g.state === 'off'
                  ? 'Edit'
                  : 'Enter score'}
            </span>
          </button>
        </li>
      ))}
      {byes.length > 0 && (
        <li className="byes">
          <span>Bye</span>
          <span>{list(byes)}</span>
        </li>
      )}
    </ul>
  );
}

function status(g: RunGame, byHand: ByHand) {
  switch (g.state) {
    case 'undecided':
      return 'Teams not decided';
    case 'waiting':
      if (g.device) return 'Ready';
      return { qbsheet: 'No device', paper: 'On paper', app: 'In another app' }[
        byHand.get(g.room ?? -1) ?? 'qbsheet'
      ];
    case 'playing':
      if (!g.question) return 'Playing';
      if (g.tossups === null) return `${count(g.question, 'tossup')} played`;
      return g.question > g.tossups ? 'Overtime' : `${g.question} of ${g.tossups} tossups`;
    case 'no-contact':
      return 'Lost connection';
    case 'needs-you':
      return 'Needs you';
    case 'again':
      return 'Needs a new score';
    case 'final':
      if (g.protested) return 'Protest open';
      return g.forfeit ? 'Forfeit' : 'Final';
    case 'off':
      return 'Not played';
  }
}

function detail(g: RunGame, now: number, started: boolean) {
  if (g.state === 'no-contact') return g.last_heard ? `${ago(g.last_heard, now)} ago` : '';
  if (g.state === 'final' && g.protested) return 'Counted for now';
  if (g.state === 'final' && g.typed) return 'Typed by you';
  if (g.state === 'waiting' && g.device) return started ? 'Has not started' : 'Connected';
  if (g.state === 'playing' && g.behind) return `${count(g.behind, 'tossup')} behind the other rooms`;
  if (g.packet) return g.packet;
  return '';
}
