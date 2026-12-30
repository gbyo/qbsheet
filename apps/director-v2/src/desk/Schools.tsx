import type { DeskView } from '@qbsheet/hub-types';

/** The schools here, offered while typing in a field with `list="schools"`. */
export function Schools({ view }: { view: DeskView }) {
  return (
    <datalist id="schools">
      {view.schools.map((s) => (
        <option key={s.name} value={s.name} />
      ))}
    </datalist>
  );
}
