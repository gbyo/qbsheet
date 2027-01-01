/** What somebody who signed in with the staff code sees and can do. */
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { LinkState } from '@qbsheet/link-client';
import type { StaffState } from '@qbsheet/hub-types';
import { afterEach, describe, expect, it, vi } from 'vitest';
import StaffPage from '../src/director-link/staff/StaffPage';
import type { Room } from '../src/director-link/useRoomLink';

const base: StaffState = {
  tournament: 'Greenwood Classic',
  jobs: { check_in: true, help: true, scores: false, phones: false, fees: false, near: true },
  me: 1,
  lead: false,
  people: [
    { id: 1, name: 'Pat Lee', here: true },
    { id: 2, name: 'Sam Ortiz', here: false },
  ],
  duties: [],
  rooms: [
    { id: 1, name: 'Room 1', scores: true, taken: false, no_buzzers: false },
    { id: 2, name: 'Room 2', scores: true, taken: true, no_buzzers: true },
    { id: 3, name: 'Room 3', scores: false, taken: false, no_buzzers: false },
  ],
  schools: [
    { name: 'Dixie', teams: [{ id: 1, name: 'Dixie', here: false }] },
    {
      name: 'Greenwood',
      teams: [
        { id: 2, name: 'Greenwood A', here: false },
        { id: 3, name: 'Greenwood B', here: false },
      ],
    },
  ],
  round: null,
  calls: [],
  buzzers: [],
  paper: [],
  joining: [],
};
function show(staff: Partial<StaffState> | null = {}, more: Partial<LinkState> = {}, went = true) {
  const link = { act: vi.fn(async () => {}), go: vi.fn(async () => went), introduce: vi.fn(async () => {}) };
  const state: LinkState = {
    status: 'connected',
    room: null,
    unsent: 0,
    call: null,
    version: null,
    durable: true,
    staffed: true,
    staff: staff && { ...base, ...staff },
    acts: 0,
    problem: null,
    ...more,
  };
  const props = { onOther: vi.fn(), onTypeCode: vi.fn(), onLeave: vi.fn() };
  render(<StaffPage room={{ link, state, failed: false } as unknown as Room} {...props} />);
  return { ...link, ...props };
}
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
afterEach(() => localStorage.clear());

describe('who you are', () => {
  it('comes first, from the staff list', () => {
    const { act } = show({ me: null });
    expect(screen.queryByText('Check in')).toBeNull();
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'sam' } });
    expect(screen.queryByRole('button', { name: 'Pat Lee' })).toBeNull();
    press('Sam Ortiz');
    expect(act).toHaveBeenCalledExactlyOnceWith({ do: 'me', person: 2 });
  });
  it('adds a name that is not there, but not one that is', () => {
    const { act } = show({ me: null });
    const field = screen.getByLabelText('Your name');
    fireEvent.change(field, { target: { value: ' PAT  lee ' } });
    expect(screen.queryByRole('button', { name: /to the staff list/ })).toBeNull();
    fireEvent.submit(field);
    expect(act).toHaveBeenLastCalledWith({ do: 'me', person: 1 });
    fireEvent.change(field, { target: { value: 'Alex Kim' } });
    press('Add Alex Kim to the staff list');
    expect(act).toHaveBeenLastCalledWith({ do: 'new', name: 'Alex Kim' });
  });
  it('is told to the director while they decide', () => {
    const { introduce } = show(null, { status: 'waiting' });
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Alex Kim' } });
    press('Tell the director');
    expect(introduce).toHaveBeenCalledWith('Alex Kim');
    expect(screen.getByText('The director sees that Alex Kim is asking.')).toBeInTheDocument();
  });
});

