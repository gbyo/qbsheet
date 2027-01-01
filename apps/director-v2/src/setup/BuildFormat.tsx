import { useEffect, useId, useState, type ReactNode } from 'react';
import type { Offer, Shape, Style, Tier } from '@qbsheet/hub-types';
import { Button } from '@qbsheet/ui';
import { useGo } from '../Answers';
import { hub } from '../hub';
import { Counter } from '../ui/Counter';
import { Icon } from '../ui/Icon';
import { Sheet } from '../ui/Sheet';
import { count } from '../ui/words';
import { Drawing } from './Drawing';
import { playingIn, type Field } from './fields';

type Stages = Extract<Shape, { kind: 'stages' }>;

const size = (t: Tier) => t.groups.reduce((a, b) => a + b, 0);
/** Split as evenly as it goes, with the smaller ones first. */
const even = (teams: number, groups: number) =>
  Array.from({ length: groups }, (_, i) => Math.floor((teams + i) / groups));
const tier = (teams: number): Tier => ({ groups: [teams], legs: 1, carry: false, style: 'round-robin' });

/** One team left over has nobody to play. */
const rest = (left: number): Tier => (left === 1 ? { ...tier(1), style: 'done' } : tier(Math.max(2, left)));

/** Every way a group can play, as one list to choose from. */
const WAYS: { id: string; name: string; style: Style; legs: number }[] = [
  { id: 'once', name: 'Everyone plays once', style: 'round-robin', legs: 1 },
  { id: 'twice', name: 'Everyone plays twice', style: 'round-robin', legs: 2 },
  { id: 'three', name: 'Everyone plays three times', style: 'round-robin', legs: 3 },
  { id: 'elimination', name: 'Single elimination', style: 'elimination', legs: 1 },
  { id: 'double-elimination', name: 'Double elimination', style: 'double-elimination', legs: 1 },
  { id: 'swiss', name: 'Swiss pairing', style: 'swiss', legs: 5 },
  { id: 'done', name: 'No more games', style: 'done', legs: 1 },
];

const wayOf = (t: Tier) =>
  WAYS.find((w) => w.style === t.style && (t.style !== 'round-robin' || w.legs === t.legs)) ?? null;

/** Make a format from pools and brackets, starting from the one in use or the one suggested. */
export function BuildFormat({ field, onClose }: { field: Field; onClose: () => void }) {
  const { go } = useGo(true);
  const teams = playingIn(field);
  const division = field.id;
  const [shape, setShape] = useState<Stages>(() => start(field, teams));
  const [found, setFound] = useState<{ offer: Offer | null; problem: string } | null>(null);
  useEffect(() => {
    let over = false;
    hub.tryFormat(division, shape).then(
      (offer) => !over && setFound({ offer, problem: '' }),
      (e: Error) => !over && setFound({ offer: null, problem: e.message }),
    );
    return () => {
      over = true;
    };
  }, [division, shape]);
  const set = (change: Partial<Stages>) => setShape({ ...shape, ...change });
  const { first, then } = shape;
  const offer = found?.offer;
  const rooms = offer ? offer.rooms - field.rooms : 0;
  const setStage = (n: number, tiers: Tier[] | null) =>
    set({ then: tiers ? then.map((s, i) => (i === n ? tiers : s)) : then.filter((_, i) => i !== n) });

  return (
    <Sheet title="Build a format" wide="very" onClose={onClose}>
      <div className="builder">
        <Part title={then.length ? 'First stage' : 'How teams play'}>
          <FirstStage
            teams={teams}
            tier={first}
            cards={shape.cards}
            onChange={(first, cards) => set({ first, cards })}
          />
        </Part>
        {then.map((tiers, n) => (
          <Part
            key={n}
            title={n === 0 ? 'Playoffs' : `Playoffs, part ${n + 1}`}
            onRemove={() => setStage(n, null)}
          >
            <Brackets tiers={tiers} teams={teams} onChange={(t) => setStage(n, t)} />
          </Part>
        ))}
        {then.length < 3 && (
          <button
            type="button"
            className="link add-part"
            onClick={() => {
              const top = Math.ceil(teams / 2);
              set({ then: [...then, teams >= 6 ? [tier(top), tier(teams - top)] : [tier(teams)]] });
            }}
          >
            <Icon name="add" /> {then.length ? 'Regroup teams again' : 'Add playoffs'}
          </button>
        )}
        <Part title="Final">
          <div className="narrow">
            <select
              className="input"
              aria-label="Final"
              value={!shape.last_game ? 'none' : shape.advantage ? 'advantage' : 'one'}
              onChange={(e) =>
                set({ last_game: e.target.value !== 'none', advantage: e.target.value === 'advantage' })
              }
            >
              <option value="none">No final</option>
              <option value="one">One game</option>
              <option value="advantage">Advantaged: a team one game behind has to win twice</option>
            </select>
          </div>
        </Part>
      </div>
      <footer className="builder-result" aria-live="polite">
        {offer ? (
          <>
            <Drawing offer={offer} />
            <p>
              <b>{offer.title}</b>
              <span>
                {[
                  count(offer.rounds, 'round'),
                  count(offer.rooms, 'room'),
                  offer.games[0] === offer.games[1]
                    ? `${count(offer.games[0], 'game')} each`
                    : `${offer.games[0]} to ${offer.games[1]} games each`,
                ].join(', ')}
              </span>
              {(rooms > 0 || offer.rounds > field.rounds) && (
                <span className="builder-problem">
                  <Icon name="alert" />
                  {rooms > 0
                    ? `${division === null ? 'You have' : 'The other divisions leave'} ${count(field.rooms, 'room')}. Add ${rooms} more to use this format.`
                    : `You said you have time for ${count(field.rounds, 'round')}.`}
                </span>
              )}
            </p>
          </>
        ) : (
          <p className="builder-problem">
            {found && <Icon name="alert" />}
            {found?.problem}
          </p>
        )}
        <Button
          variant="primary"
          isDisabled={!offer || rooms > 0}
          onPress={() =>
            void go({ do: 'choose-plan', division, shape, force: false }).then((ok) => ok && onClose())
          }
        >
          Use this format
        </Button>
      </footer>
    </Sheet>
  );
}

