/** @vitest-environment jsdom */

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, test } from 'vitest';
import { setupFromPackage } from '../src/app/App';
import {
  operatorNameAskedStorageKey,
  operatorNameStorageKey,
  readOperatorName,
  writeOperatorName,
} from '../src/app/OperatorIdentity';
import SettingsDialog from '../src/app/SettingsDialog';
import {
  loadAppearance,
  loadTextSize,
  resetDisplayPreferences,
  setAppearance,
} from '../src/app/displayPreference';
import { GameStore, IStoredGameRecord } from '../src/game/GameStore';
import { openRecordStore } from '../src/persistence/GameDatabase';
import { buildLabel } from '../src/pwa/BuildVersion';
import {
  keyboardActionLabels,
  keyboardSeatNumbers,
  keyboardShortcutLabels,
} from '../src/scorer/KeyboardScoring';
import {
  keyboardEnabled,
  loadKeyboardEnabled,
  resetKeyboardPreference,
  setKeyboardEnabled,
} from '../src/scorer/keyboardPreference';
import useKeyboardEnabled from '../src/scorer/useKeyboardEnabled';
import { openApp, openGameFile, startLineups } from './appHarness';
import { validPackage } from './packages';

/**
 * When the seeded game finished, relative to whenever this suite runs.
 *
 * These were fixed dates in August 2026, and both of the things that age a completed game are
 * measured against the real clock: `GameStore.prune` drops a record past
 * `completedGameRetentionMs`. So the
 * suite passed for a week and then failed everywhere, asserting that a game it had just seeded was
 * still there while the application correctly pruned it as a fortnight old.
 *
 * Nothing here asserts the literal timestamps -- they are only written -- so the fix is to seed a
 * game that finished a minute ago instead of one that finished last week.
 */
const completedAt = new Date(Date.now() - 60_000).toISOString();
const qbjDownloadedAt = new Date(Date.now() - 50_000).toISOString();
const handoffAcknowledgedAt = new Date(Date.now() - 40_000).toISOString();

async function seedCompletedGame(): Promise<IStoredGameRecord> {
  const packageValue = validPackage();
  const store = new GameStore(await openRecordStore<IStoredGameRecord>());
  const record = await store.create({
    package: packageValue,
    setup: setupFromPackage(packageValue),
    connected: false,
  });
  return (await store.update(record.id, {
    completedAt,
    finalQbj: { type: 'Match' },
    finalScore: { left: 10, right: 0 },
  })) as IStoredGameRecord;
}

function defaultSettingsProps(overrides: Partial<React.ComponentProps<typeof SettingsDialog>> = {}) {
  return {
    operatorName: '',
    onOperatorNameChange: () => undefined,
    onResetDevicePreferences: () => undefined,
    onReadiness: () => undefined,
    onClose: () => undefined,
    ...overrides,
  };
}

function KeyboardSubscriber() {
  const enabled = useKeyboardEnabled();
  return <output aria-label="Keyboard subscriber">{enabled ? 'on' : 'off'}</output>;
}

async function openSettings(): Promise<HTMLElement> {
  const cog = await screen.findByRole('button', { name: 'Settings' });
  fireEvent.click(cog);
  return screen.getByRole('dialog', { name: 'Settings' });
}

/**
 * Follow one of the root's navigation rows into the subview behind it.
 *
 * The rows are matched by a leading-label pattern because the whole row is the button now: its
 * accessible name is the label followed by whatever the current value happens to be.
 */
function openSettingsView(label: string, title: string): HTMLElement {
  const dialog = screen.getByRole('dialog', { name: 'Settings' });
  fireEvent.click(within(dialog).getByRole('button', { name: new RegExp(`^${label}`) }));
  return screen.getByRole('dialog', { name: title });
}

beforeEach(() => {
  setKeyboardEnabled(false);
  resetKeyboardPreference();
  resetDisplayPreferences();
});

