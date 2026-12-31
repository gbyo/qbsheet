import { Fragment } from 'react';
import type { RoomCard, RoomsView, ScheduleRound, SetupView } from '@qbsheet/hub-types';
import { AfterEachGame } from '../setup/ResultsIn';
import { Code } from '../ui/Code';
import { packetOf, packetsOf } from '../setup/rounds';
import { clock, joinPage, longDate } from '../ui/words';
import { Paper } from './Paper';

interface Props {
  rooms: RoomsView;
  setup: SetupView;
}

/** For the scorekeeper's desk: the code that opens the scoresheet, and this room's games. */
export function DeskCards({ view, rooms, setup }: { view: RoomsView; rooms: RoomCard[]; setup: SetupView }) {
  const asked = Object.values(view.send).some(Boolean);
  return (
    <Paper title={`${view.name} - Desk cards`}>
      {rooms.map((r) => (
        <article key={r.id} className="desk-card">
          <header>
            <h1>{r.name}</h1>
            <p>{view.name}</p>
          </header>
          <div className="desk-code">
            <Code link={r.link} />
            <div>
              <h2>To keep score</h2>
              <ol>
                <li>Point your device’s camera at this code and open the link.</li>
                <li>Check that it says {r.name}. When the director starts a round, press Start.</li>
                {!asked && <li>Submit the result after each game. Then the next one appears.</li>}
              </ol>
              {r.code && (
                <p>
                  No camera? Go to <b>{joinPage(r.link)}</b> and type <b className="typed-code">{r.code}</b>
                </p>
              )}
              {!asked && <p>If the Wi-Fi drops, keep scoring. Your results are sent when it comes back.</p>}
            </div>
          </div>
          {asked && <AfterEachGame send={view.send} />}
          <RoomTable room={r} schedule={setup.schedule} packets />
        </article>
      ))}
    </Paper>
  );
}

/** For outside the door: which room this is and who plays in it. It never carries the scoring code. */
export function DoorSigns({ rooms, setup }: Props) {
  const line = [rooms.name, longDate(setup.details.date)].filter(Boolean).join(' · ');
  return (
    <Paper title={`${rooms.name} - Door signs`}>
      {rooms.rooms
        .filter((r) => !r.closed)
        .map((r) => (
          <article key={r.id} className="door-sign">
            <h1>{r.name}</h1>
            <p>{line}</p>
            <RoomTable room={r} schedule={setup.schedule} />
            <footer>Game in progress? Please wait for a break between questions before coming in.</footer>
          </article>
        ))}
    </Paper>
  );
}

function RoomTable({
  room,
  schedule,
  packets,
}: {
  room: RoomCard;
  schedule: ScheduleRound[];
  packets?: boolean;
}) {
  const timed = schedule.some((s) => s.planned !== null);
  const named = packets && schedule.some((s) => packetsOf(s).length > 0);
  const divided = schedule.some((s) => s.parts.length > 0);
  return (
    <table className="paper-table room-paper">
      <thead>
        <tr>
          <th scope="col" className="round">
            Round
          </th>
          {timed && (
            <th scope="col" className="time">
              Starts
            </th>
          )}
          {divided && (
            <th scope="col" className="division">
              Division
            </th>
          )}
          <th scope="col">Teams</th>
          {named && (
            <th scope="col" className="packet">
              Packet
            </th>
          )}
        </tr>
      </thead>
      <tbody>
        {schedule.map((s) => {
          const game = s.games.find((g) => g.room === room.id);
          return (
            <Fragment key={s.round}>
              <tr className={game ? undefined : 'empty'}>
                <th scope="row">{s.round}</th>
                {timed && <td>{s.planned !== null && clock(s.planned)}</td>}
                {divided && <td>{game?.division?.name}</td>}
                <td>
                  {game ? (
                    <>
                      {game.names[0]} <i>v</i> {game.names[1]}
                    </>
                  ) : (
                    'No game'
                  )}
                </td>
                {named && <td>{game && packetOf(s, game)}</td>}
              </tr>
              {s.then && (
                <tr className="paper-break">
                  <th colSpan={2 + Number(named) + Number(timed) + Number(divided)}>{s.then}</th>
                </tr>
              )}
            </Fragment>
          );
        })}
      </tbody>
    </table>
  );
}
