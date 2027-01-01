/**
 * A game's file gives back the game: its score, its statistics and everything that was ever done to it.
 *
 * The files made here are also read by Director's own tests in crates/qb-hub/tests/rooms.rs. To make them
 * again: `UPDATE_FIXTURE=1 npx vitest run tests/DirectorFiles.test.tsx`
 */
import { File as RealFile } from 'node:buffer';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { strToU8, zipSync } from 'fflate';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Op, RoomGame, RoomState } from '@qbsheet/hub-types';
import { CodeReader, pack, SECTION, type Labels, type Packed, type RoomLink } from '@qbsheet/link-client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { directorDefinition } from '../src/director-link/directorGame';
import { replay } from '../src/director-link/eventLog';
import { filledForm } from '../src/director-link/formLink';
import { gameFile } from '../src/director-link/gameFile';
import { GameWriter } from '../src/director-link/GameWriter';
import SendFileDialog from '../src/director-link/SendFileDialog';
import { copyText } from '../src/director-link/FormWay';
import type { SendBy } from '../src/director-link/ways';
import { openFile } from '../apps/director-v2/src/import/open';
import type { IStoredGameRecord } from '../src/game/GameStore';
import { portableQbj } from '../src/game/PortableQbj';
import { readQbjShape } from '../src/qbj/QbjSerialization';
import { buildResultMatch } from '../src/qbj/QbjResult';
import deriveGame from '../src/scoring/deriveGame';
import type { ScoreEvent } from '../src/scoring/ScoreEvents';
import { gameDefinitionFixture } from './support/directorLink';

const TOURNAMENT = '01'.repeat(32);
const LONG = 'Bartholomew Featherstonehaugh-Cholmondeley Consolidated Academy of “Größe” 東京 🎓 A';
const left = ['Ada', 'María José de la Cruz y Fernández-Ōkubo', 'Cy "Ace" O’Neil', 'Di'];
const right = ['Bo', 'Wren', 'Xi', 'Yael'];
const game: RoomGame = {
  ...gameDefinitionFixture.game,
  teams: [
    { id: 1, name: 'Greenwood', players: left },
    { id: 2, name: LONG, players: right },
  ],
};
const room: RoomState = { ...gameDefinitionFixture.room, games: [game] };
const found = directorDefinition(TOURNAMENT, room, game, [left, right]);
if (!found) throw new Error('these rules are playable');
const definition = found;
const format = definition.scorekeeperFormat;
const setup = { left: { name: 'Greenwood', players: left }, right: { name: LONG, players: right } };

/** Twenty tossups level at the end, overtime, substitutions, a late player, protests and a voided question. */
function longGame(): ScoreEvent[] {
  let n = 0;
  const events: ScoreEvent[] = [];
  const add = (e: Record<string, unknown>) => events.push({ id: `e${++n}`, ...e } as unknown as ScoreEvent);
  for (let q = 1; q <= 20; q++) {
    const team = q % 2 ? 'left' : 'right';
    const playerName = (q % 2 ? left : right)[q % 3];
    if (q === 8) add({ type: 'roster-add', questionNumber: q, team: 'left', playerName: 'Late Larry' });
    if (q === 9)
      add({ type: 'substitution', questionNumber: q, team: 'left', activePlayers: [left[0], 'Late Larry'] });
    if (q === 15) add({ type: 'substitution', questionNumber: q, team: 'left', activePlayers: left });
    if (q % 7 === 0) {
      add({ type: 'tossup-dead', questionNumber: q });
      continue;
    }
    if (q === 10)
      add({ type: 'tossup-buzz', questionNumber: q, team: 'left', playerName: 'Ada', answerTypeIndex: 2 });
    add({
      type: 'tossup-buzz',
      questionNumber: q,
      team,
      playerName: q === 9 ? 'Ada' : playerName,
      answerTypeIndex: q % 5 ? 1 : 0,
    });
    add({
      type: 'bonus',
      questionNumber: q,
      team,
      parts: [10, q % 3 ? 0 : 10, 0].map((controlledPoints) => ({ controlledPoints })),
    });
  }
  add({
    type: 'protest',
    questionNumber: 12,
    team: 'right',
    subject: 'tossup-answer',
    description: 'Said “Größe”\nnot “Grosse”',
    status: 'upheld',
    resolution: 'Accepted',
  });
  const { left: a, right: b } = deriveGame(format, setup as never, events);
  const behind = a.points < b.points ? 'left' : 'right';
  const points = Math.abs(a.points - b.points);
  add({ type: 'adjustment', questionNumber: 20, team: behind, points, reason: 'Protest on 12' });
  add({ type: 'end-regulation', questionNumber: 20, lastRegulationQuestion: 20 });
  add({ type: 'begin-overtime', questionNumber: 21 });
  add({ type: 'tossup-buzz', questionNumber: 21, team: 'left', playerName: 'Di', answerTypeIndex: 2 });
  add({ type: 'tossup-buzz', questionNumber: 21, team: 'right', playerName: 'Yael', answerTypeIndex: 0 });
  add({ type: 'note', questionNumber: 20, text: 'Clock stopped: "fire drill" \\ 10 min' });
  return events;
}

