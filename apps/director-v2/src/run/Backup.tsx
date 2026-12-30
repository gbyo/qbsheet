import { useGo } from '../Answers';
import { hub } from '../hub';

const time = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });

/** Copies on this computer are made without asking. One kept somewhere else is up to the director. */
export function Backup({ name, at }: { name: string; at: number | null }) {
  const { run } = useGo();
  const save = async () => {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(await hub.copy());
    link.download = `${name}.qbst`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
  };
  return (
    <p className="muted screen-only">
      {at !== null && `Backed up on this computer at ${time.format(at)}. `}
      <button type="button" className="link" onClick={() => void run(save)}>
        Save a copy
      </button>{' '}
      to a USB stick too.
    </p>
  );
}
