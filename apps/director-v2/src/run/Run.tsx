import { useState } from 'react';
import { Button } from '@qbsheet/ui';
import { useView } from '../hub';
import { PageHead } from '../ui/PageHead';
import { Backup } from './Backup';
import { DayStrip } from './DayStrip';
import { GameSheet } from './GameSheet';
import { Games } from './Games';
import { NeedsYou } from './NeedsYou';
import { Decision, RunHead } from './Next';

interface RunProps {
  onSetup: () => void;
  onRoom: (room: number) => void;
  onStandings: () => void;
}

/** The whole day from one screen: where we are, what needs a person, and what to do next. */
export function Run({ onSetup, onRoom, onStandings }: RunProps) {
  const [round, setRound] = useState<number | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const { view, copied } = useView('run', round);
  if (!view) return null;
  if (view.day.length === 0) {
    return (
      <main className="run">
        <PageHead
          title="No schedule yet"
          actions={
            <Button variant="primary" onPress={onSetup}>
              Go to Setup
            </Button>
          }
        >
          Add your teams and choose a format, then run the day from here.
        </PageHead>
        {/* A schedule can be cleared while rooms are still finishing games from it. */}
        <NeedsYou view={view} />
      </main>
    );
  }
  const now = view.round;
  const game = now?.games.find((g) => g.id === open);
  return (
    <main className="run">
      <DayStrip day={view.day} shown={now?.round ?? null} onShow={setRound} />
      <RunHead view={view} current={view.current} onShow={setRound} onStandings={onStandings} />
      <NeedsYou view={view} />
      {view.next && <Decision step={view.next} />}
      {now && (
        <Games
          games={now.games}
          byes={now.byes}
          started={now.state === 'playing' || now.state === 'done'}
          onOpen={setOpen}
        />
      )}
      <Backup name={view.name} at={copied} />
      {game && now && (
        <GameSheet key={game.id} game={game} round={now} onRoom={onRoom} onClose={() => setOpen(null)} />
      )}
    </main>
  );
}
