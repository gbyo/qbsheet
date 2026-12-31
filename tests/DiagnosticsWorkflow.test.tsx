/**
 * Pressing the button.
 *
 * `Diagnostics.test.ts` proves the bundle is right and safe. This proves the readiness screen is actually
 * wired to it — that the checks it renders are the checks that reach the file. It has been wrong before in
 * other software: a diagnostics export that reports defaults instead of the screen's real findings is worse than none,
 * because somebody then debugs the wrong device.
 */
import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import DeviceReadiness from '../src/app/DeviceReadiness';
import { errorLog } from '../src/app/ErrorLog';

/**
 * Capture what a download would have written, instead of writing it.
 *
 * The same shape as the capture in `QbjFileWorkflow.test.tsx`: jsdom's `Blob` has no readable body and
 * no `createObjectURL`, so the text is recorded as the blob is constructed. Recording at the anchor click
 * rather than at blob construction is deliberate — it means these tests only see files the browser was
 * actually asked to save.
 */
function captureDownloads(): { files: { name: string; contents: string }[]; restore: () => void } {
  const files: { name: string; contents: string }[] = [];
  const originalCreate = URL.createObjectURL;
  const originalRevoke = URL.revokeObjectURL;
  const OriginalBlob = globalThis.Blob;
  const originalClick = HTMLAnchorElement.prototype.click;
  let pending = '';

  class RecordingBlob extends OriginalBlob {
    readonly recordedText: string;

    constructor(parts: BlobPart[], options?: BlobPropertyBag) {
      super(parts, options);
      this.recordedText = parts.map((part) => String(part)).join('');
    }
  }
  globalThis.Blob = RecordingBlob as unknown as typeof Blob;
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    value: (blob: Blob) => {
      pending = (blob as RecordingBlob).recordedText ?? '';
      return 'blob:captured';
    },
  });
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: () => undefined });
  HTMLAnchorElement.prototype.click = function click(this: HTMLAnchorElement) {
    files.push({ name: this.download, contents: pending });
  };

  return {
    files,
    restore() {
      Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: originalCreate });
      Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: originalRevoke });
      globalThis.Blob = OriginalBlob;
      HTMLAnchorElement.prototype.click = originalClick;
    },
  };
}

let downloads: ReturnType<typeof captureDownloads>;

beforeEach(() => {
  errorLog.clear();
  downloads = captureDownloads();
});

afterEach(() => {
  downloads.restore();
  errorLog.clear();
});

/** Render the readiness screen and wait for it to have measured the device. */
async function openReadiness(props: Partial<Parameters<typeof DeviceReadiness>[0]> = {}) {
  await act(async () => {
    render(<DeviceReadiness durable onBack={() => undefined} {...props} />);
  });
}

async function pressDownload(): Promise<string> {
  await act(async () => {
    screen.getByRole('button', { name: 'Download diagnostics' }).click();
  });
  const written = downloads.files[downloads.files.length - 1];
  expect(written, 'the button should have produced a file').toBeDefined();
  return written.contents;
}

describe('the readiness screen', () => {
  test('shows the build so it can be read out over a radio', async () => {
    await openReadiness();

    expect(screen.getByText(/^Build /)).toBeInTheDocument();
  });

  test('offers the download, and says what is in it', async () => {
    await openReadiness();

    expect(screen.getByRole('button', { name: 'Download diagnostics' })).toBeInTheDocument();
    expect(screen.getByText(/nothing typed into a message box/i)).toBeInTheDocument();
  });

  test('shows the other results and a warning when an individual probe rejects', async () => {
    const ownDescriptor = Object.getOwnPropertyDescriptor(navigator, 'serviceWorker');
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      get() {
        throw new Error('broken browser probe');
      },
    });

    try {
      await openReadiness();

      expect(screen.queryByText('Checking this device…')).toBeNull();
      expect(screen.getByText('Device check details')).toBeInTheDocument();
      expect(screen.getByText(/could not check offline app status/i)).toBeInTheDocument();
      expect(screen.getByText('Game storage')).toBeInTheDocument();
    } finally {
      if (ownDescriptor) Object.defineProperty(navigator, 'serviceWorker', ownDescriptor);
      else Reflect.deleteProperty(navigator, 'serviceWorker');
    }
  });
});

describe('the file it produces', () => {
  test('carries the readiness results that are on the screen', async () => {
    // `durable: false` makes a required check fail. The file has to say so; a bundle reporting defaults
    // would send somebody to debug a device that is fine.
    await openReadiness({ durable: false });

    const bundle = JSON.parse(await pressDownload());
    const storage = bundle.checks.find((check: { id: string }) => check.id === 'game-storage');

    expect(storage.state).toBe('fail');
    expect(bundle.persistence.recordStoreDurable).toBe(false);
  });

  test('carries the games on the device', async () => {
    await openReadiness({ games: { saved: 7, unfinished: 1, unreadable: [] } });

    const bundle = JSON.parse(await pressDownload());

    expect(bundle.games).toEqual({ saved: 7, unfinished: 1, unreadable: [] });
  });

  test('is named for the build and the minute', async () => {
    await openReadiness();
    await pressDownload();

    const name = downloads.files[downloads.files.length - 1].name;
    expect(name).toMatch(/^qbsheet-diagnostics-.+\.json$/);
  });

  test('the screen confirms the save by name', async () => {
    await openReadiness();
    await pressDownload();

    expect(screen.getByText(/^✓ Saved qbsheet-diagnostics-/)).toBeInTheDocument();
  });
});
