/**
 * @vitest-environment jsdom
 */

/** The way into a tournament room from the home screen, and what the scanner is told about a code. */
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { act, fireEvent, screen, within } from '@testing-library/react';
import { openApp } from './appHarness';

/** Whether the scanner dialog would have opened, without opening a camera to find out. */
const scannerOpened = vi.fn();

vi.mock('../src/app/QrScannerDialog', () => ({
  default: (props: { onClose: () => void; onDecoded: (text: string) => string | null }) => {
    scannerOpened(props.onDecoded);
    return (
      <div role="dialog" aria-label="Scan the code">
        <button type="button" onClick={props.onClose}>
          Cancel
        </button>
      </div>
    );
  },
}));

function joinSection(): HTMLElement {
  return screen.getByRole('heading', { name: 'Join your tournament' }).closest('li') as HTMLElement;
}

async function openScanner(): Promise<(text: string) => string | null> {
  await act(async () => {
    fireEvent.click(within(joinSection()).getByRole('button', { name: 'Scan code' }));
  });
  return scannerOpened.mock.calls[0][0] as (text: string) => string | null;
}

beforeEach(() => {
  scannerOpened.mockClear();
  window.history.replaceState(null, '', '/scoresheet/');
});

describe('joining a tournament from the home screen', () => {
  test('offers scanning and typing the room’s code', async () => {
    await openApp();

    const section = within(joinSection());
    const scan = section.getByRole('button', { name: 'Scan code' });
    expect(scan).toBeEnabled();
    expect(section.getByRole('button', { name: /^No camera\?/ })).toBeEnabled();
    expect(section.getAllByRole('button')).toHaveLength(2);
    // The glyph is decoration; the name is the word.
    expect(scan.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
  });

  test('closing the scanner leaves the home screen as it was', async () => {
    await openApp();
    await openScanner();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    });

    expect(screen.queryByRole('dialog', { name: 'Scan the code' })).toBeNull();
    expect(within(joinSection()).getByRole('button', { name: 'Scan code' })).toBeInTheDocument();
  });

  test('an unrelated QR code is refused without closing the scanner', async () => {
    await openApp();
    const onDecoded = await openScanner();

    expect(onDecoded('WIFI:S=Venue;T=WPA;P=hunter2;;')).toContain('not a QBSheet code');
    expect(screen.getByRole('dialog', { name: 'Scan the code' })).toBeInTheDocument();
  });
});
