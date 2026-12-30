/** Games in this room other than the one being scored. Each is one row; pressing it shows what can be done. */
import { useState } from 'react';
import NativeDialog from '../app/NativeDialog';
import ControlIcon, { type ControlIconName } from '../scorer/ControlIcon';
import RoomScore from './RoomScore';
import { Check } from './Task';

export interface GameRow {
  key: string;
  round: string;
  teams: [string, string];
  points?: [number, number];
  /** What the scorekeeper should know about it. */
  note?: string;
  /** Director has it, and nothing else is left to do. */
  settled?: boolean;
  actions: { label: string; icon: ControlIconName; primary?: boolean; onPress: () => void }[];
}

/** A score stays on the same line as the end of its team's name. */
const words = ({ teams: [a, b], points }: GameRow) =>
  points ? `${a}\u00a0${points[0]}, ${b}\u00a0${points[1]}` : `${a} and ${b}`;

export default function RoomGameList(props: {
  title: string;
  icon: ControlIconName;
  rows: GameRow[];
  /** Folded away until it is wanted. Without this the list always shows. */
  folded?: boolean;
}) {
  const { title, icon, rows, folded } = props;
  const [open, setOpen] = useState('');
  const shown = rows.find((r) => r.key === open);
  if (!rows.length) return null;
  const heading = (
    <h2 className="room-title">
      <ControlIcon name={icon} />
      {title}
    </h2>
  );
  const list = (
    <ul className="room-games">
      {rows.map((row) => {
        const inside = (
          <>
            <span className="room-games-round">{row.round}</span>
            <span>
              {words(row)}
              {row.note && !row.settled && <small>{row.note}</small>}
              {row.settled && <span className="visually-hidden">. {row.note}</span>}
            </span>
            {row.settled && <Check />}
          </>
        );
        return (
          <li key={row.key}>
            {row.actions.length ? (
              <button type="button" aria-haspopup="dialog" onClick={() => setOpen(row.key)}>
                {inside}
                <svg className="room-games-more" viewBox="0 0 16 16" aria-hidden="true">
                  <path d="m6 3 5 5-5 5" />
                </svg>
              </button>
            ) : (
              <div>{inside}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
  return (
    <section className="room-card room-list">
      {folded === undefined ? (
        <>
          {heading}
          {list}
        </>
      ) : (
        <details open={!folded}>
          <summary>{heading}</summary>
          {list}
        </details>
      )}
      {shown && (
        <NativeDialog title={shown.round} onClose={() => setOpen('')} className="room-dialog">
          <RoomScore teams={shown.teams} points={shown.points} settled={shown.settled}>
            {shown.note && (
              <p className="room-line">
                {shown.settled && <Check />}
                <span>{shown.note}</span>
              </p>
            )}
          </RoomScore>
          <div className="room-buttons">
            {shown.actions.map((a) => (
              <button
                key={a.label}
                type="button"
                className={`shell-button room-button${a.primary ? ' is-primary' : ''}`}
                onClick={() => {
                  setOpen('');
                  a.onPress();
                }}
              >
                <ControlIcon name={a.icon} />
                {a.label}
              </button>
            ))}
          </div>
        </NativeDialog>
      )}
    </section>
  );
}
