/** Which tournament a room's typed code belongs to. That is all it is: it opens nothing. */
import { DurableObject } from 'cloudflare:workers';

const DAY_MS = 24 * 60 * 60 * 1000;

export class Code extends DurableObject<Cloudflare.Env> {
  private held = () => this.ctx.storage.get<{ mailbox: string; since: number }>('held');

  /** Reading a code that nobody has writes nothing. */
  async owner(): Promise<string | null> {
    return (await this.held())?.mailbox ?? null;
  }

  /** Take it, or keep it for another 30 days. False when another tournament has it. */
  async claim(mailbox: string): Promise<boolean> {
    const held = await this.held();
    if (held && held.mailbox !== mailbox) return false;
    if (!held || Date.now() - held.since > DAY_MS) {
      await this.ctx.storage.put('held', { mailbox, since: Date.now() });
      await this.ctx.storage.setAlarm(Date.now() + 30 * DAY_MS);
    }
    return true;
  }

  async release(mailbox: string): Promise<void> {
    if ((await this.owner()) === mailbox) await this.alarm();
  }

  async alarm() {
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }
}