/** Score it one press at a time, with mistakes fixed along the way, and keep what the log was given. */
async function scored(events: ScoreEvent[], finish: boolean) {
  const bodies: string[] = [];
  const log = {
    recorded: async () => [],
    record: async (_: number, ops: Op[]) => void bodies.push(JSON.stringify(ops)),
  };
  const writer = new GameWriter(log, game.id, format);
  for (let i = 1; i <= events.length; i++) {
    const sheet = events.slice(0, i);
    if (i % 6 === 0) {
      // The wrong player, then undone, then a question put in where it was missed.
      const wrong = { ...sheet[i - 1], id: `wrong${i}`, questionNumber: sheet[i - 1].questionNumber };
      await writer.events([...sheet.slice(0, -1), wrong], setup as never);
      await writer.events([...sheet.slice(0, 2), ...sheet.slice(3)], setup as never);
    }
    await writer.events(sheet, setup as never);
  }
  const derived = deriveGame(format, setup as never, events);
  const qbj = portableQbj(buildResultMatch({ definition, format, game: derived }), definition);
  if (finish) await writer.final(qbj, [derived.left.points, derived.right.points]);
  const record = {
    id: 'r',
    package: definition,
    setup,
    events,
    ...(finish && {
      completedAt: '2026-01-05',
      finalQbj: qbj,
      finalScore: { left: derived.left.points, right: derived.right.points },
    }),
  } as unknown as IStoredGameRecord;
  const link = {
    tournamentId: TOURNAMENT,
    delivered: () => false,
    getState: () => ({ room }),
    pack: async (g: number, labels: Labels, file?: object) =>
      pack(
        {
          tournament: TOURNAMENT,
          game: g,
          log: 'log-of-the-game',
          device: 'device-1',
          ...labels,
          entries: bodies,
        },
        'k3y',
        file,
      ),
  } as unknown as RoomLink;
  return { record, link, derived, qbj };
}

