import { useState, type FormEvent } from 'react';
import { Button as AriaButton, GridList, GridListItem, useDragAndDrop } from 'react-aria-components';
import type { SetupTeam, SetupView } from '@qbsheet/hub-types';
import { Button } from '@qbsheet/ui';
import { useGo } from '../Answers';
import { Icon } from '../ui/Icon';
import { PageHead } from '../ui/PageHead';
import { Sheet } from '../ui/Sheet';
import { useFocus } from '../ui/useFocus';
import { count } from '../ui/words';

export function Teams({ view, onNext }: { view: SetupView; onNext: () => void }) {
  const playing = view.teams.filter((t) => !t.dropped).length;
  if (view.teams.length === 0) {
    return (
      <>
        <PageHead title="Which teams are playing?">
          Type or paste one team per line, strongest first. You can change the list later.
        </PageHead>
        <AddTeams rows={12} />
      </>
    );
  }
  return (
    <>
      <PageHead
        title={count(playing, 'team')}
        aside={`from ${count(view.schools, 'school')}`}
        actions={
          !view.locked && (
            <Button variant="primary" isDisabled={playing < 2} onPress={onNext}>
              Next: Format
            </Button>
          )
        }
      >
        {view.locked
          ? 'Games have been played, so the order is set. You can still edit a team.'
          : 'Strongest first, so the pools come out fair. Drag a team to move it.'}
      </PageHead>
      <div className="teams-page">
        <TeamList teams={view.teams} locked={view.locked} />
        {!view.locked && (
          <section aria-labelledby="more-teams">
            <h2 id="more-teams">Add more teams</h2>
            <AddTeams rows={5} />
          </section>
        )}
      </div>
    </>
  );
}

function AddTeams({ rows }: { rows: number }) {
  const { go } = useGo();
  const [text, setText] = useState('');
  const field = useFocus<HTMLTextAreaElement>();
  const n = text.split('\n').filter((l) => l.trim()).length;
  const add = async (e: FormEvent) => {
    e.preventDefault();
    if (n && (await go({ do: 'add-teams', text, force: false }))) {
      setText('');
      field.current?.focus();
    }
  };
  return (
    <form className="add-teams" onSubmit={(e) => void add(e)}>
      <textarea
        className="input"
        ref={field}
        aria-label="Teams, one per line"
        rows={rows}
        spellCheck={false}
        placeholder={rows > 5 ? 'Greenwood A\nGreenwood B\nRiverton\nSt. Mark’s' : 'One per line'}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <Button type="submit" variant={rows > 5 ? 'primary' : 'secondary'} isDisabled={!n}>
        {n ? `Add ${count(n, 'team')}` : 'Add teams'}
      </Button>
    </form>
  );
}

/** In seed order. Dragging a row, or moving it with the keyboard, changes its seed. */
function TeamList({ teams, locked }: { teams: SetupTeam[]; locked: boolean }) {
  const { go } = useGo();
  const [editing, setEditing] = useState<number | null>(null);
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
  const open = teams.find((t) => t.id === editing);
  return (
    <>
      <GridList
        className="teams"
        aria-label="Teams, strongest first"
        items={teams.map((t, i) => ({ ...t, seed: i + 1 }))}
        dragAndDropHooks={dragAndDropHooks}
        onAction={(k) => setEditing(Number(k))}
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
                  : 'No players yet'}
            </small>
            <span className="row-action">Edit</span>
          </GridListItem>
        )}
      </GridList>
      {open && <EditTeam key={open.id} team={open} locked={locked} onClose={() => setEditing(null)} />}
    </>
  );
}

function EditTeam({ team, locked, onClose }: { team: SetupTeam; locked: boolean; onClose: () => void }) {
  const { go } = useGo();
  const [name, setName] = useState(team.name);
  const field = useFocus<HTMLInputElement>();
  const [players, setPlayers] = useState(team.players.join('\n'));
  const save = async (e: FormEvent) => {
    e.preventDefault();
    const names = players
      .split('\n')
      .map((p) => p.trim())
      .filter(Boolean);
    if (await go({ do: 'set-team', team: team.id, name, players: names })) onClose();
  };
  return (
    <Sheet title={`Edit ${team.name}`} onClose={onClose}>
      <form className="fields" onSubmit={(e) => void save(e)}>
        <label>
          Team name
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} ref={field} />
        </label>
        <label>
          Players, one per line
          <textarea className="input" rows={6} value={players} onChange={(e) => setPlayers(e.target.value)} />
          <small>You can leave this empty. Scorekeepers can type the players in when a game starts.</small>
        </label>
        <footer>
          {!team.dropped && (
            <Button
              variant="quiet"
              onPress={() => void go({ do: 'remove-team', team: team.id }).then((ok) => ok && onClose())}
            >
              {locked ? 'This team has left' : 'Remove team'}
            </Button>
          )}
          <Button type="submit" variant="primary">
            Save
          </Button>
        </footer>
      </form>
    </Sheet>
  );
}
