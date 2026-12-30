/** The pages under "For the day", and one line about each. */
import type { DeskView } from '@qbsheet/hub-types';
import type { IconName } from '../ui/Icon';
import { count } from '../ui/words';

export type DeskPage = 'staff' | 'equipment' | 'check-in' | 'checklist';

export function deskPages(d: DeskView): { id: DeskPage; label: string; icon: IconName; answer: string }[] {
  const staff = d.staff.filter((p) => p.state !== 'gone');
  const teams = d.schools.flatMap((s) => s.teams).filter((t) => !t.left);
  const here = teams.filter((t) => t.here).length;
  const sets = d.things.filter((x) => x.kind === 'buzzers').length;
  return [
    {
      id: 'staff',
      label: 'Staff',
      icon: 'people',
      answer: staff.length ? count(staff.length, 'person', 'people') : 'Who reads and keeps score',
    },
    {
      id: 'equipment',
      label: 'Equipment',
      icon: 'buzzer',
      answer: d.things.length
        ? sets
          ? count(sets, 'buzzer set')
          : count(d.things.length, 'item')
        : 'Buzzers and who brought them',
    },
    {
      id: 'check-in',
      label: 'Check-in',
      icon: 'arrive',
      answer: teams.length ? `${here} of ${count(teams.length, 'team')} here` : 'Who has arrived',
    },
    {
      id: 'checklist',
      label: 'Checklist',
      icon: 'tasks',
      answer: `${d.tasks.filter((t) => t.done).length} of ${d.tasks.length} done`,
    },
  ];
}
