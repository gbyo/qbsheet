import { useState } from 'react';
import { Button } from '@qbsheet/ui';
import { AWAY } from '../away';
import { useView } from '../hub';
import type { DeskPage } from '../desk/pages';
import { MailboxDown } from '../setup/Services';
import { PageHead } from '../ui/PageHead';
import { Backup } from './Backup';
import { Before } from './Before';
import { DayStrip } from './DayStrip';
import { Finished } from './Finished';
import { GameSheet } from './GameSheet';
import { Games } from './Games';
import { LastMessage, Messages } from './Messages';
import { NeedsYou } from './NeedsYou';
import { Decision, RunHead } from './Next';
import { PacketSheet } from './PacketSheet';
import { Protests } from './Protests';
import { expected } from './times';
import { useNow } from '../ui/useNow';

interface RunProps {
  onSetup: () => void;
  onRoom: (room: number) => void;
  onStandings: () => void;
  onDesk: (page: DeskPage) => void;
}

/** The whole day from one screen: where we are, what needs a person, and what to do next. */
export function Run({ onSetup, onRoom, onStandings, onDesk }: RunProps) {
  const [round, setRound] = useState<number | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  /** The game whose packet is being changed. */
  const [packet, setPacket] = useState<number | null>(null);
  /** The game whose score is being changed because of a protest. */
  const [settling, setSettling] = useState<number | null>(null);
  const [telling, setTelling] = useState(false);
  const time = useNow();
  const { view, copied, second } = useView('run', round);
  const { view: rooms } = useView('rooms');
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
  const times = expected(view.day, view.each, time);
  const byHand = new Map(
    rooms?.rooms.flatMap(({ id, way }) => (way === 'qbsheet' ? [] : [[id, way] as const])),
  );
  const game = now?.games.find((g) => g.id === open);
  return (
    <main className="run">
      <DayStrip day={view.day} shown={now?.round ?? null} times={times} onShow={setRound} />
      <RunHead
        view={view}
        times={times}
        byHand={byHand}
        current={view.current}
        onShow={setRound}
        onMessage={
          rooms && ((!AWAY && rooms.live.status !== 'off') || rooms.rooms.some((r) => r.way === 'qbsheet'))
            ? () => setTelling(true)
            : undefined
        }
      />
      {!AWAY && <MailboxDown view={rooms} />}
      {view.finished && <Finished live={rooms?.live} onStandings={onStandings} />}
      <NeedsYou view={view} onPacket={setPacket} />
      <LastMessage messages={view.messages} onOpen={() => setTelling(true)} />
      <Protests
        protests={view.protests}
        onChange={(p) => {
          setRound(p.round);
          setSettling(p.game);
          setOpen(p.game);
        }}
      />
      {view.before && <Before {...view.before} onDesk={onDesk} />}
      {view.decisions.map((d) => (
        <Decision key={d.division?.id} {...d} waiting={view.next?.kind !== 'start-round'} />
      ))}
      {now && (
        <Games
          round={now}
          byHand={byHand}
          started={now.state === 'playing' || now.state === 'done'}
          onOpen={setOpen}
        />
      )}
      {!AWAY && (
        <Backup
          name={view.name}
          at={copied}
          second={second}
          said={view.notices.includes(second?.trouble ?? '')}
        />
      )}
      {game && now && (
        <GameSheet
          key={game.id}
          game={game}
          round={now}
          settling={settling === game.id}
          onRoom={onRoom}
          onPacket={() => {
            setOpen(null);
            setPacket(game.id);
          }}
          onClose={() => {
            setOpen(null);
            setSettling(null);
          }}
        />
      )}
      {telling && rooms && (
        <Messages
          rooms={rooms.rooms.filter((r) => r.way === 'qbsheet' && !r.closed)}
          live={rooms.live}
          messages={view.messages}
          onClose={() => setTelling(false)}
        />
      )}
      {packet !== null && <PacketSheet id={packet} onClose={() => setPacket(null)} />}
    </main>
  );
}
