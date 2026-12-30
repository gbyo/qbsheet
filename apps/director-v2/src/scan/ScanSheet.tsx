/** A scoresheet that is filled in with a pen and read by Director. */
import { encode } from 'uqr';
import type { RoomRules } from '@qbsheet/hub-types';
import { EDGE, layOut, PAGE, type Bubble, type Layout, type Side } from './layout';

export interface SheetToPrint {
  /** Says which sheet this is. Director remembers the rest. */
  code: string;
  tournament: string;
  room: string;
  round: string | null;
  rules: RoomRules;
  /** `null` for a sheet with no game on it yet. */
  teams: [{ name: string; players: string[] }, { name: string; players: string[] }] | null;
}

const INK = '#000';
/** Light enough that a scanner tells it from a pen. */
const FAINT = '#8a8a8a';
const RING = '#6b6b6b';

export function ScanSheet({ sheet }: { sheet: SheetToPrint }) {
  const { rules, teams } = sheet;
  const layout = layOut({ rules, teams: [teams?.[0].players ?? [], teams?.[1].players ?? []] });
  if (!layout) return null;
  return (
    <svg
      className="scan-sheet"
      viewBox={`0 0 ${PAGE.width} ${PAGE.height}`}
      role="img"
      aria-label={`Scoresheet for ${sheet.room}${sheet.round ? `, round ${sheet.round}` : ''}`}
    >
      {layout.squares.map((s, i) => (
        <rect key={i} x={s.x - s.size / 2} y={s.y - s.size / 2} width={s.size} height={s.size} fill={INK} />
      ))}
      <Top sheet={sheet} />
      <Code layout={layout} text={sheet.code} />
      <Lines layout={layout} />
      {layout.sides.map((side, i) => (
        <Team key={i} layout={layout} side={side} name={teams?.[i].name ?? ''} />
      ))}
      <Help layout={layout} rules={rules} />
      {layout.bubbles.map((b) => (
        <Circle key={b.id} bubble={b} radius={layout.radius} />
      ))}
    </svg>
  );
}

function Top({ sheet }: { sheet: SheetToPrint }) {
  const right = PAGE.width - EDGE;
  // Up to the code, with some white beside it.
  const room = PAGE.width / 2 - 11 - 5 - EDGE;
  const said = sheet.round ? `Round ${sheet.round}  ${sheet.room}` : `Round ____  ${sheet.room}`;
  const size = Math.min(7, room / (said.length * 0.53));
  // Against the clock, an empty row can be a tossup nobody got or one that was never read.
  const lines = ['Moderator', 'Scorekeeper', ...(sheet.rules.timed ? ['Tossups read'] : [])];
  const [first, apart] = lines.length > 2 ? [5, 7.8] : [7.5, 9.5];
  return (
    <>
      <text x={EDGE} y={5} className="small" {...squeeze(sheet.tournament, room, 1.35)}>
        {sheet.tournament}
      </text>
      <text x={EDGE} y={15} className="title" style={{ fontSize: `${size}px` }}>
        {sheet.round ? `Round ${sheet.round}` : 'Round'}
        <tspan dx={size * (sheet.round ? 0.8 : 2.6)}>{sheet.room}</tspan>
      </text>
      {!sheet.round && (
        <path d={`M${EDGE + size * 3.05} 15.8h${size * 1.9}`} stroke={INK} strokeWidth={0.25} />
      )}
      {lines.map((who, i) => (
        <g key={who}>
          <text x={114} y={first + i * apart} className="label">
            {who}
          </text>
          <path
            d={`M134 ${first + 0.5 + i * apart}H${who === 'Tossups read' ? 150 : right}`}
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
  const { rows, rowHeight, sides, subs } = layout;
  const from = sides[0].x;
  const to = sides[1].x + sides[1].width;
  const first = rows.findIndex((r) => r.overtime);
  return (
    <>
      <path
        d={`M${from} ${rows[0].y - rowHeight / 2}H${to}M${from} ${rows[first].y - 1.5 * rowHeight}H${to}`}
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
            <text x={PAGE.width / 2} y={s.y + 1} className="label" textAnchor="middle">
              {s.label}
            </text>
          </g>
        ))}
      {rows.map((r, i) => {
        const last = i === rows.length - 1 || i === first - 1;
        const fifth = !r.overtime && (i + 1) % 5 === 0;
        return (
          <g key={i}>
            <path
              d={`M${from} ${r.y + rowHeight / 2}H${to}`}
              stroke={last || fifth ? INK : '#bbb'}
              strokeWidth={last ? 0.5 : fifth ? 0.25 : 0.12}
            />
            <text
              x={PAGE.width / 2}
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
  const middle = side.final.y + side.final.height / 2 + 1.1;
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
      <text x={side.help.x} y={starters + 0.95} className="help">
        Starters
      </text>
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
      {[rows.filter((r) => !r.overtime), rows.filter((r) => r.overtime)].map((part, i) => (
        <path
          key={i}
          d={`M${side.score.x} ${part[0].y - rowHeight / 2}V${part[part.length - 1].y + rowHeight / 2}`}
          stroke="#bbb"
          strokeWidth={0.12}
        />
      ))}
      {[
        { at: side.final, text: 'Final score', label: 17 },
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
      <text x={side.x + side.width - 2.6 - radius - 1.4} y={middle} className="label" textAnchor="end">
        Protest
      </text>
    </>
  );
}

/** How to fill it in, in the space beside the names. */
function Help({ layout, rules }: { layout: Layout; rules: RoomRules }) {
  const steps = [
    {
      title: 'Every tossup',
      lines: [
        rules.bonuses ? 'Fill in the player, points and bonus.' : 'Fill in the player and points.',
        'Fill the whole circle.',
        ...(rules.bouncebacks ? ['Bouncebacks go in your own bonus circles.'] : []),
        'If nobody got it, leave the row empty.',
        'Wrong one? Cross it out and fill another.',
      ],
    },
    {
      title: 'Players',
      lines: [
        `Fill in who starts, if there are more than ${rules.players}.`,
        'For a sub, fill in who goes out and who',
        'comes in. Leave everyone else empty.',
        ...(rules.timed
          ? []
          : ['At halftime, use the line after tossup ' + Math.floor(rules.tossups / 2) + '.']),
      ],
    },
  ];
  return (
    <>
      {steps.map(({ title, lines }, i) => {
        const { x, y } = layout.sides[i].help;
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
  const size = radius * (label.length > 1 ? 0.98 : 1.12);
  return (
    <>
      <circle cx={x} cy={y} r={radius} fill="none" stroke={RING} strokeWidth={0.22} />
      <text x={x} y={y + size * 0.35} textAnchor="middle" fill={FAINT} style={{ fontSize: `${size}px` }}>
        {label}
      </text>
    </>
  );
}
