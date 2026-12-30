/** A scoresheet that is filled in with a pen and read by Director. */
import { encode } from 'uqr';
import type { RoomRules } from '@qbsheet/hub-types';
import { EDGE, halfOf, layOut, PAGE, type Bubble, type Layout, type Side } from './layout';

export interface SheetToPrint {
  /** Says which sheet this is. Director remembers the rest. */
  code: string;
  tournament: string;
  room: string;
  round: string | null;
  rules: RoomRules;
  /** Played only to separate two teams that are level. */
  tiebreaker?: boolean;
  /** Which questions to read. */
  packet?: string | null;
  /** `null` for a sheet with no game on it yet. */
  teams: [{ name: string; players: string[] }, { name: string; players: string[] }] | null;
}

const INK = '#000';
/** Light enough that a scanner tells it from a pen. */
const FAINT = '#8a8a8a';
const RING = '#6b6b6b';

export function ScanSheet({ sheet }: { sheet: SheetToPrint }) {
  const { rules, teams } = sheet;
  return layOut({ rules, teams: [teams?.[0].players ?? [], teams?.[1].players ?? []] }).map((layout) => (
    <svg
      key={layout.page}
      className="scan-sheet"
      viewBox={`0 0 ${PAGE.width} ${PAGE.height}`}
      role="img"
      aria-label={[
        `Scoresheet for ${sheet.room}`,
        sheet.round && `round ${sheet.round}`,
        layout.pages > 1 && `page ${layout.page} of ${layout.pages}`,
      ]
        .filter(Boolean)
        .join(', ')}
    >
      {layout.squares.map((s, i) => (
        <rect key={i} x={s.x - s.size / 2} y={s.y - s.size / 2} width={s.size} height={s.size} fill={INK} />
      ))}
      <Top sheet={sheet} layout={layout} />
      <Code layout={layout} text={layout.pages > 1 ? `${sheet.code}-${layout.page}` : sheet.code} />
      <Lines layout={layout} />
      {layout.sides.map((side) => (
        <Team key={side.team} layout={layout} side={side} name={teams?.[side.team].name ?? ''} />
      ))}
      <Help layout={layout} rules={rules} />
      {layout.bubbles.map((b) => (
        <Circle key={b.id} bubble={b} radius={layout.radius} />
      ))}
    </svg>
  ));
}

function Top({ sheet, layout }: { sheet: SheetToPrint; layout: Layout }) {
  const right = PAGE.width - EDGE;
  // Up to the code, with some white beside it.
  const room = PAGE.width / 2 - 11 - 5 - EDGE;
  const { rules, round, tiebreaker } = sheet;
  const what = tiebreaker ? 'Tiebreaker' : round ? `Round ${round}` : 'Round';
  const blank = !tiebreaker && !round;
  const size = Math.min(7, room / ((what.length + (blank ? 5 : 0) + 2 + sheet.room.length) * 0.53));
  const about = [
    sheet.tournament,
    tiebreaker && round && `Round ${round}`,
    !tiebreaker && sheet.packet && `Packet: ${sheet.packet}`,
  ]
    .filter(Boolean)
    .join('  ·  ');
  // Untimed, only a game that was cut short needs this. Then its empty rows were never read.
  const read = tiebreaker
    ? 'Tossups read'
    : rules.timed
      ? 'Tossups read before overtime'
      : 'If it ended early, tossups read';
  return (
    <>
      <text x={EDGE} y={5} className="small" {...squeeze(about, room, 1.35)}>
        {about}
      </text>
      <text x={EDGE} y={15} className="title" style={{ fontSize: `${size}px` }}>
        {what}
        <tspan dx={size * (blank ? 2.6 : 0.8)}>{sheet.room}</tspan>
      </text>
      {blank && <path d={`M${EDGE + size * 3.05} 15.8h${size * 1.9}`} stroke={INK} strokeWidth={0.25} />}
      {layout.pages > 1 && (
        <text x={EDGE} y={21} className="label">
          Page {layout.page} of {layout.pages}
        </text>
      )}
      {['Moderator', 'Scorekeeper', ...(layout.starters === null ? [] : [read])].map((who, i) => (
        <g key={who}>
          <text x={114} y={5 + i * 7.8} className="label">
            {who}
          </text>
          <path
            d={`M${i < 2 ? 134 : 162} ${5.5 + i * 7.8}H${i < 2 ? right : 176}`}
            stroke={INK}
            strokeWidth={0.25}
          />
        </g>
      ))}
    </>
  );
}
function Code({ layout, text }: { layout: Layout; text: string }) {
  const { x, y, width } = layout.code;
  const { data, size } = encode(text, { ecc: 'Q', border: 0 });
  const one = width / size;
  const dark = data.flatMap((row, r) =>
    row.map((on, c) => (on ? `M${x + c * one} ${y + r * one}h${one}v${one}h${-one}z` : '')),
  );
  return <path d={dark.join('')} fill={INK} shapeRendering="crispEdges" />;
}

