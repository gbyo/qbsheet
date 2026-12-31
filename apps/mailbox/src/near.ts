/**
 * The staff codes of Directors connected from one network, so that people on the same network can ask to join
 * without typing one. It holds no names, and a code goes when its Director does. Like a code that was typed, it
 * opens nothing: the director still has to let each person in.
 */
import { DurableObject } from 'cloudflare:workers';

/** In case a Director went without a word. A connected one says it again every time it connects. */
const KEEP_MS = 14 * 60 * 60 * 1000;
/** More than this is a phone company's network, not a school's. */
const MOST = 5;

export class Near extends DurableObject<Cloudflare.Env> {
  async add(code: string): Promise<void> {
    await this.ctx.storage.put(code, Date.now());
    await this.ctx.storage.setAlarm(Date.now() + KEEP_MS);
  }

  async remove(code: string): Promise<void> {
    if (!(await this.ctx.storage.get(code))) return;
    await this.ctx.storage.delete(code);
    if (!(await this.ctx.storage.list({ limit: 1 })).size) await this.alarm();
  }

  /** Reading a network that nobody directs from writes nothing. */
  async codes(): Promise<string[]> {
    const all = await this.ctx.storage.list<number>();
    const fresh = [...all].filter(([, at]) => Date.now() - at < KEEP_MS).map(([code]) => code);
    return fresh.length > MOST ? [] : fresh;
  }

  async alarm() {
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }
}

/**
 * A name for the network an address is on. Devices behind one router share its IPv4 address. With IPv6 each has
 * its own, and the first half is the network.
 */
export async function networkOf(address: string): Promise<string> {
  const [head, tail] = address.toLowerCase().split('::');
  let network = address;
  if (address.includes(':')) {
    const [a, b] = [head.split(':').filter(Boolean), (tail ?? '').split(':').filter(Boolean)];
    const zeros = tail === undefined ? 0 : Math.max(0, 8 - a.length - b.length);
    const parts = [...a, ...Array<string>(zeros).fill('0'), ...b].slice(0, 4);
    network = parts.map((p) => p.replace(/^0+(?=.)/, '')).join(':');
  }
  const bytes = new TextEncoder().encode(`qbsheet network v1/${network}`);
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(hash.subarray(0, 16), (b) => b.toString(16).padStart(2, '0')).join('');
}
