/** Every state a scoring device can rest in says what is happening and offers a way on. */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { LinkState, LinkStatus, RoomLink } from '@qbsheet/link-client';
import type { Op, RoomGame, RoomState } from '@qbsheet/hub-types';
import { afterEach, describe, expect, it, vi } from 'vitest';
import DirectorRoom, { type DirectorRoomProps } from '../src/director-link/DirectorRoom';
import { carriedGame } from '../src/director-link/carryOn';
import { directorDefinition } from '../src/director-link/directorGame';
import { messageAlerts } from '../src/director-link/RoomMessages';
import { newsAbout, roomGames } from '../src/director-link/roomGames';
import type { IStoredGameRecord } from '../src/game/GameStore';
import type { ScoreEvent } from '../src/scoring/ScoreEvents';
import { gameDefinitionFixture } from './support/directorLink';

const { room, game } = gameDefinitionFixture;
const TOURNAMENT = 'abc';
const at = (id: number, more: Partial<RoomGame> = {}): RoomGame => ({ ...game, id, round: id, ...more });
const recordOf = (g: RoomGame, more: Partial<IStoredGameRecord> = {}) =>
  ({
    id: `r${g.id}`,
    updatedAt: `2026-01-0${g.id}`,
    package: directorDefinition(TOURNAMENT, room, g, [['Ada'], ['Bo']]),
    events: [],
    ...more,
  }) as unknown as IStoredGameRecord;
const finished = {
  completedAt: '2026-01-05',
  finalQbj: {},
  finalScore: { left: 200, right: 100 },
} as Partial<IStoredGameRecord>;

function show(
  state: Partial<LinkState> & { games?: RoomGame[] } = {},
  props: Partial<DirectorRoomProps> = {},
  link: Partial<RoomLink> = {},
  failed = false,
  roomProps?: Partial<DirectorRoomProps['room']>,
) {
  const { games = [at(1)], ...rest } = state;
  const all: DirectorRoomProps = {
    room: {
      link: { tournamentId: TOURNAMENT, delivered: () => true, ...link } as RoomLink,
      failed,
      state: {
        status: 'connected',
        room: { ...room, games } as RoomState,
        unsent: 0,
        call: null,
        version: null,
        durable: true,
        staffed: false,
        staff: null,
        acts: 0,
        problem: null,
        ...rest,
      },
      news: null,
      settle: async () => {},
      ...(roomProps ?? {}),
      leave: async () => {},
      join: async () => null,
    },
    records: [],
    notice: '',
    onStart: vi.fn(async () => {}),
    onOpen: vi.fn(async () => {}),
    onCarryOn: vi.fn(async () => true),
    onFix: vi.fn(async () => {}),
    onSend: vi.fn(),
    onSent: vi.fn(),
    onOther: vi.fn(),
    onTypeCode: vi.fn(),
    onLeave: vi.fn(),
    ...props,
  };
  render(<DirectorRoom {...all} />);
  return all;
}
afterEach(() => localStorage.clear());
const button = (name: string | RegExp) => screen.getByRole('button', { name });

