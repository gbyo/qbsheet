import { afterEach, describe, expect, test, vi } from 'vitest';
import { QbliveClient } from '@qbsheet/qblive-protocol';
import defaultSnapshot from '@qbsheet/qblive-protocol/fixtures/snapshot-default.json';
import manifestFixture from '@qbsheet/qblive-protocol/fixtures/manifest.json';
import { LiveConnection } from '../src/state/store';

const publicationId = 'bcdfghjkmnpqrstvwxyz';
const backendOrigin = 'https://backend.example';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function clientWithFetch(fetchImpl: typeof fetch): QbliveClient {
  return new QbliveClient({ backendOrigin, publicationId, fetch: fetchImpl });
}

function hooks() {
  return {
    onSnapshot: vi.fn(),
    onConnection: vi.fn(),
  };
}

function manifestResponse() {
  return Response.json({
    ...manifestFixture,
    revision: defaultSnapshot.revision,
    capabilities: { ...manifestFixture.capabilities, stream: false },
  });
}

describe('LiveConnection request lifecycle', () => {
  test('ignores a bootstrap response that finishes after stop', async () => {
    let resolveManifest!: (response: Response) => void;
    const pendingManifest = new Promise<Response>((resolve) => {
      resolveManifest = resolve;
    });
    const fetchStub = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).endsWith('/manifest')) return pendingManifest;
      return Response.json(defaultSnapshot);
    });
    const connectionHooks = hooks();
    const connection = new LiveConnection(
      clientWithFetch(fetchStub as unknown as typeof fetch),
      connectionHooks,
    );

    const starting = connection.start(null);
    connection.stop();
    resolveManifest(manifestResponse());
    await starting;

    expect(connectionHooks.onSnapshot).not.toHaveBeenCalled();
    expect(connectionHooks.onConnection).not.toHaveBeenCalled();
  });

  test('ignores an older bootstrap after another request reports removal', async () => {
    let resolveInitialManifest!: (response: Response) => void;
    const initialManifest = new Promise<Response>((resolve) => {
      resolveInitialManifest = resolve;
    });
    let manifestCalls = 0;
    const fetchStub = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).endsWith('/manifest')) {
        manifestCalls += 1;
        if (manifestCalls === 1) return initialManifest;
        return Response.json(
          { error: 'gone', message: 'This tournament is no longer published.' },
          { status: 410 },
        );
      }
      return Response.json(defaultSnapshot);
    });
    const connectionHooks = hooks();
    const connection = new LiveConnection(
      clientWithFetch(fetchStub as unknown as typeof fetch),
      connectionHooks,
    );

    const starting = connection.start(null);
    await connection.refresh();
    resolveInitialManifest(manifestResponse());
    await starting;

    expect(connectionHooks.onConnection).toHaveBeenCalledWith(
      'removed',
      'This tournament is no longer published.',
    );
    expect(connectionHooks.onSnapshot).not.toHaveBeenCalled();
  });

  test('waits for a page that the server lost, but only if it was being shown', async () => {
    const missing = vi.fn(async () =>
      Response.json({ error: 'not-found', message: 'No such tournament.' }, { status: 404 }),
    );
    const said = async (cached: typeof defaultSnapshot | null) => {
      const connectionHooks = hooks();
      const connection = new LiveConnection(
        clientWithFetch(missing as unknown as typeof fetch),
        connectionHooks,
      );
      await connection.start(cached as never);
      connection.stop();
      return connectionHooks.onConnection.mock.calls.map(([state]) => state);
    };
    expect(await said(defaultSnapshot)).toEqual(['offline']);
    expect(await said(null)).toEqual(['removed']);
  });

  test('keeps waiting for a lost page longer than Director takes to put it back', async () => {
    vi.useFakeTimers();
    let lost = true;
    const fetchStub = vi.fn(async (input: RequestInfo | URL) => {
      if (lost) return Response.json({ error: 'not-found', message: 'No such tournament.' }, { status: 404 });
      return String(input).endsWith('/manifest') ? manifestResponse() : Response.json(defaultSnapshot);
    });
    const connectionHooks = hooks();
    const connection = new LiveConnection(
      clientWithFetch(fetchStub as unknown as typeof fetch),
      connectionHooks,
    );
    await connection.start(defaultSnapshot as never);
    await vi.advanceTimersByTimeAsync(6 * 60_000);
    lost = false;
    await vi.advanceTimersByTimeAsync(2 * 60_000);
    connection.stop();
    const states = connectionHooks.onConnection.mock.calls.map(([state]) => state);
    expect(states).not.toContain('removed');
    expect(states.at(-1)).toBe('polling');
  });

  test('backs off and goes on polling when the page is too full for a socket', async () => {
    vi.useFakeTimers();
    let sockets = 0;
    vi.stubGlobal(
      'WebSocket',
      class extends EventTarget {
        constructor() {
          super();
          sockets += 1;
          setTimeout(() => this.dispatchEvent(new Event('close')), 0);
        }
        close() {}
      },
    );
    let manifests = 0;
    const fetchStub = vi.fn(async (input: RequestInfo | URL) => {
      if (!String(input).endsWith('/manifest')) return Response.json(defaultSnapshot);
      manifests += 1;
      return Response.json({ ...manifestFixture, revision: defaultSnapshot.revision });
    });
    const connection = new LiveConnection(clientWithFetch(fetchStub as unknown as typeof fetch), hooks());
    await connection.start(null);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    connection.stop();
    expect(sockets).toBeLessThan(25);
    // Thirty seconds apart, and once for each try at a socket.
    expect(manifests).toBeGreaterThan(20);
  });
});
