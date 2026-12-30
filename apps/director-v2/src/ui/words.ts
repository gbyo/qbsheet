export const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export const list = (items: string[]) =>
  items.length < 3 ? items.join(' and ') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;

/** A score for people to read: with a real minus sign, not a hyphen. */
export const points = (n: number) => String(n).replace('-', '−');

/** "4 min", for how long a room has been quiet. */
export function ago(at: number, now: number) {
  const minutes = Math.floor((now - at) / 60_000);
  if (minutes < 1) return 'under a minute';
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

/** "Saturday, January 16, 2027" from "2027-01-16". Anything else is shown as it was typed. */
export function longDate(date: string) {
  const [, y, m, d] = /^(\d{4})-(\d\d)-(\d\d)$/.exec(date) ?? [];
  if (!y) return date;
  return new Date(Number(y), Number(m) - 1, Number(d)).toLocaleDateString(undefined, {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
}

/** Where to type a room's code: the page its QR code opens, and `join`. */
export function joinPage(link: string): string {
  const { host, pathname } = new URL(link);
  return `${host}${pathname.replace(/[^/]*$/, '')}join`;
}
