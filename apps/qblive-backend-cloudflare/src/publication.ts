/**
 * The tournament Durable Object.
 *
 * One tournament, one Durable Object, one SQLite database. That mapping is the whole storage
 * design: a tournament's public state is small, is written by exactly one publisher, and is read by
 * everybody in one building — which is precisely the shape a Durable Object is for.
 *
 * # Hibernation
 *
 * Spectator WebSockets are accepted with `ctx.acceptWebSocket`, so the object hibernates between
 * updates and stops accruing duration charges while three hundred phones sit idle during a round.
 * Because hibernation re-runs the constructor, nothing that matters may live in an instance field —
 * everything is in SQLite or in a socket's serialized attachment.
 *
 * No application-level heartbeat: `setWebSocketAutoResponse` answers pings in the runtime without
 * waking the object, which is the whole point of using it.
 */

import { DurableObject } from 'cloudflare:workers';

import {
  QBLIVE_PROTOCOL_VERSION,
  qbliveSectionNames,
  type QbliveEvent,
  type QbliveGameBox,
  type QbliveManifest,
  type QbliveSections,
  type QbliveSnapshot,
} from './protocol/types';
import {
  parseGameBox,
  parseSections,
  parseSnapshot,
  QbliveValidationError,
  qbliveLimits,
} from './protocol/validate';

/** The Worker's bindings. Declared in `./env.d.ts`; re-exported here so imports read naturally. */
export type Env = Cloudflare.Env;

/** How many superseded revisions to keep for replay. */
const replayWindow = 256;

/** `removed` is whoever runs this copy taking a page down. Its publisher cannot undo that. */
type Lifecycle = 'live' | 'final' | 'unpublished' | 'removed';

/** On the hosted copy, a page nobody has updated for this long is deleted. */
export const KEEP_MS = 90 * 24 * 60 * 60 * 1000;
/** Final results are kept longer, so that teams can look back at them. */
export const KEEP_FINAL_MS = 365 * 24 * 60 * 60 * 1000;

/** What one page may use on the hosted copy, which every tournament shares. */
export const hostedLimits = {
  maxBodyBytes: 2 * 1024 * 1024,
  maxViewers: 2000,
  /** All the box scores on a page. Those of a day with hundreds of games are a few megabytes. */
  maxGameBytes: 32 * 1024 * 1024,
  /** Updates kept for viewers who were away. One who was away for more loads the whole page instead. */
  maxEventBytes: 16 * 1024 * 1024,
  /** Director sends at most one every 10 seconds, and a repair now and then. */
  maxUpdatesPerMinute: 30,
} as const;

interface PublicationRow extends Record<string, SqlStorageValue> {
  publication_id: string;
  revision: number;
  lifecycle: Lifecycle;
  generated_at: string;
  management_token_hash: string | null;
  created_at: string;
  updated_at: string;
}

export class QblivePublication extends DurableObject<Env> {
  private readonly sql: SqlStorage;
  /** Kept in memory: an object that has slept long enough to forget it has not been busy. */
  private readonly updates = new Limiter(hostedLimits.maxUpdatesPerMinute, 60_000);

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    // Answers client pings inside the runtime, so a hibernating object stays hibernating.
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  /**
   * Whether a page was ever started here. Asking about an address nobody uses reaches a new object, and writing
   * anything then would leave a database behind for every wrong guess. `destroy` deletes the tables too.
   */
  private started(): boolean {
    return this.sql.exec("SELECT 1 FROM sqlite_master WHERE name = 'publication'").toArray().length > 0;
  }