function start({ chosen, offers }: Field, teams: number): Stages {
  const same = offers.find((o) => JSON.stringify(o.shape) === JSON.stringify(chosen));
  const parts = chosen?.kind === 'stages' ? chosen : (same ?? offers.find((o) => o.best))?.parts;
  if (parts?.kind === 'stages') return parts;
  return { kind: 'stages', first: tier(teams), cards: 0, then: [], last_game: false, advantage: false };
}

function Part({ title, onRemove, children }: { title: string; onRemove?: () => void; children: ReactNode }) {
  return (
    <section aria-label={title}>
      <header>
        <h3>{title}</h3>
        {onRemove && (
          <button type="button" className="link" onClick={onRemove}>
            Remove
          </button>
        )}
      </header>
      {children}
    </section>
  );
}

function Way({
  tier: t,
  cards = 0,
  offerCards = false,
  offerDone = false,
  id,
  label,
  onChange,
}: {
  tier: Tier;
  cards?: number;
  /** A card system needs the whole field in one group. */
  offerCards?: boolean;
  /** Teams that are not playing for first can be finished for the day. */
  offerDone?: boolean;
  id?: string;
  /** What it is called, if there is no label beside it. */
  label?: string;
  onChange: (t: Tier, cards: number) => void;
}) {
  const now = cards > 0 ? 'cards' : (wayOf(t)?.id ?? 'more');
  const choose = (id: string) => {
    if (id === 'cards') return onChange({ ...t, groups: [size(t)], legs: 1, style: 'round-robin' }, 3);
    const way = WAYS.find((w) => w.id === id);
    if (!way) return;
    const carry = way.style === 'round-robin' && t.carry;
    const legs = way.style === 'swiss' ? Math.max(1, Math.min(5, Math.min(...t.groups) - 1)) : way.legs;
    const groups = way.style === 'done' ? [size(t)] : t.groups;
    onChange({ groups, style: way.style, legs, carry }, 0);
  };
  return (
    <select id={id} className="input" aria-label={label} value={now} onChange={(e) => choose(e.target.value)}>
      {WAYS.filter((w) => offerDone || w.style !== 'done').map((w) => (
        <option key={w.id} value={w.id}>
          {w.name}
        </option>
      ))}
      {offerCards && <option value="cards">Card system</option>}
      {now === 'more' && <option value="more">Everyone plays {t.legs} times</option>}
    </select>
  );
}

function FirstStage({
  teams,
  tier: t,
  cards,
  onChange,
}: {
  teams: number;
  tier: Tier;
  cards: number;
  onChange: (t: Tier, cards: number) => void;
}) {
  const id = useId();
  return (
    <div className="builder-first">
      <Counter
        label="Pools"
        value={t.groups.length}
        max={Math.min(26, Math.max(1, Math.floor(teams / 2)))}
        onChange={(n) => onChange({ ...t, groups: even(teams, n) }, 0)}
      />
      {t.groups.length > 1 && (
        <div className="labelled">
          <label htmlFor={`${id}s`}>Teams in each pool</label>
          <Sizes
            id={`${id}s`}
            key={t.groups.join()}
            groups={t.groups}
            onChange={(groups) => onChange({ ...t, groups }, 0)}
          />
        </div>
      )}
      <div className="labelled">
        <label htmlFor={`${id}g`}>Games</label>
        <Way tier={t} cards={cards} offerCards id={`${id}g`} onChange={onChange} />
      </div>
      {(cards > 0 || t.style === 'swiss') && (
        <Counter
          label="Rounds"
          value={cards || t.legs}
          max={12}
          onChange={(n) => (cards ? onChange(t, n) : onChange({ ...t, legs: n }, 0))}
        />
      )}
    </div>
  );
}