describe.each([
  ['long', true],
  ['unfinished', false],
])('the file of a game that is %s', (name, finish) => {
  const events = finish ? longGame() : longGame().slice(0, 17);

  it('gives back the score, the statistics and the whole history', async () => {
    const { record, link, derived, qbj } = await scored(events, finish);
    const file = await gameFile(link, record);
    expect(file.name).toMatch(finish ? /^R02_Room-1_Greenwood_vs_.*\.qbj$/ : /_not-finished\.qbj$/);
    const at = path.resolve(`crates/qb-hub/tests/files/${name}.qbj`);
    if (process.env.UPDATE_FIXTURE) writeFileSync(at, file.text);
    expect(readFileSync(at, 'utf8')).toBe(file.text);

    const packed = (JSON.parse(file.text) as Record<string, Packed>)[SECTION];
    const ops = packed.entries.flatMap((b) => JSON.parse(b) as Op[]);
    expect(replay(ops)).toEqual(events);
    expect(ops.filter((o) => o.op === 'remove').length).toBeGreaterThan(0);
    const again = deriveGame(format, setup as never, replay(ops));
    expect(again).toEqual(derived);
    expect(again.tossupsRead).toBe(finish ? 21 : 8);
    expect(again.right.points - again.left.points).toBe(finish ? 20 : 15);
    const final = ops.find((o) => o.op === 'final');
    expect(final?.op === 'final' && final.qbj).toEqual(finish && qbj);
  });

  it('names who was in the room, as the finished result does', async () => {
    const { record, link } = await scored(events, finish);
    const staffed = { ...record, finalQbj: { moderator: 'Ms. Reed', scorekeeper: 'Sam' } };
    const { text } = await gameFile(link, staffed);
    const { objects } = JSON.parse(text) as { objects: { type?: string }[] };
    expect(objects.find((o) => o.type === 'Match')).toMatchObject({
      moderator: 'Ms. Reed',
      scorekeeper: 'Sam',
    });
  });

  it('is an ordinary QBJ file to everything else', async () => {
    const { record, link } = await scored(events, finish);
    const { text } = await gameFile(link, record);
    const file = JSON.parse(text) as Record<string, unknown>;
    const parsed = readQbjShape(file);
    expect(parsed).toMatchObject({ ok: true, value: { kind: 'serialized', document: { version: '2.1.1' } } });
    expect(Object.keys(file)).toEqual(['version', 'objects', SECTION]);
    expect(JSON.stringify(parsed)).toContain('Tournament');
    // YellowFruit stops at any null in a file, and some readers index every `id` they meet.
    const visit = (v: unknown, path: string): void => {
      expect(v, path).not.toBeNull();
      if (typeof v === 'object')
        for (const [k, x] of Object.entries(v as object)) {
          if (path.startsWith(SECTION)) expect(k).not.toMatch(/^(id|\$ref|objects)$/);
          visit(x, path ? `${path}.${k}` : k);
        }
    };
    visit(file, '');
  });
});

