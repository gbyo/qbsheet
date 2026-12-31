import { useState, type FormEvent } from 'react';
import {
  Button as AriaButton,
  GridList,
  GridListItem,
  useDragAndDrop,
  type DropItem,
  type ItemDropTarget,
} from 'react-aria-components';
import type { SetupDivision, SetupTeam, SetupView } from '@qbsheet/hub-types';
import { Button } from '@qbsheet/ui';
import { useGo } from '../Answers';
import { Icon } from '../ui/Icon';
import { PageHead } from '../ui/PageHead';
import { AWAY } from '../away';
import { useFocus } from '../ui/useFocus';
import { count } from '../ui/words';
import { DivisionSheet } from './DivisionSheet';
import { fieldsOf, playingIn } from './fields';
import { ImportTeams } from './ImportTeams';
import { LateTeam } from './LateTeam';
import { TeamPanel } from './TeamPanel';

/** The list of teams, with the chosen team's players beside it so both can be filled in one pass. */
export function Teams({ view, onNext }: { view: SetupView; onNext: () => void }) {
  const [picked, setPicked] = useState<number | null>(null);
  /** Set when the director is moving through teams by typing, so the cursor follows. */
  const [typing, setTyping] = useState(false);
  const [late, setLate] = useState(false);
  const [dividing, setDividing] = useState(false);
  const playing = view.teams.filter((t) => !t.dropped);
  if (view.teams.length === 0) {
    return (
      <>
        <PageHead title="Which teams are playing?" actions={!AWAY && <ImportTeams view={view} />}>
          Type or paste one team per line, strongest first. You add players next, or you can put them on the
          same line, after commas.
        </PageHead>
        <AddTeams rows={12} onAdded={() => setTyping(true)} />
        <p className="muted">
          Teams registered with NAQT? Its statistics file already has the teams and players in it. Import the
          YellowFruit or SQBS one.
        </p>
      </>
    );
  }
  const fields = fieldsOf(view);
  const divided = view.divisions.length > 0;
  /** As they are on the page, so the next team is the one below. */
  const all = fields.flatMap((f) => f.teams);
  const at = Math.max(
    all.findIndex((t) => t.id === picked),
    0,
  );
  const team = all[at];
  const after = all.slice(at + 1).find((t) => !t.dropped);
  const without = playing.filter((t) => !t.players.length).length;
  return (
    <>
      <PageHead
        title={count(playing.length, 'team')}
        aside={`from ${count(view.schools, 'school')}`}
        actions={
          <>
            {!AWAY && <ImportTeams view={view} />}
            {view.in_play && (
              <Button onPress={() => setLate(true)}>
                <Icon name="add" /> Add a late team
              </Button>
            )}
            {!view.locked && (
              <Button variant="primary" isDisabled={fields.some((f) => playingIn(f) < 2)} onPress={onNext}>
                Next: Format
              </Button>
            )}
          </>
        }
      >
        {without === 0
          ? 'Every team has its players.'
          : `${without === playing.length ? 'No teams have' : without === 1 ? '1 team has no' : `${without} teams have no`} players yet. You can leave that to the scorekeepers, who are asked before a team’s first game.`}
      </PageHead>
      <div className="teams-page">
        <div className="teams-list">
          <p className="muted">
            {view.locked
              ? 'Games have been played, so the order is set.'
              : divided
                ? 'Strongest first in each division, so the pools come out fair. Drag to reorder.'
                : 'Strongest first, so the pools come out fair. Drag to reorder.'}
          </p>
          {fields.map((f) => (
            <section key={f.id} aria-label={f.name || undefined}>
              {divided && (
                <h2 className="division-head">
                  {f.name} <small>{count(playingIn(f), 'team')}</small>
                </h2>
              )}
              <TeamList
                name={f.name}
                division={f.id}
                teams={f.teams}
                all={view.teams}
                locked={view.locked || (divided && view.in_play)}
                picked={team.id}
                onPick={(id) => {
                  setTyping(false);
                  setPicked(id);
                }}
              />
            </section>
          ))}
          {!view.in_play && !view.locked && (
            <AddTeams key={team.division} rows={2} divisions={view.divisions} division={team.division} />
          )}
          {(divided || !view.in_play) && !AWAY && (
            <button type="button" className="link" onClick={() => setDividing(true)}>
              {divided ? 'Change divisions' : 'Add divisions'}
            </button>
          )}
        </div>
        <TeamPanel
          key={team.id}
          team={team}
          locked={view.locked}
          divisions={view.in_play ? [] : view.divisions}
          focus={typing}
          next={after?.name ?? null}
          onNext={() => {
            setTyping(true);
            if (after) setPicked(after.id);
          }}
        />
      </div>
      {late && <LateTeam view={view} onClose={() => setLate(false)} />}
      {dividing && <DivisionSheet view={view} onClose={() => setDividing(false)} />}
    </>
  );
}

