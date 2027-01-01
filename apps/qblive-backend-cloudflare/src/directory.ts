import { DurableObject } from 'cloudflare:workers';

/**
 * Every page on the hosted copy.
 *
 * Asking about a page wakes its object, and an object leaves a database behind even when there is nothing in
 * it. So the hosted copy looks here first, and a wrong address costs nothing. Limiting guesses by network
 * address instead would let one person shut out everybody else in the same building.
 */
export class QbliveDirectory extends DurableObject<Cloudflare.Env> {
  constructor(ctx: DurableObjectState, env: Cloudflare.Env) {
    super(ctx, env);
    ctx.storage.sql.exec('CREATE TABLE IF NOT EXISTS page (id TEXT PRIMARY KEY, started_at TEXT NOT NULL)');
  }

  has(id: string): boolean {
    return this.ctx.storage.sql.exec('SELECT 1 FROM page WHERE id = ?', id).toArray().length > 0;
  }

  add(id: string): void {
    const now = new Date().toISOString();
    this.ctx.storage.sql.exec('INSERT OR IGNORE INTO page (id, started_at) VALUES (?, ?)', id, now);
  }

  forget(id: string): void {
    this.ctx.storage.sql.exec('DELETE FROM page WHERE id = ?', id);
  }

  /** The newest first, for whoever runs this copy. */
  list(): { id: string; startedAt: string }[] {
    return this.ctx.storage.sql
      .exec<{ id: string; startedAt: string }>(
        'SELECT id, started_at AS startedAt FROM page ORDER BY started_at DESC LIMIT 500',
      )
      .toArray();
  }
}

/** The list, or nothing on a director's own copy, which only its director can start pages on. */
export function directory(env: Cloudflare.Env): DurableObjectStub<QbliveDirectory> | null {
  const all = env.HOSTED === 'yes' ? env.QBLIVE_DIRECTORY : undefined;
  return all ? all.get(all.idFromName('all')) : null;
}
