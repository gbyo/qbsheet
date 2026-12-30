/**
 * @vitest-environment jsdom
 */

/**
 * The two stable actions beside the address field.
 *
 * Connect always uses the address field, while Scan code always opens the existing scanner. Keeping
 * both visible makes the actions predictable and avoids a button that changes meaning as somebody
 * types, while preserving the same pairing flow and no mode picker.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { act, fireEvent, screen, within } from '@testing-library/react';
import { openApp } from './appHarness';
import { takePairingLaunch } from '../src/app/PairingLaunch';

vi.mock('../src/app/ControlPairing', async () => {
  const actual =
    await vi.importActual<typeof import('../src/app/ControlPairing')>('../src/app/ControlPairing');
  return {
    ...actual,
    openControl: vi.fn(async () => ({
      ok: true as const,
      value: { client: {}, tournamentName: 'Spring Invitational', rooms: [] },
    })),
  };
});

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

/** The tournament-control block on the homepage, which is where all of this lives. */
function connectSection(): HTMLElement {
  return screen.getByRole('heading', { name: 'Join your tournament' }).closest('li') as HTMLElement;
}

function addressField(): HTMLInputElement {
  return screen.getByLabelText('Address from the tournament director') as HTMLInputElement;
}

async function type(value: string): Promise<void> {
  await act(async () => {
    fireEvent.change(addressField(), { target: { value } });
  });
}

beforeEach(() => {
  scannerOpened.mockClear();
  window.history.replaceState(null, '', '/scoresheet/');
});

afterEach(() => {
  takePairingLaunch();
});

describe('the connect actions beside the address field', () => {
  test('an empty field keeps Connect disabled while Scan code remains available', async () => {
    await openApp();

    fireEvent.click(screen.getByText('Type an address instead'));
    const section = within(connectSection());
    const action = section.getByRole('button', { name: 'Scan code' });
    expect(action).toBeEnabled();
    expect(section.getByRole('button', { name: 'Connect' })).toBeDisabled();
    expect(section.getByRole('button', { name: /^No camera\?/ })).toBeEnabled();
    expect(section.getAllByRole('button')).toHaveLength(3);
    // The glyph is decoration; the name is the word.
    expect(action.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
  });

  test('typing an address enables Connect without hiding Scan code', async () => {
    await openApp();

    await type('192.168.1.24:3000');

    const section = within(connectSection());
    expect(section.getByRole('button', { name: 'Connect' })).toBeEnabled();
    expect(section.getByRole('button', { name: 'Scan code' })).toBeEnabled();
    expect(section.getByRole('button', { name: /^No camera\?/ })).toBeEnabled();
    expect(section.getAllByRole('button')).toHaveLength(3);
  });

  test('clearing the address turns it back', async () => {
    await openApp();

    await type('192.168.1.24:3000');
    await type('');

    const section = within(connectSection());
    expect(section.getByRole('button', { name: 'Scan code' })).toBeInTheDocument();
    expect(section.getByRole('button', { name: 'Connect' })).toBeDisabled();
  });

  test('an address of nothing but spaces is still nothing to connect to', async () => {
    await openApp();

    await type('   ');

    const section = within(connectSection());
    expect(section.getByRole('button', { name: 'Scan code' })).toBeInTheDocument();
    expect(section.getByRole('button', { name: 'Connect' })).toBeDisabled();
  });

  test('Connect opens the pairing step in the same gesture', async () => {
    await openApp();

    await type('192.168.1.24:3000');
    await act(async () => {
      fireEvent.click(within(connectSection()).getByRole('button', { name: 'Connect' }));
    });

    expect(screen.getByLabelText('Pairing code')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Connect' })).toBeNull();
  });

  test('Scan code opens the scanner and does not touch the address field', async () => {
    await openApp();

    await act(async () => {
      fireEvent.click(within(connectSection()).getByRole('button', { name: 'Scan code' }));
    });

    expect(screen.getByRole('dialog', { name: 'Scan the code' })).toBeInTheDocument();
    expect(scannerOpened).toHaveBeenCalledTimes(1);
    expect(addressField()).toHaveValue('');
  });

  test('closing the scanner leaves the homepage exactly as it was', async () => {
    await openApp();

    await act(async () => {
      fireEvent.click(within(connectSection()).getByRole('button', { name: 'Scan code' }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    });

    expect(screen.queryByRole('dialog', { name: 'Scan the code' })).toBeNull();
    expect(within(connectSection()).getByRole('button', { name: 'Scan code' })).toBeInTheDocument();
  });
});

describe('what the scanner is told about a payload', () => {
  test('a pairing link takes the device to the ready state', async () => {
    await openApp();
    await act(async () => {
      fireEvent.click(within(connectSection()).getByRole('button', { name: 'Scan code' }));
    });
    const onDecoded = scannerOpened.mock.calls[0][0] as (text: string) => string | null;

    let rejection: string | null = 'unset';
    await act(async () => {
      rejection = onDecoded(
        'https://qbsheet.com/#qbtcp-pair?v=1&server=http%3A%2F%2F192.168.1.24%3A3000&code=48213906&room=room-204',
      );
    });

    expect(rejection).toBeNull();
    expect(screen.getByRole('heading', { name: 'Ready to connect' })).toBeInTheDocument();
    expect(screen.getByText('room-204')).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('48213906');
  });

  test('an unrelated QR code is refused without closing the scanner', async () => {
    await openApp();
    await act(async () => {
      fireEvent.click(within(connectSection()).getByRole('button', { name: 'Scan code' }));
    });
    const onDecoded = scannerOpened.mock.calls[0][0] as (text: string) => string | null;

    expect(onDecoded('WIFI:S=Venue;T=WPA;P=hunter2;;')).toContain('not a QBSheet code');
    expect(screen.getByRole('dialog', { name: 'Scan the code' })).toBeInTheDocument();
  });

  test('a broken pairing QR code says which kind of wrong it is', async () => {
    await openApp();
    await act(async () => {
      fireEvent.click(within(connectSection()).getByRole('button', { name: 'Scan code' }));
    });
    const onDecoded = scannerOpened.mock.calls[0][0] as (text: string) => string | null;

    expect(onDecoded('https://qbsheet.com/#qbtcp-pair?v=9&server=http%3A%2F%2Fa.b&code=1')).toBe(
      'This pairing link uses a version this build does not support.',
    );
  });
});

describe('the address field while connecting', () => {
  test('the identity control is disabled until its request settles', async () => {
    const pairing = await import('../src/app/ControlPairing');
    let resolveRequest!: (value: never) => void;
    const pending = new Promise<never>((resolve) => {
      resolveRequest = resolve;
    });
    vi.mocked(pairing.openControl).mockReturnValueOnce(pending);

    await openApp();
    await type('192.168.1.24:3000');
    expect(addressField()).toBeEnabled();

    await act(async () => {
      fireEvent.click(within(connectSection()).getByRole('button', { name: 'Connect' }));
    });
    // The in-flight request owns the address: it cannot become a different address mid-flight.
    expect(addressField()).toBeDisabled();
    expect(addressField()).toHaveValue('192.168.1.24:3000');

    await act(async () => {
      resolveRequest({
        ok: false,
        unreachable: true,
        error: 'Tournament control could not be reached.',
      } as never);
      await pending.catch(() => undefined);
    });
    // After the failure the field is editable again and owns the error of its own address.
    expect(addressField()).toBeEnabled();
    expect(screen.getByRole('alert')).toHaveTextContent('Tournament control could not be reached.');
  });
});