function AddTeams({
  rows,
  divisions = [],
  division = null,
  onAdded,
}: {
  rows: number;
  divisions?: SetupDivision[];
  /** Where they go unless the director says otherwise. */
  division?: number | null;
  onAdded?: () => void;
}) {
  const { go } = useGo();
  const [to, setTo] = useState(division);
  const [text, setText] = useState('');
  const first = useFocus<HTMLTextAreaElement>();
  const big = rows > 5;
  const n = new Set(
    text
      .split('\n')
      .map((l) => l.split(/[\t,]/)[0].trim())
      .filter(Boolean),
  ).size;
  const add = async (e: FormEvent) => {
    e.preventDefault();
    if (n && (await go({ do: 'add-teams', division: to, text, force: false }))) {
      setText('');
      onAdded?.();
    }
  };
  return (
    <form className="add-teams" onSubmit={(e) => void add(e)}>
      <textarea
        className="input"
        ref={big ? first : undefined}
        aria-label={big ? 'Teams, one per line' : 'More teams, one per line'}
        rows={rows}
        spellCheck={false}
        placeholder={
          big
            ? 'Greenwood A\nGreenwood B\nRiverton, Ana Ruiz (11), Bo Chen (12)\nSt. Mark’s'
            : 'More teams, one per line'
        }
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      {(big || n > 0) && (
        <div className="add-to">
          <Button type="submit" variant={big ? 'primary' : 'secondary'} isDisabled={!n}>
            {n ? `Add ${count(n, 'team')}` : 'Add teams'}
          </Button>
          {divisions.length > 0 && (
            <label>
              to
              <select className="input" value={to ?? ''} onChange={(e) => setTo(Number(e.target.value))}>
                {divisions.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      )}
    </form>
  );
}

/** What a dragged team is, so that only another list of teams takes it. */
const TEAM = 'application/x-qbsheet-team';

/**
 * In seed order. Dragging a row, or moving it with the keyboard, changes its seed, and dragging it to another
 * division moves it there.
 */
function TeamList({
  name,
  division,
  teams,
  all,
  locked,
  picked,
  onPick,
}: {
  name: string;
  division: number | null;
  teams: SetupTeam[];
  /** Every division's, in the order they are kept. */
  all: SetupTeam[];
  locked: boolean;
  picked: number;
  onPick: (team: number) => void;
}) {
  const { go } = useGo();
  /** The whole list with these teams beside another one, or at the end. */
  const placed = (moved: number[], beside?: ItemDropTarget) => {
    const rest = all.map((t) => t.id).filter((id) => !moved.includes(id));
    if (!beside) return [...rest, ...moved];
    const at = rest.indexOf(Number(beside.key)) + (beside.dropPosition === 'after' ? 1 : 0);
    return [...rest.slice(0, at), ...moved, ...rest.slice(at)];
  };
  const moveHere = async (items: DropItem[], beside?: ItemDropTarget) => {
    if (division === null) return;
    const moved = await Promise.all(
      items.flatMap((i) => (i.kind === 'text' ? [i.getText(TEAM).then(Number)] : [])),
    );
    if (moved.length)
      void go({ do: 'assign-teams', teams: moved, division, order: placed(moved, beside), force: false });
  };
  const { dragAndDropHooks } = useDragAndDrop({
    isDisabled: locked,
    getItems: (keys) =>
      [...keys].map((k) => ({
        'text/plain': teams.find((t) => t.id === k)?.name ?? '',
        [TEAM]: String(k),
      })),
    acceptedDragTypes: division === null ? [] : [TEAM],
    onInsert: ({ items, target }) => void moveHere(items, target),
    onRootDrop: ({ items }) => void moveHere(items),
    onReorder: ({ keys, target }) => {
      void go({ do: 'order-teams', order: placed([...keys].map(Number), target), force: false });
    },
  });
  return (
    <GridList
      className="teams"
      aria-label={name ? `${name} teams, strongest first` : 'Teams, strongest first'}
      renderEmptyState={() => 'No teams yet. Drag one here, or add some below.'}
      items={teams.map((t, i) => ({ ...t, seed: i + 1 }))}
      dragAndDropHooks={dragAndDropHooks}
      selectionMode="single"
      selectionBehavior="replace"
      disallowEmptySelection
      selectedKeys={teams.some((t) => t.id === picked) ? [picked] : []}
      onSelectionChange={(keys) => {
        const [key] = keys === 'all' ? [] : [...keys];
        if (key !== undefined) onPick(Number(key));
      }}
    >
      {(t) => (
        <GridListItem textValue={t.name} className={t.dropped ? 'team dropped' : 'team'}>
          {!locked && (
            <AriaButton slot="drag" className="grip" aria-label={`Move ${t.name}`}>
              <Icon name="grip" />
            </AriaButton>
          )}
          <span className="seed">{t.seed}</span>
          <span className="team-name">{t.name}</span>
          <small>
            {t.dropped
              ? 'Left the tournament'
              : t.players.length
                ? count(t.players.length, 'player')
                : 'No players'}
          </small>
        </GridListItem>
      )}
    </GridList>
  );
}
