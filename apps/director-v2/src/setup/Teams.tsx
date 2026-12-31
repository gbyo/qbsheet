import { useState, type FormEvent } from 'react';
import { Button as AriaButton, GridList, GridListItem, useDragAndDrop } from 'react-aria-components';
import type { SetupTeam, SetupView } from '@qbsheet/hub-types';
import { Button } from '@qbsheet/ui';
import { useGo } from '../Answers';
import { Icon } from '../ui/Icon';
import { PageHead } from '../ui/PageHead';
import { AWAY } from '../away';
import { useFocus } from '../ui/useFocus';
import { count } from '../ui/words';
import { ImportTeams } from './ImportTeams';
import { LateTeam } from './LateTeam';
import { TeamPanel } from './TeamPanel';

/** The list of teams, with the chosen team's players beside it so both can be filled in one pass. */
export function Teams({ view, onNext }: { view: SetupView; onNext: () => void }) {
  const [picked, setPicked] = useState<number | null>(null);
  /** Set when the director is moving through teams by typing, so the cursor follows. */
  const [typing, setTyping] = useState(false);
  const [late, setLate] = useState(false);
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
  const at = Math.max(
    view.teams.findIndex((t) => t.id === picked),
    0,
  );
  const team = view.teams[at];
  const after = view.teams.slice(at + 1).find((t) => !t.dropped);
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
              <Button variant="primary" isDisabled={playing.length < 2} onPress={onNext}>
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
              : 'Strongest first, so the pools come out fair. Drag to reorder.'}
          </p>
          <TeamList
            teams={view.teams}
            locked={view.locked}
            picked={team.id}
            onPick={(id) => {
              setTyping(false);
              setPicked(id);
            }}
          />
          {!view.in_play && !view.locked && <AddTeams rows={2} />}
        </div>
        <TeamPanel
          key={team.id}
          team={team}
          locked={view.locked}
          focus={typing}
          next={after?.name ?? null}
          onNext={() => {
            setTyping(true);
            if (after) setPicked(after.id);
          }}
        />
      </div>
      {late && <LateTeam view={view} onClose={() => setLate(false)} />}
    </>
  );
}

function AddTeams({ rows, onAdded }: { rows: number; onAdded?: () => void }) {
  const { go } = useGo();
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
    if (n && (await go({ do: 'add-teams', division: null, text, force: false }))) {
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
        <Button type="submit" variant={big ? 'primary' : 'secondary'} isDisabled={!n}>
          {n ? `Add ${count(n, 'team')}` : 'Add teams'}
        </Button>
      )}
    </form>
  );
}

/** In seed order. Dragging a row, or moving it with the keyboard, changes its seed. */
function TeamList({
  teams,
  locked,
  picked,
  onPick,
}: {
  teams: SetupTeam[];
  locked: boolean;
  picked: number;
  onPick: (team: number) => void;
}) {
  const { go } = useGo();
  const { dragAndDropHooks } = useDragAndDrop({
    isDisabled: locked,
    getItems: (keys) => [...keys].map((k) => ({ 'text/plain': teams.find((t) => t.id === k)?.name ?? '' })),
    onReorder: ({ keys, target }) => {
      const moved = [...keys].map(Number);
      const rest = teams.map((t) => t.id).filter((id) => !moved.includes(id));
      const at = rest.indexOf(Number(target.key)) + (target.dropPosition === 'after' ? 1 : 0);
      void go({
        do: 'order-teams',
        order: [...rest.slice(0, at), ...moved, ...rest.slice(at)],
        force: false,
      });
    },
  });
  return (
    <GridList
      className="teams"
      aria-label="Teams, strongest first"
      items={teams.map((t, i) => ({ ...t, seed: i + 1 }))}
      dragAndDropHooks={dragAndDropHooks}
      selectionMode="single"
      selectionBehavior="replace"
      disallowEmptySelection
      selectedKeys={[picked]}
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
