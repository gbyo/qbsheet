/**
 * How often something may happen, counted in memory.
 *
 * `workerd` marks its own rate limits as experimental, so the hosted copy counts for itself. It runs as one
 * process, so one count is enough. On Cloudflare each machine would keep its own.
 */
export class Limiter {
  private readonly seen = new Map<string, { count: number; until: number }>();

  constructor(
    private readonly most: number,
    private readonly periodMs: number,
    private readonly maxKeys = 20_000,
  ) {}

  /** Whether it is over the limit, without counting this one. */
  full(key: string, now = Date.now()): boolean {
    const entry = this.seen.get(key);
    return entry !== undefined && entry.until > now && entry.count >= this.most;
  }

  /** Count one, and say whether it may go ahead. */
  allow(key: string, now = Date.now()): boolean {
    if (this.full(key, now)) return false;
    const entry = this.seen.get(key);
    if (entry && entry.until > now) entry.count += 1;
    else {
      if (this.seen.size >= this.maxKeys) this.tidy(now);
      this.seen.set(key, { count: 1, until: now + this.periodMs });
    }
    return true;
  }

  private tidy(now: number): void {
    for (const [key, entry] of this.seen) if (entry.until <= now) this.seen.delete(key);
    // Still full, so forget the oldest rather than grow without end.
    for (const key of this.seen.keys()) {
      if (this.seen.size < this.maxKeys) break;
      this.seen.delete(key);
    }
  }
}