describe('homepage Settings entry and scorekeeper identity', () => {
  test('the cog opens Settings instead of the old single-purpose editor', async () => {
    await openApp();

    const dialog = await openSettings();
    expect(within(dialog).getByText('Scoring')).toBeInTheDocument();
    expect(within(dialog).getByText('This device')).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Your name' })).toBeNull();
  });

  test('the root is a summary and a set of doors, with the detail behind them rather than on it', async () => {
    writeOperatorName('Gibson Bell');
    await openApp();

    const dialog = await openSettings();
    for (const name of [
      /^Your name\s*Gibson Bell$/,
      /^Appearance\s*Match device · Standard$/,
      /^Recovery\s*Protected$/,
      'Check this device',
      'Advanced',
    ]) {
      expect(within(dialog).getByRole('button', { name })).toBeInTheDocument();
    }
    expect(within(dialog).getByRole('switch', { name: 'Keyboard scoring' })).toBeInTheDocument();

    // Everything those rows lead to has left the root: the two display controls, the recovery
    // explanation and its management actions, and the destructive reset.
    expect(within(dialog).queryByRole('radiogroup', { name: 'Appearance' })).toBeNull();
    expect(within(dialog).queryByRole('radiogroup', { name: 'Text size' })).toBeNull();
    expect(within(dialog).queryByText('Automatic protection')).toBeNull();
    expect(within(dialog).queryByText('External backup')).toBeNull();
    expect(within(dialog).queryByRole('button', { name: /^View recovery status/ })).toBeNull();
    expect(within(dialog).queryByRole('button', { name: 'Reset device preferences…' })).toBeNull();
  });

  test('the name row is the whole target, and still the one focus lands on', async () => {
    await openApp();

    const dialog = await openSettings();
    const row = within(dialog).getByRole('button', { name: /^Your name\s*Not set$/ });
    expect(row).toHaveFocus();
    // Not a label with a small button beside it.
    expect(within(dialog).queryByRole('button', { name: 'Set name' })).toBeNull();
    expect(within(dialog).queryByRole('button', { name: 'Edit' })).toBeNull();

    fireEvent.click(row);
    expect(screen.getByRole('dialog', { name: 'Your name' })).toBeInTheDocument();
  });

  test('practice stays on the homepage and is not hidden in Settings', async () => {
    await openApp();

    expect(screen.getByRole('button', { name: 'Practice scoring' })).toBeInTheDocument();
    let dialog = await openSettings();
    expect(within(dialog).queryByRole('button', { name: 'Practice scoring' })).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close dialog' }));

    cleanup();
    await seedCompletedGame();
    await openApp();

    expect(screen.getByRole('button', { name: 'Practice scoring' })).toBeInTheDocument();
    dialog = await openSettings();
    expect(within(dialog).queryByRole('button', { name: 'Practice scoring' })).toBeNull();
  });

  test('a new device is not stopped to ask for a name; the homepage offers it', async () => {
    await openApp();
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: 'Add your name' }));
    expect(screen.getByRole('dialog', { name: 'Your name' })).toBeInTheDocument();
  });

  test('Not you opens the scorekeeper editor directly; Cancel does not mutate and Save updates the greeting', async () => {
    writeOperatorName('Gibson Bell');
    await openApp();

    fireEvent.click(await screen.findByRole('button', { name: 'Not you?' }));
    let dialog = screen.getByRole('dialog', { name: 'Your name' });
    const input = within(dialog).getByRole('textbox', { name: 'Your name (optional)' });
    fireEvent.change(input, { target: { value: 'Half typed' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(readOperatorName()).toBe('Gibson Bell');
    expect(screen.getByText('Hello, Gibson.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Not you?' }));
    dialog = screen.getByRole('dialog', { name: 'Your name' });
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Your name (optional)' }), {
      target: { value: 'Jamie Rivera' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(readOperatorName()).toBe('Jamie Rivera');
    expect(screen.getByText('Hello, Jamie.')).toBeInTheDocument();
  });
});

describe('shared keyboard preference and generic reference', () => {
  test('Settings and every existing subscriber update immediately in both directions and persist', () => {
    render(
      <>
        <SettingsDialog {...defaultSettingsProps()} />
        <KeyboardSubscriber />
      </>,
    );
    const toggle = screen.getByRole('switch', { name: 'Keyboard scoring' });
    expect(toggle).not.toBeChecked();

    fireEvent.click(toggle);
    expect(keyboardEnabled()).toBe(true);
    expect(loadKeyboardEnabled()).toBe(true);
    expect(screen.getByLabelText('Keyboard subscriber')).toHaveTextContent('on');

    act(() => setKeyboardEnabled(false));
    expect(toggle).not.toBeChecked();
    expect(screen.getByLabelText('Keyboard subscriber')).toHaveTextContent('off');

    act(() => setKeyboardEnabled(true));
    act(() => resetKeyboardPreference());
    expect(keyboardEnabled()).toBe(true);
  });

  test('the shortcut reference appears only once keyboard scoring is on', () => {
    render(<SettingsDialog {...defaultSettingsProps()} />);
    const dialog = screen.getByRole('dialog', { name: 'Settings' });
    expect(within(dialog).queryByRole('button', { name: 'Keyboard shortcuts' })).toBeNull();

    fireEvent.click(within(dialog).getByRole('switch', { name: 'Keyboard scoring' }));
    expect(within(dialog).getByRole('button', { name: 'Keyboard shortcuts' })).toBeInTheDocument();

    act(() => setKeyboardEnabled(false));
    expect(within(dialog).queryByRole('button', { name: 'Keyboard shortcuts' })).toBeNull();
  });

  test('the reference uses canonical keys and seats without claiming fixed point values', () => {
    render(<SettingsDialog {...defaultSettingsProps()} />);
    fireEvent.click(screen.getByRole('switch', { name: 'Keyboard scoring' }));
    fireEvent.click(screen.getByRole('button', { name: 'Keyboard shortcuts' }));
    const dialog = screen.getByRole('dialog', { name: 'Keyboard shortcuts' });

    expect(dialog).toHaveTextContent(keyboardSeatNumbers.left.join(', '));
    expect(dialog).toHaveTextContent(keyboardSeatNumbers.right.join(', '));
    expect(dialog).toHaveTextContent(`Seat then ${keyboardActionLabels.correct}`);
    expect(dialog).toHaveTextContent(`Seat then ${keyboardActionLabels.wrong}`);
    expect(dialog).toHaveTextContent(keyboardShortcutLabels.noBuzz);
    expect(dialog).toHaveTextContent(keyboardShortcutLabels.undo);
    expect(dialog).toHaveTextContent(keyboardShortcutLabels.redo);
    expect(dialog).toHaveTextContent(/point values depend on the tournament format/i);
    expect(dialog.textContent).not.toMatch(/[+-]\d+\s*(?:points?)?/i);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Back to Settings' }));
    expect(screen.getByRole('dialog', { name: 'Settings' })).toBeInTheDocument();
  });

  test('the existing in-game Game menu reads and changes the same Settings preference', async () => {
    await openApp();
    const dialog = await openSettings();
    fireEvent.click(within(dialog).getByRole('switch', { name: 'Keyboard scoring' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close dialog' }));

    await openGameFile();
    await startLineups();
    fireEvent.click(screen.getByText('Game'));
    const menuToggle = screen.getByRole('menuitem', { name: 'Keyboard scoring: on' });
    fireEvent.click(menuToggle);
    expect(keyboardEnabled()).toBe(false);
    expect(loadKeyboardEnabled()).toBe(false);
  });
});

describe('appearance and text size', () => {
  test('both controls moved into Appearance, and the root row answers with their current values', () => {
    render(<SettingsDialog {...defaultSettingsProps()} />);
    const root = screen.getByRole('dialog', { name: 'Settings' });
    expect(
      within(root).getByRole('button', { name: /^Appearance\s*Match device · Standard$/ }),
    ).toBeInTheDocument();
    // No separate root row for text size: it belongs with appearance, behind one door.
    expect(within(root).queryByRole('button', { name: /^Text size/ })).toBeNull();

    fireEvent.click(within(root).getByRole('button', { name: /^Appearance/ }));
    const view = screen.getByRole('dialog', { name: 'Appearance' });
    const appearanceGroup = within(view).getByRole('radiogroup', { name: 'Appearance' });
    const textSizeGroup = within(view).getByRole('radiogroup', { name: 'Text size' });
    expect(within(appearanceGroup).getByRole('radio', { name: 'Match device' })).toBeChecked();
    expect(within(textSizeGroup).getByRole('radio', { name: 'Standard' })).toBeChecked();

    // Real radios and the existing preference API, not a reimplementation of either.
    fireEvent.click(within(appearanceGroup).getByRole('radio', { name: 'Dark' }));
    fireEvent.click(within(textSizeGroup).getByRole('radio', { name: 'Large' }));
    expect(loadAppearance()).toBe('dark');
    expect(loadTextSize()).toBe('large');

    fireEvent.click(within(view).getByRole('button', { name: 'Back to Settings' }));
    expect(
      within(screen.getByRole('dialog', { name: 'Settings' })).getByRole('button', {
        name: /^Appearance\s*Dark · Large$/,
      }),
    ).toBeInTheDocument();
  });

  test('the root summary follows a preference changed anywhere else, without a reopen', () => {
    render(<SettingsDialog {...defaultSettingsProps()} />);
    const root = screen.getByRole('dialog', { name: 'Settings' });
    expect(
      within(root).getByRole('button', { name: /^Appearance\s*Match device · Standard$/ }),
    ).toBeInTheDocument();

    act(() => setAppearance('light'));

    expect(within(root).getByRole('button', { name: /^Appearance\s*Light · Standard$/ })).toBeInTheDocument();
  });
});

describe('device navigation, reset, build identity, and dialog behavior', () => {
  test('device readiness is only available from Settings', async () => {
    await openApp();
    expect(screen.queryByRole('button', { name: 'Check this device' })).toBeNull();

    const dialog = await openSettings();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Check this device' }));
    expect(await screen.findByText('Device readiness')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /QBSheet/ }));
    expect(screen.queryByRole('button', { name: 'Check this device' })).toBeNull();
  });

  test('reset is confirmed, clears only device preferences live, preserves games, and restores first-run on reload', async () => {
    writeOperatorName('Gibson Bell');
    setKeyboardEnabled(true);
    const saved = await seedCompletedGame();
    const store = new GameStore(await openRecordStore<IStoredGameRecord>());
    await store.update(saved.id, {
      qbjDownloadedAt,
      handoffAcknowledgedAt,
    });
    window.localStorage.setItem('qbsheet.unrelated-sentinel', 'keep');

    await openApp();
    await openSettings();
    let advanced = openSettingsView('Advanced', 'Advanced');
    fireEvent.click(within(advanced).getByRole('button', { name: 'Reset device preferences…' }));
    let confirmation = screen.getByRole('dialog', { name: 'Reset device preferences?' });
    expect(confirmation).toHaveTextContent('Saved games are not deleted');

    // Cancel returns to Advanced, which is where the action was offered.
    fireEvent.click(within(confirmation).getByRole('button', { name: 'Cancel' }));
    advanced = screen.getByRole('dialog', { name: 'Advanced' });
    expect(readOperatorName()).toBe('Gibson Bell');

    fireEvent.click(within(advanced).getByRole('button', { name: 'Reset device preferences…' }));
    confirmation = screen.getByRole('dialog', { name: 'Reset device preferences?' });
    fireEvent.click(within(confirmation).getByRole('button', { name: 'Reset preferences' }));

    expect(window.localStorage.getItem(operatorNameStorageKey)).toBeNull();
    expect(window.localStorage.getItem(operatorNameAskedStorageKey)).toBeNull();
    expect(keyboardEnabled()).toBe(false);
    expect(screen.getByRole('switch', { name: 'Keyboard scoring' })).not.toBeChecked();
    expect(screen.queryByText('Hello, Gibson.')).toBeNull();
    expect(screen.getAllByText('Device preferences reset.').length).toBeGreaterThan(0);
    expect(window.localStorage.getItem('qbsheet.unrelated-sentinel')).toBe('keep');
    expect((await new GameStore(await openRecordStore<IStoredGameRecord>()).get(saved.id))?.id).toBe(
      saved.id,
    );

    cleanup();
    await openApp();
    expect(await screen.findByRole('button', { name: 'Add your name' })).toBeInTheDocument();
  });

  test('the footer uses the canonical build label, Escape closes, and focus returns to the cog', async () => {
    await openApp();
    const cog = await screen.findByRole('button', { name: 'Settings' });
    cog.focus();
    fireEvent.click(cog);
    const dialog = screen.getByRole('dialog', { name: 'Settings' });
    expect(dialog).toHaveTextContent(`QBSheet ${buildLabel()}`);

    fireEvent.keyDown(document.body, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Settings' })).toBeNull());
    expect(cog).toHaveFocus();
  });

  test('every Settings action remains reachable in the narrow layout, through its own row', () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 320 });
    setKeyboardEnabled(true);
    render(<SettingsDialog {...defaultSettingsProps()} />);
    const dialog = screen.getByRole('dialog', { name: 'Settings' });
    expect(within(dialog).getByRole('button', { name: /^Your name\s*Not set$/ })).toBeInTheDocument();
    expect(within(dialog).getByRole('switch', { name: 'Keyboard scoring' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Keyboard shortcuts' })).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Practice scoring' })).toBeNull();
    expect(within(dialog).getByRole('button', { name: 'Check this device' })).toBeInTheDocument();

    expect(
      within(openSettingsView('Advanced', 'Advanced')).getByRole('button', {
        name: 'Reset device preferences…',
      }),
    ).toBeInTheDocument();
  });
});

test('Advanced opens the standalone creator relative to the scorer in a separate tab', () => {
  render(<SettingsDialog {...defaultSettingsProps()} />);
  // Behind the Advanced row now, beside the other infrequent action, rather than on the root.
  expect(screen.queryByRole('link', { name: 'Open game package creator' })).toBeNull();
  const advanced = openSettingsView('Advanced', 'Advanced');

  const link = within(advanced).getByRole('link', { name: 'Open game package creator' });
  expect(link).toHaveAttribute('href', './game-package-creator/index.html');
  expect(link).toHaveAttribute('target', '_blank');
  expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  expect(new URL(link.getAttribute('href')!, 'https://example.org/project/index.html').pathname).toBe(
    '/project/game-package-creator/index.html',
  );
  expect(within(advanced).getByRole('button', { name: 'Reset device preferences…' })).toBeInTheDocument();
});
