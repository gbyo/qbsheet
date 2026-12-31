/** Final scores from rooms that keep score on paper. */
import { useState, type FormEvent } from 'react';
import type { StaffGame, StaffState } from '@qbsheet/hub-types';
import ControlIcon from '../../scorer/ControlIcon';
import type { Act } from './StaffPage';

export default function PaperJob({ staff, act }: { staff: StaffState; act: Act }) {
  if (!staff.paper.length) {
    return (
      <p className="room-card">
        No scores to type. Games appear here when their round starts, for rooms that keep score on paper.
      </p>
    );
  }
  return staff.paper.map((g) => <Game key={g.id} game={g} act={act} />);
}

const SCORE = /^-?\d{1,4}$/;

function Game({ game, act }: { game: StaffGame; act: Act }) {
  const [points, setPoints] = useState(['', '']);
  const ready = points.every((p) => SCORE.test(p.trim()) && Number(p) % 5 === 0);
  const odd = points.some((p) => SCORE.test(p.trim()) && Number(p) % 5 !== 0);
  const save = (e: FormEvent) => {
    e.preventDefault();
    if (ready) void act({ do: 'score', game: game.id, points: [Number(points[0]), Number(points[1])] });
  };
  return (
    <form
      className="room-card staff-paper"
      aria-label={`Round ${game.round}, ${game.room_name}`}
      onSubmit={save}
    >
      <h3>
        {game.room_name}
        <small>Round {game.round}</small>
      </h3>
      {game.teams.map((team, i) => (
        <label key={i}>
          <span>{team}</span>
          <input
            className="shell-input"
            inputMode="numeric"
            autoComplete="off"
            maxLength={5}
            value={points[i]}
            onChange={(e) => setPoints(points.map((p, j) => (j === i ? e.target.value : p)))}
          />
        </label>
      ))}
      {odd && <p className="room-problem">Scores end in 0 or 5.</p>}
      <button type="submit" className="shell-button room-button is-primary" disabled={!ready}>
        <ControlIcon name="check" />
        Save score
      </button>
    </form>
  );
}