/** Thin lines to follow from a player to the points, and a thicker one after every fifth tossup. */
function Lines({ layout }: { layout: Layout }) {
  const { rows, rowHeight, sides, subs, numbers } = layout;
  const end = sides[sides.length - 1];
  const from = Math.min(sides[0].x, numbers - 3.5);
  const to = end.x + end.width;
  const first = rows.findIndex((r) => r.overtime);
  return (
    <>
      <path
        d={
          `M${from} ${layout.headings + 1.5}H${to}` +
          (first < 0 ? '' : `M${from} ${rows[first].y - 1.5 * rowHeight}H${to}`)
        }
        stroke={INK}
        strokeWidth={0.5}
      />
      {subs
        .filter((s) => s.label)
        .map((s) => (
          <g key={s.label}>
            <path
              d={`M${from} ${s.y - rowHeight / 2}H${to}M${from} ${s.y + rowHeight / 2}H${to}`}
              stroke={INK}
              strokeWidth={0.25}
            />
            <text x={numbers} y={s.y + 1} className="label" textAnchor="middle">
              {s.label}
            </text>
          </g>
        ))}
      {rows.map((r, i) => {
        const last = i === rows.length - 1 || i === first - 1;
        return (
          <g key={i}>
            <path
              d={`M${from} ${r.y + rowHeight / 2}H${to}`}
              stroke={last || r.fifth ? INK : '#bbb'}
              strokeWidth={last ? 0.5 : r.fifth ? 0.25 : 0.12}
            />
            <text
              x={numbers}
              y={r.y + (r.overtime ? 0.9 : 1.25)}
              className={r.overtime ? 'small' : 'number'}
              textAnchor="middle"
            >
              {r.label}
            </text>
          </g>
        );
      })}
    </>
  );
}

function Team({ layout, side, name }: { layout: Layout; side: Side; name: string }) {
  const { names, headings, starters, subs, rowHeight, rows, radius } = layout;
  const seat = side.seats[1].x - side.seats[0].x;
  const heading = (at: [number, number] | number, text: string) => (
    <text x={typeof at === 'number' ? at : at[1]} y={headings} className="label" textAnchor="middle">
      {text}
    </text>
  );
  const middle = side.final ? side.final.y + side.final.height / 2 + 1.1 : 0;
  return (
    <>
      <text x={side.x} y={29.5} className="team" {...squeeze(name, side.width, 2.75)}>
        {name}
      </text>
      {!name && (
        <text x={side.x} y={29.5} className="label">
          Team
        </text>
      )}
      <path d={`M${side.x} 31.2h${side.width}`} stroke={INK} strokeWidth={0.5} />
      {side.seats.map((s, i) => (
        <g key={i}>
          {!s.name && (
            <rect
              x={s.x - seat / 2 + 0.35}
              y={names.top}
              width={seat - 0.7}
              height={names.bottom - names.top}
              rx={0.8}
              fill="none"
              stroke={FAINT}
              strokeWidth={0.2}
            />
          )}
          {s.name && (
            <Name x={s.x} bottom={names.bottom} room={names.bottom - names.top} wide={seat} name={s.name} />
          )}
        </g>
      ))}
      {starters !== null && (
        <>
          <text x={side.help.x} y={starters + 0.95} className="help">
            Starters
          </text>
          <text x={side.x + side.width - 6.2} y={starters + 0.95} className="help" textAnchor="end">
            Team did not show
          </text>
        </>
      )}
      {subs.map((line, i) => (
        <g key={i}>
          <text x={side.help.x} y={line.y + 0.95} className="help">
            {line.says}
          </text>
          {line.before === null && (
            <rect
              x={side.help.x + 2 + line.says.length * 1.2}
              y={line.y - 2.2}
              width={9}
              height={4.7}
              rx={0.6}
              fill="none"
              stroke={INK}
              strokeWidth={0.25}
            />
          )}
        </g>
      ))}
      {heading(side.players, 'Player')}
      {heading(side.points, 'Points')}
      {side.bonus && heading(side.bonus, 'Bonus')}
      {heading(side.score.x + side.score.width / 2, 'Score')}
      {[rows.filter((r) => !r.overtime), rows.filter((r) => r.overtime)]
        .filter((part) => part.length)
        .map((part, i) => {
          const { writtenBonus: box, score } = side;
          const across = [score.x, ...(box && part[0].y < box.y + box.height ? [box.x] : [])];
          const down = `${part[0].y - rowHeight / 2}V${part[part.length - 1].y + rowHeight / 2}`;
          return (
            <path key={i} d={across.map((x) => `M${x} ${down}`).join('')} stroke="#bbb" strokeWidth={0.12} />
          );
        })}
      {[
        ...(side.final ? [{ at: side.final, text: 'Final score', label: 17 }] : []),
        ...(side.lightning ? [{ at: side.lightning, text: 'Lightning', label: 14 }] : []),
      ].map(({ at, text, label }) => (
        <g key={text}>
          <text x={at.x} y={middle} className="label">
            {text}
          </text>
          <rect
            x={at.x + label}
            y={at.y}
            width={at.width - label}
            height={at.height}
            rx={0.8}
            fill="none"
            stroke={INK}
            strokeWidth={0.4}
          />
        </g>
      ))}
      {side.final ? (
        ['Protest or', 'problem'].map((text, i) => (
          <text
            key={text}
            x={side.x + side.width - 2.6 - radius - 1.4}
            y={middle - 1.7 + i * 3.4}
            className="label"
            textAnchor="end"
          >
            {text}
          </text>
        ))
      ) : side === layout.sides[layout.sides.length - 1] ? (
        <text x={side.x + side.width} y={PAGE.height - 10} className="label" textAnchor="end">
          Continues on page {layout.page + (layout.sides.length % 2) + 1}
        </text>
      ) : null}
    </>
  );
}

