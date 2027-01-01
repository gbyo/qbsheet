import type { ReactNode } from 'react';

/** Both teams and their points, with what is known about the result attached underneath. */
export default function RoomScore(props: {
  /** Above the teams: which game this is. */
  title?: ReactNode;
  teams: [string, string];
  points?: [number, number];
  /** Director has it. */
  settled?: boolean;
  /** Where the result is, and what can be done about that. */
  children?: ReactNode;
}) {
  const { title, teams, points, settled, children } = props;
  return (
    <div className="room-card room-score">
      {title}
      <dl>
        {teams.map((name, i) => (
          <div key={i} className={points && points[i] > points[1 - i] ? 'is-ahead' : undefined}>
            <dt>{name}</dt>
            {points && <dd>{points[i]}</dd>}
          </div>
        ))}
      </dl>
      {children && <div className={`room-score-foot${settled ? ' is-settled' : ''}`}>{children}</div>}
    </div>
  );
}