  /** Create what is not there: all of it when a page is started, and what a newer release added after that. */
  private ensureSchema(): void {
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS publication (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        publication_id TEXT NOT NULL,
        revision INTEGER NOT NULL DEFAULT 0,
        lifecycle TEXT NOT NULL DEFAULT 'live',
        generated_at TEXT NOT NULL DEFAULT '',
        management_token_hash TEXT,
        created_at TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL DEFAULT ''
      );
      CREATE TABLE IF NOT EXISTS section (
        name TEXT PRIMARY KEY,
        revision INTEGER NOT NULL,
        body TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS game (
        id TEXT PRIMARY KEY,
        body TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS event (
        revision INTEGER PRIMARY KEY,
        generated_at TEXT NOT NULL,
        body TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS setup (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        consumed_at TEXT
      );
    `);
  }

  // -------------------------------------------------------------------------
  // Storage helpers
  // -------------------------------------------------------------------------

  private publication(): PublicationRow | null {
    return this.sql.exec<PublicationRow>('SELECT * FROM publication WHERE id = 1').toArray()[0] ?? null;
  }

  private requireLive(): PublicationRow {
    const row = this.publication();
    if (!row) throw new HttpError(404, 'not-found', 'No such tournament.');
    if (row.lifecycle === 'unpublished' || row.lifecycle === 'removed')
      throw new HttpError(410, 'gone', 'This tournament is no longer published.');
    return row;
  }

  private readSections(): QbliveSections | null {
    const rows = this.sql.exec<{ name: string; body: string }>('SELECT name, body FROM section').toArray();
    if (rows.length === 0) return null;
    const sections: Record<string, unknown> = {};
    for (const row of rows) sections[row.name] = JSON.parse(row.body);
    for (const name of qbliveSectionNames) if (sections[name] === undefined) return null;
    return sections as unknown as QbliveSections;
  }

  private writeSections(sections: Partial<QbliveSections>, revision: number): void {
    this.forgetTakenBack(sections);
    for (const [name, value] of Object.entries(sections)) {
      this.sql.exec(
        'INSERT INTO section (name, revision, body) VALUES (?, ?, ?) ' +
          'ON CONFLICT(name) DO UPDATE SET revision = excluded.revision, body = excluded.body',
        name,
        revision,
        JSON.stringify(value),
      );
    }
  }

  /**
   * Drop the update history when something is taken off the page on purpose: players' names, or an announcement.
   * The history would go on handing it out. Clients that were behind load the whole page instead.
   */
  private forgetTakenBack(next: Partial<QbliveSections>): void {
    const now = this.readSections();
    if (!now) return;
    const named = (teams: QbliveSections['teams']) => teams.some((team) => team.players?.length);
    const listed = (tables: QbliveSections['statistics']) =>
      tables.some((table) => table.rows.some((row) => row.playerId));
    const kept = new Set(next.announcements?.map((entry) => entry.id));
    if (
      (next.statistics && !listed(next.statistics) && listed(now.statistics)) ||
      (next.teams && !named(next.teams) && named(now.teams)) ||
      (next.announcements && now.announcements.some((entry) => !kept.has(entry.id)))
    ) {
      this.sql.exec('DELETE FROM event');
    }
  }

  private appendEvent(event: QbliveEvent): void {
    this.sql.exec(
      'INSERT INTO event (revision, generated_at, body) VALUES (?, ?, ?) ' +
        'ON CONFLICT(revision) DO UPDATE SET generated_at = excluded.generated_at, body = excluded.body',
      event.revision,
      event.generatedAt,
      JSON.stringify(event),
    );
    // Trimming here rather than on a timer keeps the object's storage bounded without needing an
    // alarm that would wake a hibernating object for housekeeping.
    this.sql.exec('DELETE FROM event WHERE revision <= ?', event.revision - replayWindow);
    if (!this.hosted) return;
    // The newest ones that fit. A count alone would let one page keep hundreds of large updates.
    this.sql.exec(
      'DELETE FROM event WHERE revision <= (SELECT MAX(revision) FROM ' +
        '(SELECT revision, SUM(length(CAST(body AS BLOB))) OVER (ORDER BY revision DESC) AS bytes FROM event) ' +
        'WHERE bytes > ?)',
      hostedLimits.maxEventBytes,
    );
  }

  private capabilities(): QbliveSnapshot['capabilities'] {
    const oldest = this.sql
      .exec<{ oldest: number | null }>('SELECT MIN(revision) AS oldest FROM event')
      .toArray()[0]?.oldest;
    return {
      snapshot: true,
      events: true,
      stream: true,
      // Set by the push gateway registration flow, which this backend does not itself perform.
      applePush: false,
      ...(oldest === null || oldest === undefined ? {} : { minimumReplayRevision: oldest - 1 }),
    };
  }

  private snapshot(): QbliveSnapshot | null {
    const row = this.publication();
    const sections = this.readSections();
    if (!row || !sections) return null;
    return {
      protocolVersion: QBLIVE_PROTOCOL_VERSION,
      publicationId: row.publication_id,
      revision: row.revision,
      generatedAt: row.generated_at,
      capabilities: this.capabilities(),
      final: row.lifecycle === 'final',
      ...sections,
    };
  }

  // -------------------------------------------------------------------------
  // Authentication
  // -------------------------------------------------------------------------

  /**
   * Compare a bearer token against the stored hash in constant time.
   *
   * Only the hash is stored: a Durable Object's storage is a copy of the credential otherwise, and
   * there is no reason for this object ever to be able to produce the token it accepts.
   */
  private async authorize(request: Request): Promise<PublicationRow> {
    const row = this.publication();
    if (!row) throw new HttpError(404, 'not-found', 'No such tournament.');
    const header = request.headers.get('authorization') ?? '';
    const match = /^Bearer\s+(.+)$/i.exec(header.trim());
    if (!match) throw new HttpError(401, 'unauthorized', 'A management credential is required.');
    if (!row.management_token_hash) {
      throw new HttpError(403, 'forbidden', 'This backend has not been claimed yet.');
    }
    const presented = await sha256Hex(match[1]);
    if (!timingSafeEqual(presented, row.management_token_hash)) {
      throw new HttpError(401, 'unauthorized', 'That management credential is not valid.');
    }
    return row;
  }

  private get hosted(): boolean {
    return this.env.HOSTED === 'yes';
  }

  /** The publisher, for anything that changes the page. */
  private async publisher(request: Request): Promise<PublicationRow> {
    await this.authorize(request);
    const row = this.writable();
    if (this.hosted && !this.updates.allow('page')) throw tooMany();
    return row;
  }

  /**
   * The page as it is now, if it may be written to. Whoever runs the copy can take it down while a request
   * waits, so this is read again after the last wait and before anything is written.
   */
  private writable(): PublicationRow {
    const row = this.publication();
    if (!row) throw new HttpError(404, 'not-found', 'No such tournament.');
    if (row.lifecycle === 'removed') throw removed();
    return row;
  }

  private async readJson(request: Request): Promise<unknown> {
    const maxBodyBytes = this.hosted ? hostedLimits.maxBodyBytes : qbliveLimits.maxBodyBytes;
    const declared = Number(request.headers.get('content-length') ?? '0');
    if (Number.isFinite(declared) && declared > maxBodyBytes) {
      throw new HttpError(413, 'payload-too-large', 'That publication update is too large.');
    }
    const text = await request.text();
    if (text.length > maxBodyBytes) {
      throw new HttpError(413, 'payload-too-large', 'That publication update is too large.');
    }
    try {
      return JSON.parse(text);
    } catch {
      throw new HttpError(400, 'bad-request', 'That request body is not valid JSON.');
    }
  }

  // -------------------------------------------------------------------------
  // Routing
  // -------------------------------------------------------------------------

  async fetch(request: Request): Promise<Response> {
    try {
      return await this.route(request);
    } catch (reason) {
      if (reason instanceof HttpError) return reason.toResponse();
      if (reason instanceof QbliveValidationError) {
        return new HttpError(400, 'bad-request', reason.message).toResponse();
      }
      return new HttpError(
        500,
        'internal',
        'The tournament backend failed to handle that request.',
      ).toResponse();
    }
  }

  private async route(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const action = url.pathname.replace(/^\/+/, '');
    if (action !== 'manage/claim' && !this.started())
      throw new HttpError(404, 'not-found', 'No such tournament.');
    this.ensureSchema();
    if (request.method === 'GET' && action.startsWith('games/')) return this.getGame(action.slice(6));
    switch (`${request.method} ${action}`) {
      case 'GET manifest':
        return this.getManifest();
      case 'GET snapshot':
        return this.getSnapshot();
      case 'GET events':
        return this.getEvents(url);
      case 'GET stream':
        return this.openStream(request);
      case 'PUT manage/snapshot':
        return this.putSnapshot(request);
      case 'POST manage/sections':
        return this.postSections(request);
      case 'POST manage/games':
        return this.postGames(request);
      case 'POST manage/announcements':
        return this.postAnnouncement(request);
      case 'POST manage/finalize':
        return this.finalize(request);
      case 'POST manage/unpublish':
        return this.unpublish(request);
      case 'DELETE manage':
        return this.destroy(request);
      case 'POST manage/claim':
        return this.claim(request);
      case 'POST owner/remove':
        return this.remove();
      case 'POST owner/restore':
        return this.restore();
      default:
        throw new HttpError(404, 'not-found', 'No such QBLive route.');
    }
  }

  // -------------------------------------------------------------------------
  // Public routes
  // -------------------------------------------------------------------------

  private getManifest(): Response {
    const row = this.requireLive();
    const sections = this.readSections();
    if (!sections) throw new HttpError(404, 'not-found', 'This tournament has not published yet.');
    const publicationId = row.publication_id;
    const base = `/qblive/v1/tournaments/${publicationId}`;
    const manifest: QbliveManifest = {
      protocolVersion: QBLIVE_PROTOCOL_VERSION,
      publicationId,
      revision: row.revision,
      generatedAt: row.generated_at,
      tournament: sections.tournament,
      capabilities: this.capabilities(),
      endpoints: { snapshot: `${base}/snapshot`, events: `${base}/events`, stream: `${base}/stream` },
      final: row.lifecycle === 'final',
    };
    return json(manifest, 200, { 'cache-control': 'no-cache' });
  }

  private getSnapshot(): Response {
    this.requireLive();
    const snapshot = this.snapshot();
    if (!snapshot) throw new HttpError(404, 'not-found', 'This tournament has not published yet.');
    return json(snapshot, 200, {
      'cache-control': 'no-cache',
      etag: `"${snapshot.revision}"`,
    });
  }

  private getGame(id: string): Response {
    this.requireLive();
    const row = this.sql.exec<{ body: string }>('SELECT body FROM game WHERE id = ?', id).toArray()[0];
    if (!row) throw new HttpError(404, 'not-found', 'That game has no box score.');
    return json(JSON.parse(row.body), 200, { 'cache-control': 'no-cache' });
  }

  private getEvents(url: URL): Response {
    const row = this.requireLive();
    const after = Number(url.searchParams.get('after') ?? '0');
    if (!Number.isInteger(after) || after < 0) {
      throw new HttpError(400, 'bad-request', '`after` must be a non-negative integer.');
    }
    const limit = clamp(Number(url.searchParams.get('limit') ?? '64'), 1, qbliveLimits.maxEventsPerPage);
    const oldest = this.sql
      .exec<{ oldest: number | null }>('SELECT MIN(revision) AS oldest FROM event')
      .toArray()[0]?.oldest;
    // A client asking from before the replay window cannot be caught up by any page we could send,
    // and a short page would look to it like being caught up. Say so instead.
    const resyncRequired =
      after < row.revision && (oldest === null || oldest === undefined || after < oldest - 1);
    const events = resyncRequired
      ? []
      : this.sql
          .exec<{ body: string }>(
            'SELECT body FROM event WHERE revision > ? ORDER BY revision ASC LIMIT ?',
            after,
            limit,
          )
          .toArray()
          .map((entry) => JSON.parse(entry.body) as QbliveEvent);
    return json({
      protocolVersion: QBLIVE_PROTOCOL_VERSION,
      publicationId: row.publication_id,
      currentRevision: row.revision,
      events,
      resyncRequired,
    });
  }

  private openStream(request: Request): Response {
    const row = this.requireLive();
    if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') {
      throw new HttpError(400, 'bad-request', 'The stream endpoint requires a WebSocket upgrade.');
    }
    // A page that cannot open a socket asks every 30 seconds instead, so nobody is shut out.
    if (this.hosted && this.ctx.getWebSockets().length >= hostedLimits.maxViewers) throw tooMany();
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    // Hibernation-aware accept. The object may be evicted between messages; that is the point.
    this.ctx.acceptWebSocket(server);
    server.send(
      JSON.stringify({
        type: 'hello',
        protocolVersion: QBLIVE_PROTOCOL_VERSION,
        publicationId: row.publication_id,
        revision: row.revision,
      }),
    );
    return new Response(null, { status: 101, webSocket: client });
  }

  /**
   * Spectator sockets are read-only.
   *
   * A frame from a client is answered with a `resync` carrying the current revision, which is the
   * one thing a client could legitimately want and costs nothing. Nothing a spectator sends can
   * change published state; that is what the management API and its credential are for.
   */
  webSocketMessage(ws: WebSocket, _message: string | ArrayBuffer): void {
    const row = this.publication();
    if (!row) return;
    ws.send(JSON.stringify({ type: 'resync', currentRevision: row.revision }));
  }

  webSocketClose(ws: WebSocket, code: number, reason: string): void {
    // 1005 means "no status received", which is not a valid code to send back.
    try {
      ws.close(code === 1005 ? 1000 : code, reason);
    } catch {
      // The socket is already gone; nothing to do.
    }
  }

  webSocketError(): void {
    // Nothing to clean up: connection state lives in the runtime, not in this object.
  }

  private broadcast(frame: unknown): void {
    const body = JSON.stringify(frame);
    for (const socket of this.ctx.getWebSockets()) {
      try {
        socket.send(body);
      } catch {
        // A socket that has gone away is not an error worth failing a publish over.
      }
    }
  }

  // -------------------------------------------------------------------------
  // Management routes
  // -------------------------------------------------------------------------

  /**
   * Start a page.
   *
   * A Director that brings its own key may ask again with the same one, so a server that lost its data can be
   * given the page back at the same address. Otherwise the server makes the key and hands it out exactly once:
   * a setup token that leaks after that is worth nothing for this page.
   */
  private async claim(request: Request): Promise<Response> {
    const body = (await this.readJson(request)) as {
      setupToken?: unknown;
      publicationId?: unknown;
      managementToken?: unknown;
    };
    const { publicationId, managementToken: brought } = body;
    if (typeof publicationId !== 'string') {
      throw new HttpError(400, 'bad-request', 'A publication id is required.');
    }
    if (!this.hosted) {
      const expected = this.env.QBLIVE_SETUP_TOKEN;
      if (!expected) throw new HttpError(403, 'forbidden', 'This backend has no setup token configured.');
      if (typeof body.setupToken !== 'string') {
        throw new HttpError(400, 'bad-request', 'A setup token is required.');
      }
      if (brought === undefined && this.claimed()) throw alreadyClaimed();
      if (!timingSafeEqual(await sha256Hex(body.setupToken), await sha256Hex(expected))) {
        throw new HttpError(401, 'unauthorized', 'That setup token is not valid.');
      }
    } else if (brought === undefined) {
      throw new HttpError(400, 'bad-request', 'A management token is required.');
    }
    if (brought !== undefined) {
      if (!isSha256Hex(brought) || (await publicationIdFor(brought)) !== publicationId) {
        throw new HttpError(400, 'bad-request', 'That management token does not belong to that page.');
      }
    }
    const managementToken = brought ?? randomToken();
    const hash = await sha256Hex(managementToken);
    const row = this.publication();
    if (row?.lifecycle === 'removed') throw removed();
    if (this.claimed()) {
      if (row?.management_token_hash !== hash) throw alreadyClaimed();
    } else {
      const now = new Date().toISOString();
      this.sql.exec(
        'INSERT INTO publication (id, publication_id, revision, lifecycle, generated_at, management_token_hash, created_at, updated_at) ' +
          "VALUES (1, ?, 0, 'live', ?, ?, ?, ?) " +
          'ON CONFLICT(id) DO UPDATE SET publication_id = excluded.publication_id, ' +
          'management_token_hash = excluded.management_token_hash, updated_at = excluded.updated_at',
        publicationId,
        now,
        hash,
        now,
        now,
      );
      this.sql.exec(
        'INSERT INTO setup (id, consumed_at) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET consumed_at = excluded.consumed_at',
        now,
      );
      if (this.hosted) await this.ctx.storage.setAlarm(Date.now() + KEEP_MS);
    }
    await directory(this.env)?.add(publicationId);
    return json({ publicationId, managementToken, origin: new URL(request.url).origin });
  }

  private async forget(publicationId: string): Promise<void> {
    // With the alarm, or it would wake an object that has nothing left to delete.
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
    await directory(this.env)?.forget(publicationId);
  }

  private claimed(): boolean {
    const row = this.sql.exec<{ consumed_at: string | null }>('SELECT consumed_at FROM setup WHERE id = 1');
    return Boolean(row.toArray()[0]?.consumed_at);
  }

  /** Delete a page nobody has updated for a while, or look again when it would be due. */
  async alarm(): Promise<void> {
    const row = this.started() ? this.publication() : null;
    // A page that was taken down stays down.
    if (!row || row.lifecycle === 'removed') return;
    const due = Date.parse(row.updated_at) + (row.lifecycle === 'final' ? KEEP_FINAL_MS : KEEP_MS);
    if (due > Date.now()) return this.ctx.storage.setAlarm(due);
    this.hangUp('deleted');
    await this.forget(row.publication_id);
  }

  // -------------------------------------------------------------------------
  // For whoever runs this copy. The router checks their token.
  // -------------------------------------------------------------------------

  private remove(): Response {
    const row = this.publication();
    if (!row) throw new HttpError(404, 'not-found', 'No such tournament.');
    this.erase();
    this.setLifecycle('removed');
    this.hangUp('removed');
    return json({ publicationId: row.publication_id, removed: true });
  }

  /** Let the publisher use it again. What was on it is gone until Director sends it. */
  private async restore(): Promise<Response> {
    const row = this.publication();
    if (row?.lifecycle !== 'removed') throw new HttpError(404, 'not-found', 'That page was not removed.');
    this.setLifecycle('unpublished');
    if (this.hosted) await this.ctx.storage.setAlarm(Date.now() + KEEP_MS);
    return json({ publicationId: row.publication_id, removed: false });
  }

  private erase(): void {
    this.sql.exec('DELETE FROM section');
    this.sql.exec('DELETE FROM game');
    this.sql.exec('DELETE FROM event');
  }

  private setLifecycle(lifecycle: Lifecycle): void {
    this.sql.exec(
      'UPDATE publication SET lifecycle = ?, updated_at = ? WHERE id = 1',
      lifecycle,
      new Date().toISOString(),
    );
  }

  private hangUp(why: string): void {
    for (const socket of this.ctx.getWebSockets()) {
      try {
        socket.close(1000, why);
      } catch {
        // Already gone.
      }
    }
  }

  private async putSnapshot(request: Request): Promise<Response> {
    // Deliberately accepted while unpublished: publishing a full snapshot is how a director who
    // unpublished by mistake puts the tournament back. Delete, which is the irreversible one, has
    // already destroyed the credential by the time it could matter.
    await this.publisher(request);
    const body = (await this.readJson(request)) as { snapshot?: unknown };
    const row = this.writable();
    const snapshot = parseSnapshot(body.snapshot ?? body);
    if (snapshot.publicationId !== row.publication_id) {
      throw new HttpError(400, 'bad-request', 'That snapshot is for a different publication.');
    }
    if (snapshot.revision <= row.revision) {
      throw new HttpError(409, 'conflict', 'That revision has already been published.', row.revision);
    }
    const sections: Partial<QbliveSections> = {};
    for (const name of qbliveSectionNames) {
      (sections as Record<string, unknown>)[name] = snapshot[name];
    }
    this.writeSections(sections, snapshot.revision);
    this.setRevision(
      row.publication_id,
      snapshot.revision,
      snapshot.generatedAt,
      snapshot.final ? 'final' : 'live',
    );
    const event: QbliveEvent = {
      revision: snapshot.revision,
      generatedAt: snapshot.generatedAt,
      sections,
      // Said both ways, because a client goes on thinking a page is final until it hears otherwise.
      ...(snapshot.final || row.lifecycle === 'final' ? { final: snapshot.final } : {}),
    };
    this.appendEvent(event);
    this.broadcast({ type: 'event', event });
    return json({ publicationId: row.publication_id, revision: snapshot.revision, final: snapshot.final });
  }

  private async postSections(request: Request): Promise<Response> {
    await this.publisher(request);
    const body = (await this.readJson(request)) as {
      baseRevision?: unknown;
      revision?: unknown;
      generatedAt?: unknown;
      sections?: unknown;
    };
    const row = this.writable();
    if (row.lifecycle !== 'live') {
      throw new HttpError(409, 'conflict', 'This tournament is no longer accepting updates.', row.revision);
    }
    if (typeof body.baseRevision !== 'number' || typeof body.revision !== 'number') {
      throw new HttpError(400, 'bad-request', '`baseRevision` and `revision` are required.');
    }
    if (typeof body.generatedAt !== 'string') {
      throw new HttpError(400, 'bad-request', '`generatedAt` is required.');
    }
    if (body.revision <= row.revision) {
      throw new HttpError(409, 'conflict', 'That revision has already been published.', row.revision);
    }
    if (body.baseRevision !== row.revision) {
      // The publisher's idea of where the tournament is does not match ours. Refusing with our
      // revision lets it repair with a full snapshot instead of stacking an update on the wrong base.
      throw new HttpError(409, 'conflict', 'The publication has moved on.', row.revision);
    }
    const sections = parseSections(body.sections);
    if (Object.keys(sections).length === 0) {
      throw new HttpError(400, 'bad-request', 'A section update must name at least one section.');
    }
    this.writeSections(sections, body.revision);
    this.setRevision(row.publication_id, body.revision, body.generatedAt, 'live');
    const event: QbliveEvent = { revision: body.revision, generatedAt: body.generatedAt, sections };
    this.appendEvent(event);
    this.broadcast({ type: 'event', event });
    return json({ publicationId: row.publication_id, revision: body.revision, final: false });
  }

  /**
   * Box scores, each by its game's id. `null` takes one off, and `replace` takes off all that were there before.
   *
   * They have no revision, and nobody is told: the results say which box score goes with them. A page that is final
   * takes them too, because a last result can come with one.
   */
  private async postGames(request: Request): Promise<Response> {
    const row = await this.publisher(request);
    const body = (await this.readJson(request)) as { replace?: unknown; games?: unknown };
    if (typeof body.games !== 'object' || body.games === null || Array.isArray(body.games)) {
      throw new HttpError(400, 'bad-request', '`games` is required.');
    }
    // All of it is checked before any of it is kept.
    const games = Object.entries(body.games).map(([id, value]): [string, QbliveGameBox | null] => {
      const box = value === null ? null : parseGameBox(value, `games.${id}`);
      if (box && box.gameId !== id)
        throw new HttpError(400, 'bad-request', 'That box score is for another game.');
      return [id, box];
    });
    // An update that would leave too many changes nothing: what was there is still pointed to by the results.
    const kept = this.ctx.storage.transactionSync(() => {
      if (body.replace === true) this.sql.exec('DELETE FROM game');
      for (const [id, box] of games) {
        if (box)
          this.sql.exec('INSERT OR REPLACE INTO game (id, body) VALUES (?, ?)', id, JSON.stringify(box));
        else this.sql.exec('DELETE FROM game WHERE id = ?', id);
      }
      const [{ count, bytes }] = this.sql
        .exec<{ count: number; bytes: number }>(
          'SELECT COUNT(*) AS count, COALESCE(SUM(length(CAST(body AS BLOB))), 0) AS bytes FROM game',
        )
        .toArray();
      if (count > qbliveLimits.maxResults || (this.hosted && bytes > hostedLimits.maxGameBytes)) {
        throw new HttpError(413, 'payload-too-large', 'That is too many box scores.');
      }
      return count;
    });
    return json({ publicationId: row.publication_id, revision: row.revision, games: kept });
  }

  /**
   * An announcement is published as an `announcements` section update.
   *
   * A separate route rather than "just send sections" because Director treats an announcement as a
   * durable event with its own audit trail and its own push class, and because a push gateway needs
   * to be able to tell an announcement from a score tick without diffing.
   */
  private async postAnnouncement(request: Request): Promise<Response> {
    await this.publisher(request);
    const body = (await this.readJson(request)) as { revision?: unknown; announcement?: unknown };
    const row = this.writable();
    if (row.lifecycle !== 'live') {
      throw new HttpError(409, 'conflict', 'This tournament is no longer accepting updates.', row.revision);
    }
    if (typeof body.revision !== 'number' || body.revision <= row.revision) {
      throw new HttpError(409, 'conflict', 'That revision has already been published.', row.revision);
    }
    const parsed = parseSections({ announcements: [body.announcement] });
    const announcement = parsed.announcements?.[0];
    if (!announcement) throw new HttpError(400, 'bad-request', 'An announcement is required.');
    const existing = this.readSections()?.announcements ?? [];
    const merged = [announcement, ...existing.filter((entry) => entry.id !== announcement.id)].slice(
      0,
      qbliveLimits.maxAnnouncements,
    );
    const generatedAt = announcement.updatedAt ?? announcement.publishedAt;
    this.writeSections({ announcements: merged }, body.revision);
    this.setRevision(row.publication_id, body.revision, generatedAt, 'live');
    const event: QbliveEvent = { revision: body.revision, generatedAt, sections: { announcements: merged } };
    this.appendEvent(event);
    this.broadcast({ type: 'event', event });
    return json({ publicationId: row.publication_id, revision: body.revision, final: false });
  }

  private async finalize(request: Request): Promise<Response> {
    await this.publisher(request);
    const body = (await this.readJson(request)) as { revision?: unknown; snapshot?: unknown };
    const row = this.writable();
    const snapshot = parseSnapshot(body.snapshot);
    if (snapshot.revision <= row.revision) {
      throw new HttpError(409, 'conflict', 'That revision has already been published.', row.revision);
    }
    const sections: Partial<QbliveSections> = {};
    for (const name of qbliveSectionNames) (sections as Record<string, unknown>)[name] = snapshot[name];
    this.writeSections(sections, snapshot.revision);
    this.setRevision(row.publication_id, snapshot.revision, snapshot.generatedAt, 'final');
    const event: QbliveEvent = {
      revision: snapshot.revision,
      generatedAt: snapshot.generatedAt,
      sections,
      final: true,
    };
    this.appendEvent(event);
    this.broadcast({ type: 'final', revision: snapshot.revision });
    return json({ publicationId: row.publication_id, revision: snapshot.revision, final: true });
  }

  /**
   * Stop serving the tournament publicly while keeping it recoverable.
   *
   * Distinct from delete: the state stays, the credential stays valid, and a director who
   * unpublished by mistake can publish again. Sockets are closed because a client holding one
   * would otherwise keep showing a tournament that is no longer public.
   */
  private async unpublish(request: Request): Promise<Response> {
    const row = await this.publisher(request);
    // On the hosted copy, turning Live off deletes what was on the page. Director sends it all again if needed.
    if (this.hosted) this.erase();
    this.setLifecycle('unpublished');
    this.hangUp('unpublished');
    return json({ publicationId: row.publication_id, revision: row.revision, final: false });
  }

  /**
   * Destroy the publication.
   *
   * `deleteAll` rather than dropping tables, so nothing survives in key-value storage either. The
   * object stops existing; a later request to the same id gets a fresh, unclaimed one. Only a Director with
   * the setup token, or on the hosted copy with the key that the id was made from, can start it again.
   */
  private async destroy(request: Request): Promise<Response> {
    const row = await this.publisher(request);
    this.hangUp('deleted');
    await this.forget(row.publication_id);
    return json({ publicationId: row.publication_id, revision: row.revision, final: false });
  }

  private setRevision(
    publicationId: string,
    revision: number,
    generatedAt: string,
    lifecycle: Lifecycle,
  ): void {
    this.sql.exec(
      'INSERT INTO publication (id, publication_id, revision, lifecycle, generated_at, created_at, updated_at) ' +
        'VALUES (1, ?, ?, ?, ?, ?, ?) ' +
        'ON CONFLICT(id) DO UPDATE SET revision = excluded.revision, lifecycle = excluded.lifecycle, ' +
        'generated_at = excluded.generated_at, updated_at = excluded.updated_at',
      publicationId,
      revision,
      lifecycle,
      generatedAt,
      new Date().toISOString(),
      new Date().toISOString(),
    );
  }
}

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly currentRevision?: number,
  ) {
    super(message);
    this.name = 'HttpError';
  }

  toResponse(): Response {
    return json(
      {
        error: this.code,
        message: this.message,
        ...(this.currentRevision === undefined ? {} : { currentRevision: this.currentRevision }),
      },
      this.status,
    );
  }
}

const removed = () => new HttpError(403, 'removed', 'This page was taken down.');
const alreadyClaimed = () => new HttpError(403, 'forbidden', 'This backend has already been claimed.');
export const tooMany = () => new HttpError(429, 'rate-limited', 'Too many requests. Try again later.');

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      // Public tournament data, read by browsers on any origin. There is nothing here that a
      // cross-origin read could learn that a direct read could not, and no credentials are honoured.
      'access-control-allow-origin': '*',
      'access-control-expose-headers': 'etag',
      ...headers,
    },
  });
}

import { directory } from './directory';
import { publicationIdFor } from './ids';
import { Limiter } from './limiter';
import { isSha256Hex, randomToken, sha256Hex, timingSafeEqual } from './runtime/credentials';
import { clampPage as clamp } from './runtime/replay';

export { clamp, randomToken, sha256Hex, timingSafeEqual };