describe('the Send result window', () => {
  afterEach(() => vi.unstubAllGlobals());
  const show = async (
    agent: string,
    share?: () => Promise<void>,
    send: RoomState['send'] = undefined,
    way: SendBy | undefined = send ? undefined : 'file',
  ) => {
    const { record, link } = await scored(longGame(), true);
    const shared: File[] = [];
    vi.stubGlobal(
      'navigator',
      Object.assign(Object.create(navigator), {
        ...(share && {
          canShare: () => true,
          share: (d: ShareData) => {
            shared.push(...(d.files ?? []));
            return share();
          },
        }),
      }),
    );
    Object.defineProperty(navigator, 'userAgent', { value: agent, configurable: true });
    const onSent = vi.fn();
    const asked = { ...link, getState: () => ({ room: { ...room, send } }) } as unknown as RoomLink;
    render(<SendFileDialog link={asked} record={record} onSent={onSent} way={way} onClose={vi.fn()} />);
    if (way && way !== 'code' && way !== 'form')
      await waitFor(() => expect(screen.getByRole('button', { name: /^Download/ })).toBeEnabled());
    return { shared, onSent };
  };

  it('shares a .qbj, and never claims it arrived', async () => {
    const { shared, onSent } = await show('Safari/605', async () => {});
    fireEvent.click(screen.getByRole('button', { name: 'Share file' }));
    await screen.findByText('Shared. The game stays on this device.');
    expect(shared[0].name).toMatch(/\.qbj$/);
    expect(onSent).toHaveBeenCalledWith('shared', undefined);
    expect(document.body.textContent).not.toMatch(/Director has|received/);
  });
  it('shares a text file from Chrome, which refuses any other', async () => {
    const { shared } = await show('Chrome/140 Safari/537', async () => {});
    fireEvent.click(screen.getByRole('button', { name: 'Share file' }));
    await waitFor(() => expect(shared[0]?.name).toMatch(/\.qbj\.txt$/));
  });
  it('says nothing when the share menu is closed, and offers the download when sharing fails', async () => {
    const fail = vi.fn<() => Promise<void>>();
    fail.mockRejectedValueOnce(new DOMException('', 'AbortError'));
    fail.mockRejectedValueOnce(new DOMException('', 'NotAllowedError'));
    const { onSent } = await show('Safari/605', fail);
    fireEvent.click(screen.getByRole('button', { name: 'Share file' }));
    await waitFor(() => expect(fail).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Share file' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Download it instead');
    expect(screen.queryByRole('button', { name: 'Share file' })).toBeNull();
    expect(onSent).not.toHaveBeenCalled();
  });
  it('shows the whole game as codes that Director’s scanner puts back together', async () => {
    const { onSent } = await show('Safari/605', undefined, undefined, 'code');
    const { record, link } = await scored(longGame(), true);
    const { codes, copy } = await gameFile(link, record);
    expect(await screen.findByRole('img')).toHaveAccessibleName(
      `Code for this game, in ${codes?.length} parts that take turns`,
    );
    const reader = new CodeReader();
    const reads = codes?.map((c) => reader.add(c));
    expect(copy?.endsWith(reads?.at(-1)?.text ?? 'nothing')).toBe(true);
    expect(onSent).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'It was scanned' }));
    expect(onSent).toHaveBeenCalledWith('scanned', undefined);
    expect(document.body.textContent).not.toMatch(/director has|received/i);
  });
  it('asks which way, then shows only the steps for it', async () => {
    const send = {
      form: { to: 'https://forms.example/1', always: true },
      email: { to: 'td@example.org', always: true },
      folder: { to: 'https://drive.example/x', always: false },
      note: null,
    };
    const { onSent } = await show('Safari/605', undefined, send);
    const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
    expect(screen.queryByRole('button', { name: 'Download' })).toBeNull();
    press(/^Email/);
    expect(document.querySelectorAll('.is-primary')).toHaveLength(1);
    press('Send it another way');
    press('Shared folder');
    expect(screen.getByRole('link', { name: 'Open the folder' })).toHaveAttribute(
      'href',
      'https://drive.example/x',
    );
    press('Send it another way');
    press(/^Another way/);
    expect(await screen.findByRole('button', { name: 'Copy it as text' })).toBeEnabled();
    expect(onSent).not.toHaveBeenCalled();
  });
  it('goes from the download to the email', async () => {
    const send = { form: null, email: { to: 'td@example.org', always: true }, folder: null, note: null };
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} }));
    const { onSent } = await show('Safari/605', undefined, send, 'email');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Download' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Download' }));
    expect(onSent).toHaveBeenCalledWith('downloaded', 'email');
    expect(screen.getByRole('link', { name: 'Write the email' })).toHaveAttribute(
      'href',
      expect.stringMatching(/^mailto:td@example\.org\?subject=Round%202/),
    );
  });
  it('shows only the way that was picked', async () => {
    const send = {
      form: null,
      email: { to: 'td@example.org', always: true },
      folder: { to: 'https://drive.example/x', always: true },
      note: null,
    };
    const { onSent } = await show('Safari/605', async () => {}, send, 'folder');
    expect(screen.queryByText(/td@example\.org/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Share file' }));
    await waitFor(() => expect(onSent).toHaveBeenCalledWith('shared', 'folder'));
  });
  const fill = { result: '13', room: '11', round: '12' };
  const to = 'https://docs.google.com/forms/d/e/1a2b/viewform?usp=header';
  it('opens the form with a whole game already in it', async () => {
    const { record, link } = await scored(longGame(), true);
    const file = await gameFile(link, record);
    const opened = new URL(filledForm({ to, always: true, fill }, file) ?? '');
    expect(opened.origin + opened.pathname).toBe('https://docs.google.com/forms/d/e/1a2b/viewform');
    expect(Object.fromEntries(opened.searchParams)).toEqual({
      usp: 'pp_url',
      'entry.11': 'Room 1',
      'entry.12': '2',
      'entry.13': file.copy,
    });
    // Only the questions this form has.
    const only = new URL(filledForm({ to, always: true, fill: { result: '13' } }, file) ?? '');
    expect([...only.searchParams.keys()]).toEqual(['usp', 'entry.13']);
    // Google refuses a longer address, so that game is pasted.
    expect(filledForm({ to, always: true, fill }, { ...file, copy: 'x'.repeat(7500) })).toBeNull();
    expect(filledForm({ to, always: true }, file)).toBeNull();
    // An address no browser can read is pasted too, rather than breaking the screen.
    expect(filledForm({ to: 'https://[broken]/form', always: true, fill }, file)).toBeNull();
  });
  it('asks for nothing but Submit when the form fills itself in', async () => {
    const page = vi.fn(() => null);
    vi.stubGlobal('open', page);
    const send = { form: { to, always: true, fill }, email: null, folder: null, note: null };
    const { onSent } = await show('Safari/605', undefined, send, 'form');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Open the form' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Open the form' }));
    expect(onSent).toHaveBeenCalledWith('filled', 'form');
    expect(page).toHaveBeenCalledWith(expect.stringContaining('entry.13=QBSheet+result'), '_blank');
    expect(screen.getByText(/Press Submit there/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open the form' })).toHaveAttribute(
      'href',
      expect.stringContaining('entry.13='),
    );
    expect(document.body.textContent).not.toMatch(/director has|received|submitted/i);
  });
  it('copies the whole game as text that fits a form', async () => {
    const { record, link } = await scored(longGame(), true);
    const { copy } = await gameFile(link, record);
    expect(copy).toMatch(
      /^QBSheet result: Round 2, Room 1\nGreenwood \d+, .*\n\[\[QBSHEET1:[A-Za-z0-9+/=]+\]\]$/u,
    );
    expect(copy?.length).toBeLessThan(6000);
  });
  it('still copies where the browser has no clipboard, as when Director serves this page', async () => {
    vi.stubGlobal('navigator', {});
    let copied = '';
    document.execCommand = vi.fn(() => {
      copied = document.querySelector('textarea')?.value ?? '';
      return true;
    });
    expect(await copyText('a result')).toBe(true);
    expect(copied).toBe('a result');
    expect(document.querySelector('textarea')).toBeNull();
  });
});