/** "6, 6, 5", typed and then read when the box is left. */
function Sizes({
  id,
  groups,
  onChange,
}: {
  id: string;
  groups: number[];
  onChange: (groups: number[]) => void;
}) {
  const [text, setText] = useState(groups.join(', '));
  const read = () => {
    const sizes = text
      .split(/[^\d]+/)
      .filter(Boolean)
      .map(Number);
    if (sizes.length && sizes.join() !== groups.join()) onChange(sizes);
    else setText(groups.join(', '));
  };
  return (
    <input
      id={id}
      className="input"
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={read}
      onKeyDown={(e) => e.key === 'Enter' && read()}
    />
  );
}

function Brackets({
  tiers,
  teams,
  onChange,
}: {
  tiers: Tier[];
  teams: number;
  onChange: (tiers: Tier[]) => void;
}) {
  const used = tiers.reduce((n, t) => n + size(t), 0);
  const set = (n: number, t: Tier) => onChange(tiers.map((x, i) => (i === n ? t : x)));
  return (
    <>
      <div className="builder-scroll">
        <table className="builder-brackets">
          <thead>
            <tr>
              <th scope="col">Playing for</th>
              <th scope="col">Teams</th>
              <th scope="col">Split into</th>
              <th scope="col">Games</th>
              <th scope="col">Earlier games between them</th>
              <th>
                <span className="sr">Remove</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {tiers.map((t, n) => {
              const top = tiers.slice(0, n).reduce((k, x) => k + size(x), 0) + 1;
              const last = top + size(t) - 1;
              const name = n === 0 ? '1st place' : last > top ? `Places ${top}–${last}` : `Place ${top}`;
              return (
                <tr key={n}>
                  <th scope="row">{name}</th>
                  <td>
                    <input
                      className="input"
                      type="number"
                      min={t.style === 'done' ? 1 : 2}
                      max={teams}
                      aria-label={`Teams playing for ${name}`}
                      value={size(t) || ''}
                      onChange={(e) =>
                        set(n, { ...t, groups: even(Math.max(0, Number(e.target.value)), t.groups.length) })
                      }
                    />
                  </td>
                  <td>
                    <select
                      className="input"
                      aria-label={`Brackets for ${name}`}
                      disabled={t.style === 'done'}
                      value={t.groups.length}
                      onChange={(e) => set(n, { ...t, groups: even(size(t), Number(e.target.value)) })}
                    >
                      {[1, 2, 3, 4].map((k) => (
                        <option key={k} value={k}>
                          {count(k, 'bracket')}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <Way tier={t} label={`Games for ${name}`} offerDone={n > 0} onChange={(x) => set(n, x)} />
                    {t.style === 'swiss' && (
                      <input
                        className="input"
                        type="number"
                        min={1}
                        max={12}
                        aria-label={`Rounds for ${name}`}
                        value={t.legs}
                        onChange={(e) => set(n, { ...t, legs: Math.max(1, Number(e.target.value)) })}
                      />
                    )}
                  </td>
                  <td>
                    <select
                      className="input"
                      aria-label={`Earlier games for ${name}`}
                      disabled={t.style !== 'round-robin'}
                      value={t.carry ? 'keep' : 'fresh'}
                      onChange={(e) => {
                        const carry = e.target.value === 'keep';
                        set(n, { ...t, carry, legs: carry ? 1 : t.legs });
                      }}
                    >
                      <option value="keep">Count, and are not replayed</option>
                      <option value="fresh">Do not count</option>
                    </select>
                  </td>
                  <td>
                    <button
                      type="button"
                      className="plain-icon"
                      aria-label={`Remove ${name}`}
                      disabled={tiers.length === 1}
                      onClick={() => onChange(tiers.filter((_, i) => i !== n))}
                    >
                      <Icon name="close" />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <button
        type="button"
        className="link add-part"
        onClick={() => onChange([...tiers, rest(teams - used)])}
      >
        <Icon name="add" /> Add a bracket
        {used < teams && ` for the other ${count(teams - used, 'team')}`}
      </button>
    </>
  );
}