describe('a room that came from a link', () => {
  const alone = { status: 'link' as const, version: 2 };
  const never = { delivered: () => false };
  it('says which link it is, and does not promise to send anything', () => {
    show({ ...alone, unsent: 9 }, { records: [recordOf(at(1), finished)] }, never);
    expect(screen.getByText('Link version 2')).toBeInTheDocument();
    expect(screen.getByText(/The director does not have it yet/)).toBeInTheDocument();
    expect(screen.queryByText(/Sends when|reconnect/)).toBeNull();
    expect(document.querySelectorAll('.is-primary')).toHaveLength(1);
    expect(document.querySelector('.is-primary')).toHaveTextContent('Send result');
  });
  it('asks for one of the ways the director set up, even one that is usually spare', () => {
    const send = {
      form: null,
      email: { to: 'td@example.org', always: false },
      folder: { to: 'https://drive.example/x', always: false },
      note: null,
    };
    const props = show(
      { ...alone, room: { ...room, games: [at(1)], send } },
      { records: [recordOf(at(1), finished)] },
      never,
    );
    expect(screen.getByRole('heading', { name: 'Email the result to the director' })).toBeInTheDocument();
    expect(button('Send it now by shared folder')).toBeEnabled();
    fireEvent.click(button('Send result'));
    expect(props.onSend).toHaveBeenCalledWith(expect.anything(), 'email');
  });
  it('can be left without a warning once every game was sent', () => {
    const fileSent = { how: 'copied' as const, at: '2026-01-06', to: [] };
    show({ ...alone, unsent: 9 }, { records: [recordOf(at(1), { ...finished, fileSent })] }, never);
    fireEvent.click(button('Done'));
    fireEvent.click(button('Leave this room'));
    expect(button('Leave')).toBeEnabled();
    expect(screen.getByText(/open the room’s link again/)).toBeInTheDocument();
  });
  it.each([
    [{ kind: 'damaged' as const }, /Part of that room link is missing/],
    [{ kind: 'newer' as const }, /newer version of QBSheet/],
    [
      { kind: 'older' as const, copy: { version: 1 } as never },
      /That link is version 1.*already has version 2/,
    ],
  ])('says what became of a link that did not open: %j', (news, words) => {
    show(alone, {}, {}, false, { news });
    expect(screen.getByText(words)).toBeInTheDocument();
  });
  it('asks before it changes rooms', () => {
    const settle = vi.fn(async () => {});
    const copy = { room: { ...room, room: 'Room 9' } } as never;
    show(alone, {}, {}, false, { news: { kind: 'another-room', copy }, settle });
    fireEvent.click(button(/^Stay in/));
    expect(settle).toHaveBeenCalledWith(false);
    fireEvent.click(button('Change to Room 9'));
    expect(settle).toHaveBeenCalledWith(true);
  });
});

describe('which game is next', () => {
  it('says which division each game is in, since a room can have another one next round', () => {
    show({ games: [at(1, { division: 'JV' }), at(2, { division: 'Varsity' })] });
    expect(screen.getByRole('heading', { name: 'Round 1, JV' })).toBeTruthy();
    expect(screen.getByText('Round 2, Varsity')).toBeTruthy();
    expect(
      directorDefinition(TOURNAMENT, room, at(1, { division: 'JV' }), [['Ada'], ['Bo']])?.round.name,
    ).toBe('Round 1, JV');
  });
  it('does not let a game the director called off stand in the way', () => {
    const games = [at(1, { state: 'off' }), at(2)];
    const { now, done } = roomGames(games, [recordOf(games[0])], TOURNAMENT, null);
    expect(now?.id).toBe(2);
    expect(done.map((g) => g.id)).toEqual([1]);
  });
  it('lets a later round be scored when an earlier one was never played here', () => {
    const games = [at(1), at(2), at(3)];
    expect(roomGames(games, [], TOURNAMENT, null).now?.id).toBe(1);
    expect(roomGames(games, [], TOURNAMENT, 3).now?.id).toBe(3);
  });
  it('comes back to a game in progress, and keeps one that was moved away', () => {
    const games = [at(1), at(2)];
    const { now, moved } = roomGames(games, [recordOf(at(2)), recordOf(at(4))], TOURNAMENT, null);
    expect(now?.id).toBe(2);
    expect(moved.map((r) => r.id)).toEqual(['r4']);
  });
  it('tells the scorer what the director did to the game on screen', () => {
    const record = recordOf(at(2));
    expect(newsAbout(undefined, record)).toBeNull();
    expect(newsAbout([at(1), at(2)], record)).toBeNull();
    expect(newsAbout([at(1)], record)?.title).toMatch(/no longer in this room/);
    expect(newsAbout([{ ...at(2), state: 'off' }], record)?.title).toMatch(/called this game off/);
    const scored: RoomGame[] = [{ ...at(2), state: 'accepted' }];
    expect(newsAbout(scored, record)?.title).toMatch(/already has a score/);
    expect(newsAbout(scored, { ...record, finalQbj: {} } as never)).toBeNull();
  });
  it('never opens a scoresheet for a game between other teams', () => {
    const teams: RoomGame['teams'] = [
      { id: 90, name: 'Newcomers', players: [] },
      { id: 91, name: 'Others', players: [] },
    ];
    const old = recordOf(at(1));
    const { now, mine, moved } = roomGames([at(1, { teams })], [old], TOURNAMENT, null);
    expect([now?.id, mine.size, moved]).toEqual([1, 0, [old]]);
    expect(newsAbout([at(1, { teams })], old)?.title).toMatch(/no longer in this room/);
  });
});