/** How to fill it in, in the space beside the names. */
function Help({ layout, rules }: { layout: Layout; rules: RoomRules }) {
  const half = halfOf(rules);
  const steps = [
    {
      title: 'Every tossup',
      lines: [
        rules.bonuses ? 'Fill in the player, points and bonus.' : 'Fill in the player and points.',
        ...(rules.bouncebacks ? ['Bouncebacks go on your own row.'] : []),
        'Nobody got it? Leave the row empty.',
        'Wrong circle? Cross it out and fill another.',
        'Question replaced? Use the same row.',
      ],
    },
    {
      title: 'Players',
      lines: [
        'Fill in who starts.',
        'For a sub, fill in who goes out and who',
        half === null ? 'comes in.' : 'comes in. At halftime, use the Half line.',
        'Not listed? Write them in a blank box.',
        'Protest or problem? Write it on the back.',
      ],
    },
  ];
  const places = layout.sides.map((s) => s.help);
  // One team to a page has room for both, or takes turns if it does not.
  const single = places.length === 1;
  const wide = single && places[0].width > 98;
  const shown = !single || wide ? steps : [steps[(layout.page - 1) % 2]];
  return (
    <>
      {shown.map(({ title, lines }, i) => {
        const { y } = places[0];
        const x = wide ? places[0].x + i * 52 : places[i].x;
        return (
          <g key={title}>
            <text x={x} y={y + 2.4} className="label">
              {title}
            </text>
            {lines.map((line, n) => (
              <text key={line} x={x} y={y + 6.4 + n * 3.7} className="help">
                {line}
              </text>
            ))}
          </g>
        );
      })}
    </>
  );
}

/** Up the column, on two lines if it is long. */
function Name({
  x,
  bottom,
  room,
  wide,
  name,
}: {
  x: number;
  bottom: number;
  room: number;
  wide: number;
  name: string;
}) {
  const lines = name.length > 17 ? halves(name) : [name];
  const longest = Math.max(...lines.map((l) => l.length));
  const size = Math.min(lines.length > 1 ? wide * 0.43 : 3.1, (room / longest) * 1.75);
  return (
    <g transform={`translate(${x} ${bottom}) rotate(-90)`} style={{ fontSize: `${size}px` }}>
      {lines.map((line, i) => (
        <text key={i} y={size * 0.35 + (i - (lines.length - 1) / 2) * size * 1.02}>
          {line}
        </text>
      ))}
    </g>
  );
}
function halves(name: string): string[] {
  const spaces = [...name.matchAll(/\s+/g)].map((m) => m.index);
  if (!spaces.length) return [name];
  const at = spaces.reduce((a, b) => (Math.abs(b - name.length / 2) < Math.abs(a - name.length / 2) ? b : a));
  return [name.slice(0, at), name.slice(at).trim()];
}
/** A long name is drawn narrower rather than run into the next team. */
const squeeze = (text: string, room: number, each: number) =>
  text.length * each > room ? { textLength: room, lengthAdjust: 'spacingAndGlyphs' as const } : {};

function Circle({ bubble: { x, y, label }, radius }: { bubble: Bubble; radius: number }) {
  if (!label) return <circle cx={x} cy={y} r={radius} fill="none" stroke={RING} strokeWidth={0.22} />;
  const size = radius * Math.min(1.12, [1.12, 0.98, 0.98, 0.78, 0.62][Math.min(label.length, 5) - 1]);
  return (
    <>
      <circle cx={x} cy={y} r={radius} fill="none" stroke={RING} strokeWidth={0.22} />
      <text x={x} y={y + size * 0.35} textAnchor="middle" fill={FAINT} style={{ fontSize: `${size}px` }}>
        {label}
      </text>
    </>
  );
}