describe('what a director drops', () => {
  // The test page's own File does not keep bytes as they are.
  const open = (f: RealFile) => openFile(f as unknown as File);
  const file = (name: string, parts: Record<string, string>) => {
    const bytes = zipSync(Object.fromEntries(Object.entries(parts).map(([n, t]) => [n, strToU8(t)])));
    return new RealFile([bytes], name);
  };
  it('takes a form’s responses and a folder out of the zip Google puts them in', async () => {
    const folder = {
      'Results/a.qbj': '{"a":1}',
      'Results/é.csv': 'x,ß',
      '__MACOSX/a.qbj': '!',
      'Results/.DS_Store': '!',
    };
    expect(await open(file('Results.zip', folder))).toEqual([
      { name: 'a.qbj', text: '{"a":1}' },
      { name: 'é.csv', text: 'x,ß' },
    ]);
  });
  it('says what to do with a file it cannot read', async () => {
    const [word] = await open(file('Notes.docx', { '[Content_Types].xml': '', 'word/document.xml': 'x' }));
    expect(word).toMatchObject({ problem: expect.stringContaining('paste it here') });
    const [broken] = await open(new RealFile(['PK\u0003\u0004 and nothing else'], 'cut.zip'));
    expect(broken).toMatchObject({ problem: expect.stringContaining('could not be opened') });
    expect(await open(new RealFile(['PK'], 'notes.txt'))).toEqual([{ name: 'notes.txt', text: 'PK' }]);
  });
});
