import type { Offer } from '@qbsheet/hub-types';

/** The day from left to right: a box for each pool or bracket, as wide as the rounds it takes. */
export function Drawing({ offer }: { offer: Offer }) {
  const [width, height, gap] = [132, 44, 8];
  const rounds = offer.stages.reduce((n, s) => n + s.rounds, 0);
  const room = width - gap * (offer.stages.length - 1);
  const wide = offer.stages.map((s) => Math.max((room * s.rounds) / rounds, 10));
  const over = wide.reduce((a, b) => a + b, 0) / room;
  return (
    <svg className="plan-drawing" viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
      {offer.stages.map((s, i) => {
        const x = wide.slice(0, i).reduce((a, b) => a + b / over + gap, 0);
        const between = s.groups.length > 6 ? 1.5 : 3;
        const tall = (height - 2 - between * (s.groups.length - 1)) / s.groups.length;
        return s.groups.map((_, g) => (
          <rect
            key={`${i}/${g}`}
            className={i > 0 && g === 0 ? 'title-group' : undefined}
            x={x + 0.75}
            y={1 + g * (tall + between)}
            width={wide[i] / over - 1.5}
            height={tall}
            rx={1.5}
          />
        ));
      })}
    </svg>
  );
}
