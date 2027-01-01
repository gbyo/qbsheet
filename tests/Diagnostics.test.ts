/**
 * The diagnostics bundle, and the promise that it is safe to send.
 *
 * The feature is a file with facts in it, and testing that is easy. The part worth writing carefully is
 * the guarantee: this file gets emailed to whoever is helping debug a tournament, forwarded twice, and
 * left in a downloads folder on a shared laptop. So much of what is below is an attempt to get a credential into the bundle by
 * every route somebody plausibly would, and to confirm the download refuses rather than produces one.
 */
import { describe, expect, test } from 'vitest';
import {
  buildDiagnostics,
  diagnosticsFilename,
  downloadDiagnostics,
  findLeaks,
  serializeDiagnostics,
} from '../src/app/Diagnostics';
import { ErrorLog } from '../src/app/ErrorLog';

const at = new Date('2026-04-11T14:32:07.000Z');

describe('what the bundle contains', () => {
  test('the build, so the first question about a misbehaving room has an answer', () => {
    const bundle = buildDiagnostics({
      now: at,
      build: { version: '0.4.1', commit: 'a1b2c3d', builtAt: '2026-04-01T09:00:00Z' },
    });

    expect(bundle.build).toEqual({ version: '0.4.1', commit: 'a1b2c3d', builtAt: '2026-04-01T09:00:00Z' });
    expect(bundle.generatedAt).toBe('2026-04-11T14:32:07.000Z');
    expect(bundle.diagnosticsVersion).toBe(2);
  });

  test('the browser and the screen', () => {
    const bundle = buildDiagnostics({ now: at });

    expect(bundle.browser.userAgent).toBeTruthy();
    expect(bundle.browser).toHaveProperty('online');
  });

  test('the worker build separately from the running build, because they can disagree', () => {
    // A page reloaded while online runs new code off the network while the old worker still owns the
    // cache. That is the answer to "this device is behaving like it is running last week's build".
    const bundle = buildDiagnostics({
      now: at,
      build: { version: '0.4.1', commit: 'newcode', builtAt: '' },
      worker: { version: '0.4.0', commit: 'oldshel', builtAt: '', cache: 'qbsheet-shell-ba0f64fe8df2' },
    });

    expect(bundle.build.commit).toBe('newcode');
    expect(bundle.worker?.commit).toBe('oldshel');
  });

  test('the readiness results, exactly as the screen rendered them', () => {
    const bundle = buildDiagnostics({
      now: at,
      checks: [
        {
          id: 'game-storage',
          title: 'Game storage',
          state: 'pass',
          kind: 'required',
          detail: 'IndexedDB is writable.',
        },
        {
          id: 'network',
          title: 'Network',
          state: 'fail',
          kind: 'recommended',
          detail: 'Offline.',
        },
      ],
    });

    expect(bundle.checks).toHaveLength(2);
    expect(bundle.checks[1].state).toBe('fail');
  });

  test('persistence health and how many games are on the device', () => {
    const bundle = buildDiagnostics({
      now: at,
      persistence: {
        recordStoreDurable: false,
        localStorageWorks: true,
        persistentStorage: false,
        storageUsage: 2048,
      },
      games: {
        saved: 11,
        unfinished: 1,
        unreadable: [{ id: 'r5', readability: 'too-new', storedVersion: 2 }],
      },
    });

    expect(bundle.persistence.recordStoreDurable).toBe(false);
    expect(bundle.games.unfinished).toBe(1);
    expect(bundle.games.unreadable).toHaveLength(1);
  });

  test('recent errors', () => {
    const log = new ErrorLog({ now: () => at.getTime() });
    log.record('uncaught', new TypeError('Cannot read properties of null'));

    const bundle = buildDiagnostics({ now: at, errors: log.entries() });

    expect(bundle.errors[0].message).toBe('TypeError: Cannot read properties of null');
  });

  test('the timezone offset, because a device with the wrong clock reads as the wrong hour', () => {
    expect(buildDiagnostics({ now: at })).toHaveProperty('timezoneOffsetMinutes');
  });

  test('the filename carries the build and the minute', () => {
    const bundle = buildDiagnostics({
      now: at,
      build: { version: '0.4.1', commit: 'a1b2c3d', builtAt: '' },
    });

    const name = diagnosticsFilename(bundle);
    expect(name).toBe('qbsheet-diagnostics-a1b2c3d-2026-04-11T14-32-07-000.json');
  });
});

describe('refusing to write a file with a credential in it', () => {
  test('a clean bundle has nothing to report', () => {
    const bundle = buildDiagnostics({
      now: at,
      build: { version: '0.4.1', commit: 'a1b2c3d', builtAt: '2026-04-01T09:00:00Z' },
      // A worker cache name is a false positive an earlier, sloppier check produced. It must pass.
      worker: { version: '0.4.1', commit: 'a1b2c3d', builtAt: '', cache: 'qbsheet-shell-ba0f64fe8df2f006' },
    });

    expect(findLeaks(bundle)).toEqual([]);
  });

  test('a forbidden field name is refused even when it is empty', () => {
    // The commit six months from now that spreads a whole object into the bundle. The field being
    // empty today is not a defence; its existence means the next credential added to that object arrives
    // here without anybody thinking about it.
    const bundle = { ...buildDiagnostics({ now: at }), roomToken: '' } as unknown as ReturnType<
      typeof buildDiagnostics
    >;

    expect(findLeaks(bundle)).toEqual(['diagnostics.roomToken is a field name that must never be exported']);
  });

  test.each(['roomToken', 'sessionToken', 'pairingCode', 'deviceId', 'roomId', 'sessionId', 'authorization'])(
    'a field called %s is refused',
    (field) => {
      const bundle = { ...buildDiagnostics({ now: at }), [field]: 'x' } as unknown as ReturnType<
        typeof buildDiagnostics
      >;

      expect(findLeaks(bundle).length).toBeGreaterThan(0);
    },
  );

  test('an unlabelled token-shaped value is caught', () => {
    const bundle = {
      ...buildDiagnostics({ now: at }),
      note: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9',
    } as unknown as ReturnType<typeof buildDiagnostics>;

    expect(findLeaks(bundle).length).toBeGreaterThan(0);
  });

  test('no file is written when the check fails', () => {
    const written: string[] = [];
    const checks = [
      {
        id: 'network',
        title: 'Network',
        state: 'fail',
        kind: 'recommended',
        detail: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9',
      },
    ];

    const outcome = downloadDiagnostics({ now: at, checks }, (_contents, fileName) => {
      written.push(fileName);
      return true;
    });

    expect(outcome).toMatchObject({ ok: false, reason: 'unsafe' });
    // The assertion that matters: the writer was never reached.
    expect(written).toEqual([]);
  });
});

describe('writing the file', () => {
  test('a clean bundle is written, and the outcome names the file', () => {
    let contents = '';
    const outcome = downloadDiagnostics({ now: at }, (written) => {
      contents = written;
      return true;
    });

    expect(outcome.ok).toBe(true);
    expect(JSON.parse(contents)).toHaveProperty('diagnosticsVersion', 2);
  });

  test('a browser that will not write a file says so rather than appearing to have saved one', () => {
    expect(downloadDiagnostics({ now: at }, () => false)).toEqual({ ok: false, reason: 'no-download' });
  });

  test('the file is indented JSON ending in a newline, because people open it in an editor', () => {
    const text = serializeDiagnostics(buildDiagnostics({ now: at }));

    expect(text.endsWith('}\n')).toBe(true);
    expect(text).toContain('\n  "diagnosticsVersion"');
  });
});