describe('the jobs', () => {
  it('are only the ones the director shares', () => {
    show({ jobs: { ...base.jobs, check_in: false } });
    expect(screen.queryByRole('button', { name: /Check in/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /paper/ })).toBeNull();
    expect(screen.getByRole('button', { name: /Help rooms/ })).toBeInTheDocument();
  });
  it('are gone on a device that was signed out', () => {
    show({}, { status: 'refused' });
    expect(screen.getByText(/This device is signed out/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Check in/ })).toBeNull();
  });
  it('checks in a team, a whole school and a person', () => {
    const { act } = show();
    press(/Check in/);
    fireEvent.click(screen.getByLabelText('Dixie'));
    expect(act).toHaveBeenLastCalledWith({ do: 'team', team: 1, here: true });
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'green' } });
    expect(screen.queryByLabelText('Dixie')).toBeNull();
    press('All 2 are here');
    expect(act).toHaveBeenCalledWith({ do: 'team', team: 2, here: true });
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '' } });
    press(/^Staff/);
    fireEvent.click(screen.getByLabelText('Sam Ortiz'));
    expect(act).toHaveBeenLastCalledWith({ do: 'person', person: 2, here: true });
    expect(screen.queryByText(/Owes/)).toBeNull();
  });
  it('asks before it marks a school paid', () => {
    const { act } = show({
      jobs: { ...base.jobs, fees: true },
      schools: [{ ...base.schools[0], owes: 8000 }],
    });
    press(/Check in/);
    press('Mark paid');
    expect(act).not.toHaveBeenCalled();
    const dialog = screen.getByRole('dialog', { name: /Did Dixie pay \$80\?/ });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Mark paid' }));
    expect(act).toHaveBeenCalledExactlyOnceWith({ do: 'paid', school: 'Dixie', owed: 8000 });
  });
  it('answers a room, and moves buzzers', () => {
    const { act } = show({
      calls: [{ room: 1, room_name: 'Room 1', reason: 'Protest', at: 9, coming: false, who: null }],
      buzzers: [{ id: 5, name: 'Set 1', room: null }],
    });
    press(/1 room needs somebody/);
    press('I’m going');
    expect(act).toHaveBeenLastCalledWith({ do: 'call', room: 1, at: 9, coming: true });
    expect(screen.getByText('Rooms without buzzers: Room 2')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Set 1'), { target: { value: '2' } });
    expect(act).toHaveBeenLastCalledWith({ do: 'buzzers', thing: 5, room: 2 });
  });
  it('leaves ending a protest call to the director', () => {
    show({
      calls: [
        {
          room: 1,
          room_name: 'Room 1',
          reason: 'Protest or rules question',
          at: 5,
          coming: true,
          who: null,
          ruling: true,
        },
      ],
    });
    press(/help rooms/i);
    expect(screen.getByText('The director settles this one.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Done' })).toBeNull();
  });
  it('takes a paper score only when it could be one', () => {
    const { act } = show({
      jobs: { ...base.jobs, scores: true },
      paper: [{ id: 4, round: 2, room_name: 'Room 3', teams: ['Dixie', 'Greenwood A'] }],
    });
    press(/Type paper scores/);
    fireEvent.change(screen.getByLabelText('Dixie'), { target: { value: '-5' } });
    fireEvent.change(screen.getByLabelText('Greenwood A'), { target: { value: '2.5' } });
    expect(screen.getByRole('button', { name: 'Save score' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Greenwood A'), { target: { value: '13' } });
    press('Save score');
    expect(act).toHaveBeenCalledExactlyOnceWith({ do: 'score', game: 4, points: [-5, 13] });
  });
  it('opens a room, and says so when it cannot', async () => {
    const { go } = show({}, {}, false);
    press(/Score a room/);
    expect(screen.getByRole('button', { name: /Room 3/ })).toBeDisabled();
    press(/Room 1/);
    expect(go).toHaveBeenCalledWith(1);
    expect(await screen.findByRole('alert')).toHaveTextContent(/not connected/);
  });
});

it('shows where somebody works next, and does not push them to take over a device', () => {
  const duty = { room: 1, room_name: 'Room 1', job: 'Moderator', planned: null, done: false };
  const teams: [string, string] = ['Dixie', 'Greenwood A'];
  show({
    duties: [
      { ...duty, round: 1, teams, done: true },
      { ...duty, round: 2, room: 2, room_name: 'Room 2', teams },
      { ...duty, round: 3, teams },
    ],
  });
  expect(screen.getByRole('heading', { name: /Room 2/ })).toHaveTextContent('Round 2');
  expect(screen.getByText('You are the moderator for Dixie and Greenwood A.')).toBeInTheDocument();
  expect(screen.getByText('Another device is keeping score there.')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Score on this device instead' })).not.toHaveClass('is-primary');
});

it('lets somebody the director trusts answer who is asking', () => {
  const joining = [{ device: 'd9', name: 'Alex Kim, iPad (Safari)', room_name: '', number: '482 913' }];
  const { act } = show({ lead: true, joining });
  expect(screen.getByText('482 913')).toBeInTheDocument();
  press('Allow');
  expect(act).toHaveBeenCalledWith({ do: 'join', device: 'd9', allow: true });
});

it('warns before signing out with something unsent', () => {
  const { onLeave } = show({}, { status: 'offline', acts: 2 });
  press('Sign out');
  const dialog = screen.getByRole('dialog', { name: 'Sign out?' });
  expect(within(dialog).getByText(/does not have everything/)).toBeInTheDocument();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Sign out' }));
  expect(onLeave).toHaveBeenCalled();
});
