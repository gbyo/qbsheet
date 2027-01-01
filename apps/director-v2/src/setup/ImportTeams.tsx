import { useRef, useState } from 'react';
import type { SetupView } from '@qbsheet/hub-types';
import { Button } from '@qbsheet/ui';
import { useGo } from '../Answers';
import { Icon } from '../ui/Icon';
import { Sheet } from '../ui/Sheet';
import { count, list, longDate } from '../ui/words';
import { areDivisions, teamsFrom } from './fields';
import type { Found } from './readFile';
import { readAny } from './readOld';
import { summary } from './rules';

/** Choose a file from another program, look at what is in it, then bring it in. */
export function ImportTeams({ view }: { view: SetupView }) {
  const { run } = useGo();
  const input = useRef<HTMLInputElement>(null);
  const [found, setFound] = useState<(Found & { file: string }) | null>(null);
  const read = (file: File) => run(async () => setFound({ ...(await readAny(file)), file: file.name }));
  return (
    <>
      <input
        ref={input}
        type="file"
        hidden
        aria-label="File with teams"
        accept=".yft,.qbj,.sqbs,.json,.txt,.qbst"
        onChange={(e) => {
          const file = e.target.files?.[0];
          // Choosing the same file twice should work twice.
          e.target.value = '';
          if (file) void read(file);
        }}
      />
      <Button onPress={() => input.current?.click()}>
        <Icon name="open" /> Import from a file
      </Button>
      {found && <Preview found={found} view={view} onClose={() => setFound(null)} />}
    </>
  );
}

function Preview({
  found,
  view,
  onClose,
}: {
  found: Found & { file: string };
  view: SetupView;
  onClose: () => void;
}) {
  const { go } = useGo();
  const [rules, setRules] = useState(found.rules !== null);
  const [details, setDetails] = useState(found.details !== null);
  // Two schedules cannot be put together, so this one needs an empty tournament.
  const empty = view.teams.length === 0;
  const day = empty ? found.day : null;
  const [games, setGames] = useState(day !== null);
  const [divisions, setDivisions] = useState(() => areDivisions(found.divisions));
  const already = new Set(view.teams.map((t) => t.name.toLowerCase()));
  const known = found.teams.filter((t) => already.has(t.name.toLowerCase())).length;
  const players = found.teams.reduce((n, t) => n + t.players.length, 0);
  const add = async () => {
    const done = await go({
      do: 'import-teams',
      teams: teamsFrom(found.teams, divisions),
      rules: rules ? found.rules : null,
      details: details ? found.details : null,
      day: games ? day : null,
      force: false,
    });
    if (done) onClose();
  };
  const { date, place, question_set } = found.details ?? { date: '', place: '', question_set: '' };
  return (
    <Sheet title={`${count(found.teams.length, 'team')} and ${count(players, 'player')}`} onClose={onClose}>
      <div className="fields">
        <p className="muted">
          From {found.file}, a {found.kind}.
        </p>
        <ul className="import-list" aria-label="Teams in the file">
          {found.teams.map((t) => (
            <li key={t.name}>
              <span>
                {t.name}
                {divisions && t.division && `, ${t.division}`}
              </span>
              <small>{t.players.map((p) => p.name).join(', ') || 'No players'}</small>
            </li>
          ))}
        </ul>
        {known > 0 && (
          <p>
            {known === found.teams.length ? 'All of these teams are' : `${known} of these teams are`} already
            here. They keep their place, and any players they are missing are added.
          </p>
        )}
        {found.divisions.length > 0 && !view.in_play && (
          <label className="check">
            <input type="checkbox" checked={divisions} onChange={(e) => setDivisions(e.target.checked)} />
            Keep {list(found.divisions)} apart, each with its own format and champion
          </label>
        )}
        {found.rules && !view.locked && (
          <label className="check">
            <input type="checkbox" checked={rules} onChange={(e) => setRules(e.target.checked)} />
            Use its scoring: {summary(found.rules)}
          </label>
        )}
        {found.details && (
          <label className="check">
            <input type="checkbox" checked={details} onChange={(e) => setDetails(e.target.checked)} />
            Use its details: {[longDate(date), place, question_set].filter(Boolean).join(', ')}
          </label>
        )}
        {day && (
          <label className="check">
            <input type="checkbox" checked={games} onChange={(e) => setGames(e.target.checked)} />
            Use its schedule{found.games > 0 && ` and the scores of ${count(found.games, 'game')}`}
          </label>
        )}
        {found.games > 0 && !day && (
          <p className="muted">
            {found.day
              ? `This tournament already has teams, so the ${count(found.games, 'game')} in this file will not be brought in. To open them, go back to your tournaments and choose Open a file.`
              : `The ${count(found.games, 'game')} in this file will not be brought in, only the teams.`}
          </p>
        )}
        <footer>
          <Button variant="primary" onPress={() => void add()}>
            {known === found.teams.length
              ? 'Update teams'
              : `Add ${count(found.teams.length - known, 'team')}`}
          </Button>
        </footer>
      </div>
    </Sheet>
  );
}