describe('the room screen', () => {
  it.each<[LinkStatus, RegExp, string]>([
    ['refused', /can no longer use this room/, 'Scan code'],
    ['version', /page is out of date/, 'Reload'],
    ['elsewhere', /open in another tab/, 'Use this tab'],
    ['none', /not in a room/, 'Scan code'],
  ])('offers the way on when the connection is %s', (status, text, action) => {
    show({ status });
    expect(screen.getByText(text)).toBeInTheDocument();
    expect(button(action)).toBeEnabled();
  });
  it('says who has to update when that is the director', () => {
    show({ status: 'director-old' });
    expect(screen.getByText(/older version of QBSheet.*Tell the director. You can keep/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reload' })).toBeNull();
  });
  it('shows what the director said until somebody has read it', () => {
    const read = vi.fn(async () => {});
    const messages = [
      { at: 1, text: 'Lunch is at 12:30.', seen: true },
      { at: 2, text: 'Skip tossup 14.', seen: false },
    ];
    const state = { ...room, games: [at(1)], messages };
    show({}, {}, { read }, false, {
      state: {
        status: 'connected',
        room: state,
        unsent: 0,
        call: null,
        version: null,
        durable: true,
        staffed: false,
        staff: null,
        acts: 0,
        problem: null,
      },
    });
    expect(screen.queryByText('Lunch is at 12:30.')).toBeNull();
    expect(screen.getByText('Skip tossup 14.')).toBeInTheDocument();
    fireEvent.click(button('OK'));
    expect(read).toHaveBeenCalledWith(2);
    const alerts = messageAlerts(state, () => {});
    expect(alerts.map((a) => a.body)).toEqual(['Skip tossup 14.']);
  });
  it('does not say to keep scoring before the room has ever been reached', () => {
    show({ status: 'offline', room: null });
    expect(screen.getByText(/cannot reach the director’s computer/)).toBeInTheDocument();
    expect(screen.queryByText(/Keep scoring/)).toBeNull();
    expect(button('Scan code')).toBeEnabled();
  });
  it('says so when the room could not be opened at all', () => {
    show({ status: 'none', room: null }, {}, {}, true);
    expect(button('Reload')).toBeEnabled();
  });
  it('takes the room over from another tab', () => {
    const takeOver = vi.fn();
    show({ status: 'elsewhere' }, {}, { takeOver });
    fireEvent.click(button('Use this tab'));
    expect(takeOver).toHaveBeenCalled();
  });
  it('can always be left, and says first what would not be sent', () => {
    const props = show({ unsent: 3 }, { records: [recordOf(at(1))] });
    fireEvent.click(button('Leave this room'));
    const dialog = screen.getByRole('dialog', { name: 'Leave Room 1?' });
    expect(within(dialog).getByText(/does not have everything/)).toBeInTheDocument();
    expect(within(dialog).getByText(/One game here is not finished/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Leave without sending' }));
    expect(props.onLeave).toHaveBeenCalled();
  });
  it('says when a game did not open', async () => {
    show({}, { onStart: async () => Promise.reject(new Error('no')) });
    fireEvent.click(button('Start round 1'));
    expect(await screen.findByText(/did not open/)).toBeInTheDocument();
    expect(button('Start round 1')).toBeEnabled();
  });
  it('names the team that has no players', () => {
    const [left, right] = game.teams;
    show({ games: [at(1, { teams: [left, { ...right, players: [] }] })] });
    expect(screen.getByText('Type at least one player for Riverton.')).toBeInTheDocument();
  });
  it('shows the players Director has, and boxes only for a team without any', () => {
    const [left, right] = game.teams;
    const { onStart } = show({ games: [at(1, { teams: [left, { ...right, players: [] }] })] });
    expect(screen.getByText(left.players[0])).toBeInTheDocument();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Bo\nBo\n Cy ' } });
    expect(screen.getAllByRole('textbox')).toHaveLength(1);
    fireEvent.click(button('Change players'));
    expect(screen.getAllByRole('textbox')).toHaveLength(2);
    fireEvent.click(button('Start round 1'));
    expect(onStart).toHaveBeenCalledWith(expect.anything(), [left.players, ['Bo', 'Cy']]);
  });
  it('lets another round be scored first', () => {
    show({ games: [at(1), at(2)] });
    fireEvent.click(button(/^Round 2/));
    fireEvent.click(button('Score this round now'));
    expect(screen.getByRole('heading', { name: 'Round 2' })).toBeInTheDocument();
  });
  it('says when a fixed game was not submitted again', () => {
    const g = at(1, { state: 'accepted' });
    const props = show({ games: [g] }, { records: [recordOf(g, { ...finished, unsubmittedChange: true })] });
    expect(screen.getByText(/changed this game but did not submit it/)).toBeVisible();
    fireEvent.click(button(/^Round 1/));
    fireEvent.click(button('Finish fixing it'));
    expect(props.onFix).toHaveBeenCalled();
  });
  it('asks for another score when the director turned one down', () => {
    const g = at(1, { state: 'again' });
    const props = show({ games: [g, at(2)] }, { records: [recordOf(g, finished)] });
    expect(screen.getByRole('heading', { name: 'Needs a new score' })).toBeInTheDocument();
    expect(screen.getByText(/needs a new score\. Fix this game/)).toBeInTheDocument();
    expect(screen.queryByText('The director has this result')).toBeNull();
    expect(button('Start round 2')).toBeEnabled();
    fireEvent.click(button(/^Round 1/));
    fireEvent.click(button('Fix a mistake'));
    expect(props.onFix).toHaveBeenCalled();
  });
  it('carries on a game another device began, and says when Director cannot send it', async () => {
    const onCarryOn = vi.fn(async () => false);
    show({ games: [at(1, { begun: true })] }, { onCarryOn });
    fireEvent.click(button('Carry on with this game'));
    expect(await screen.findByText(/did not send the game/)).toBeInTheDocument();
    await waitFor(() => expect(button('Carry on with this game')).toBeEnabled());
    fireEvent.click(button('Start again from the first tossup'));
    expect(button('Start round 1')).toBeEnabled();
  });
});

describe('carrying on from another device', () => {
  it('keeps the rules the game began with', () => {
    const changed = { ...room, rules: { ...room.rules, tossups: 24, power: 20 } };
    const formatOf = (state: RoomState, g: RoomGame) =>
      directorDefinition(TOURNAMENT, state, g, [['Ada'], ['Bo']])?.scorekeeperFormat;
    expect(formatOf(changed, at(1, { rules: room.rules }))).toEqual(formatOf(room, at(1)));
    expect(formatOf(changed, at(2))).not.toEqual(formatOf(room, at(2)));
  });
  it('brings the scoring and everyone it names', () => {
    const event = (id: string, more: object) => ({ id, questionNumber: 1, ...more }) as unknown as ScoreEvent;
    const added = event('a', { type: 'roster-add', team: 'left', playerName: 'Late' });
    const buzz = event('b', { type: 'tossup-buzz', team: 'left', playerName: 'Renamed' });
    const late = event('c', { type: 'tossup-buzz', team: 'left', playerName: 'Late' });
    const ops: Op[] = [
      { op: 'begin', teams: [1, 2], rules: room.rules, at: 77 },
      { op: 'roster', team: 1, players: ['Ada'] },
      { op: 'add', event: added, after: null },
      { op: 'add', event: buzz, after: 'a' },
      { op: 'add', event: late, after: 'b' },
      { op: 'remove', id: 'nothing' },
    ];
    expect(carriedGame(game, ops)).toEqual({
      players: [['Ada', 'Renamed'], ['Bo']],
      events: [added, buzz, late],
      // The device carrying on begins its own attempt later than this.
      began: 77,
    });
  });
});

describe('after a game', () => {
  const send = {
    form: { to: 'https://forms.example/1', always: true },
    email: { to: 'td@example.org', always: false },
    folder: null,
    note: 'Bring the packet back.',
  };
  const pack = async () => null;
  const games = [at(1), at(2)];
  const done = recordOf(at(1), finished);
  const inRoom = (more: Partial<RoomState>) => ({ ...room, games, ...more }) as RoomState;

  const panel = () => screen.queryByRole('region', { name: 'Round 1 is finished' });

  it('asks only for what the director wants every time, then goes on to the next round', () => {
    show({ room: inRoom({ send }) }, { records: [done] }, { pack });
    expect(panel()).toHaveTextContent('The director has this result');
    expect(panel()).toHaveTextContent('Google Form');
    expect(panel()).toHaveTextContent('Bring the packet back.');
    expect(screen.queryByRole('button', { name: /^Send/ })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Round 2' })).toBeNull();
    fireEvent.click(button('Go to round 2'));
    expect(panel()).toBeNull();
    expect(screen.getByRole('heading', { name: 'Round 2' })).toBeInTheDocument();
    expect(screen.getByText(/Still to do: Google Form/)).toBeVisible();
  });
  it('asks for one thing at a time, and any of them first', () => {
    const both = { ...send, email: { to: 'td@example.org', always: true } };
    const { onSend } = show({ room: inRoom({ send: both }) }, { records: [done] }, { pack });
    const main = () => document.querySelectorAll('.is-primary');
    expect(main()).toHaveLength(1);
    expect(main()[0]).toHaveTextContent('Copy and open form');
    fireEvent.click(button('Do this first: Email the result to the director'));
    expect(main()).toHaveLength(1);
    fireEvent.click(button('Send result'));
    expect(onSend).toHaveBeenCalledWith(done, 'email');
  });
  it('adds the other ways when Director is out of reach', () => {
    const state = { status: 'offline' as const, room: inRoom({ send }) };
    const { onSend } = show(state, { records: [done] }, { pack, delivered: () => false });
    fireEvent.click(button('Send it now by email'));
    expect(onSend).toHaveBeenCalledWith(done, 'email');
  });
  it('remembers what was done until the result is fixed', () => {
    const sent = { how: 'copied' as const, at: '2026-01-06', to: ['form' as const] };
    show({ room: inRoom({ send }) }, { records: [{ ...done, fileSent: sent }] }, { pack });
    fireEvent.click(button('Go to round 2'));
    expect(screen.queryByText(/Still to do/)).toBeNull();
    // Nor after a reload.
    cleanup();
    show({ room: inRoom({ send }) }, { records: [{ ...done, fileSent: sent }] }, { pack });
    expect(panel()).toBeNull();
    cleanup();
    const fixed = { ...done, completedAt: '2026-01-07', fileSent: sent };
    show({ room: inRoom({ send }) }, { records: [fixed] }, { pack });
    fireEvent.click(button('Go to round 2'));
    expect(screen.getByText(/Still to do: Google Form/)).toBeInTheDocument();
  });
  it('gets back to the finished games after the last one', () => {
    show({ room: inRoom({ send, games: [at(1)] }) }, { records: [done] }, { pack });
    expect(screen.queryByText('Finished rounds')).toBeNull();
    fireEvent.click(button('Done'));
    expect(panel()).toBeNull();
    expect(screen.getByText('Finished rounds')).toBeInTheDocument();
    expect(button(/^Round 1/)).toBeInTheDocument();
  });
  it('does not open the form for a result that does not fit in it', async () => {
    // A result only this device can pack has nothing to paste.
    const side = (name: string) => ({ name, players: [] });
    const played = { ...done, setup: { left: side('Greenwood'), right: side('Riverton') } };
    const { onSent } = show({ room: inRoom({ send }) }, { records: [played] }, { pack });
    await waitFor(() => expect(panel()).toHaveTextContent('too long to paste'));
    expect(screen.queryByRole('button', { name: /open form/ })).toBeNull();
    expect(button('Download file')).toBeInTheDocument();
    expect(onSent).not.toHaveBeenCalled();
  });
  it('shows the score and one way on when the director asked for nothing', () => {
    const { onFix } = show({}, { records: [done] });
    expect(panel()).toHaveTextContent('200');
    expect(document.querySelectorAll('.is-primary')).toHaveLength(1);
    fireEvent.click(button('Fix a mistake'));
    expect(onFix).toHaveBeenCalledWith(done);
    fireEvent.click(button('Done'));
    expect(screen.getByText('No more games in this room.')).toBeInTheDocument();
    fireEvent.click(button(/^Round 1/));
    expect(within(screen.getByRole('dialog')).getByText('The director has this result')).toBeInTheDocument();
  });
});
