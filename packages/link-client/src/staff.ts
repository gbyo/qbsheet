/** What a staff device shows while Director has not confirmed everything done on it. */
import type { StaffAct, StaffState } from '@qbsheet/hub-types';
import type { Act } from './outbox';

/** Stands for somebody whose name Director has not added yet. */
const UNLISTED = -1;

/** What an act is about. A later one about the same thing takes its place. */
function subject(a: StaffAct): string {
  switch (a.do) {
    case 'me':
    case 'new':
      return 'me';
    case 'team':
      return `team ${a.team}`;
    case 'person':
      return `person ${a.person}`;
    case 'paid':
      return `paid ${a.school}`;
    case 'call':
      return `call ${a.room} ${a.at}`;
    case 'buzzers':
      return `buzzers ${a.thing}`;
    case 'score':
      return `score ${a.game}`;
    case 'join':
      return `join ${a.device}`;
  }
}

export const queued = (acts: Act[], next: Act): Act[] => [
  ...acts.filter((a) => subject(a.act) !== subject(next.act)),
  next,
];

export const withActs = (state: StaffState, acts: Act[]): StaffState => acts.reduce(applied, state);

function applied(s: StaffState, { act: a }: Act): StaffState {
  switch (a.do) {
    case 'me':
      return {
        ...s,
        me: a.person,
        duties: a.person === s.me ? s.duties : [],
        people: s.people.map((p) => (p.id === a.person ? { ...p, here: true } : p)),
      };
    case 'new':
      return {
        ...s,
        me: UNLISTED,
        duties: [],
        people: [...s.people, { id: UNLISTED, name: a.name, here: true }],
      };
    case 'team':
      return {
        ...s,
        schools: s.schools.map((x) => ({
          ...x,
          teams: x.teams.map((t) => (t.id === a.team ? { ...t, here: a.here } : t)),
        })),
      };
    case 'person':
      return { ...s, people: s.people.map((p) => (p.id === a.person ? { ...p, here: a.here } : p)) };
    case 'paid':
      return { ...s, schools: s.schools.map((x) => (x.name === a.school ? { ...x, owes: 0 } : x)) };
    case 'call': {
      const mine = (c: StaffState['calls'][number]) => c.room === a.room && c.at === a.at;
      const who = s.people.find((p) => p.id === s.me)?.name ?? null;
      return {
        ...s,
        calls: a.coming
          ? s.calls.map((c) => (mine(c) ? { ...c, coming: true, who } : c))
          : s.calls.filter((c) => !mine(c)),
      };
    }
    case 'buzzers':
      return { ...s, buzzers: s.buzzers.map((b) => (b.id === a.thing ? { ...b, room: a.room } : b)) };
    case 'score':
      return { ...s, paper: s.paper.filter((g) => g.id !== a.game) };
    case 'join':
      return { ...s, joining: s.joining.filter((j) => j.device !== a.device) };
  }
}
