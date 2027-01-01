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

/** "10:30 AM", or however this computer writes a time, from minutes after midnight. */
export const clock = (minutes: number) =>
  new Date(2000, 0, 1, 0, minutes).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

/** The same, from milliseconds since 1970. */
export const timeOf = (at: number) =>
  new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

/** "45 minutes", "1 hour", "2 hours 10 minutes" */
export const lasting = (minutes: number) => {
  const [h, m] = [Math.floor(minutes / 60), minutes % 60];
  return [h && count(h, 'hour'), (m || !h) && count(m, 'minute')].filter(Boolean).join(' ');
};

/** "$80" or "$7.50", from cents. */
export const money = (cents: number) => {
  const whole = Math.abs(cents) / 100;
  return `${cents < 0 ? '−' : ''}$${Number.isInteger(whole) ? whole : whole.toFixed(2)}`;
};

/** Cents from what somebody typed, such as "$7.50". Nothing typed is zero, and `null` is not an amount. */
export const cents = (typed: string) => {
  const text = typed.replace(/[$,\s]/g, '').replace('−', '-');
  if (!text) return 0;
  return /^-?\d*\.?\d{0,2}$/.test(text) && /\d/.test(text) ? Math.round(Number(text) * 100) : null;
};
