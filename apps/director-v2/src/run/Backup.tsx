import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import type { FoundPlace, PlaceKind, SecondPlace } from '@qbsheet/hub-types';
import { Button } from '@qbsheet/ui';
import { useGo } from '../Answers';
import { hub } from '../hub';
import { Icon, type IconName } from '../ui/Icon';
import { SaveLog } from '../ui/SaveLog';
import { Sheet } from '../ui/Sheet';
import { timeOf } from '../ui/words';

/** Where the copies of this tournament are, and how to keep them somewhere else as well. */
export function Backup({
  name,
  at,
  second,
  said,
}: {
  name: string;
  at: number | null;
  second: SecondPlace | null;
  /** What went wrong is already at the top of the screen. */
  said: boolean;
}) {
  const { run } = useGo();
  const [choosing, setChoosing] = useState(false);
  const save = async () => {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(await hub.copy());
    link.download = `${name}.qbst`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
  };
  const there = second?.at ? ` and to ${second.name} at ${timeOf(second.at)}` : '';
  return (
    <div className="muted screen-only backup">
      {at !== null && (
        <p>
          Backed up to this computer at {timeOf(at)}
          {there}. {!said && second?.trouble}
        </p>
      )}
      <button type="button" className="link" onClick={() => setChoosing(true)}>
        {second ? 'Change where backups go' : 'Back up to a USB stick or online folder too'}
      </button>
      <button type="button" className="link" onClick={() => void run(save)}>
        Save a copy
      </button>
      <SaveLog />
      {choosing && <Places onClose={() => setChoosing(false)} />}
    </div>
  );
}

const ICONS: Record<PlaceKind, IconName> = { drive: 'drive', online: 'cloud', folder: 'folder' };
/** Neither can be a real path. */
const NOWHERE = '';
const TYPED = '?';

function Places({ onClose }: { onClose: () => void }) {
  const { run } = useGo();
  const [places, setPlaces] = useState<FoundPlace[] | null>(null);
  /** What is picked here. Until then, what is in use. */
  const [picked, setPicked] = useState<string | null>(null);
  const [typed, setTyped] = useState('');
  const [saving, setSaving] = useState(false);
  // A stick that is plugged in while this is open turns up in it.
  useEffect(() => {
    let over = false;
    let timer: ReturnType<typeof setTimeout>;
    const look = () =>
      hub
        .places()
        .then((found) => !over && setPlaces(found))
        .catch(() => {})
        .finally(() => {
          if (!over) timer = setTimeout(() => void look(), 2000);
        });
    void look();
    return () => {
      over = true;
      clearTimeout(timer);
    };
  }, []);
  const value = picked ?? places?.find((p) => p.chosen)?.path ?? NOWHERE;
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    const path = value === TYPED ? typed : value;
    if (await run(() => hub.keepCopies(path === NOWHERE ? null : path))) onClose();
    setSaving(false);
  };
  const row = (path: string, icon: IconName, label: string, about?: ReactNode) => (
    <label key={path} className="result-way">
      <input
        type="radio"
        name="place"
        disabled={places === null}
        checked={places !== null && value === path}
        onChange={() => setPicked(path)}
      />
      <Icon name={icon} />
      <span>
        {label}
        {about && <small>{about}</small>}
      </span>
    </label>
  );
  return (
    <Sheet title="Where backups go" onClose={onClose}>
      <form className="fields" onSubmit={(e) => void save(e)}>
        <p className="muted">
          If this computer breaks, open the backup on another one. To use a USB stick, plug it in and leave it
          in.
        </p>
        <fieldset className="places">
          <legend className="qbs-visually-hidden">Where backups go</legend>
          {row(NOWHERE, 'device', 'Only this computer')}
          {places?.map((p) => row(p.path, ICONS[p.kind], p.name, p.kind === 'folder' ? p.path : undefined))}
          {row(TYPED, 'folder', 'Another folder')}
          {value === TYPED && (
            <div className="result-way-more">
              <input
                className="input"
                aria-label="Folder"
                placeholder="The folder’s whole path"
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
              />
            </div>
          )}
        </fieldset>
        <footer>
          <Button
            type="submit"
            variant="primary"
            isDisabled={saving || places === null || (value === TYPED && !typed.trim())}
          >
            Save
          </Button>
        </footer>
      </form>
    </Sheet>
  );
}
