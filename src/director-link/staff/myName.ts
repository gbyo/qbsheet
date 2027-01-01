/** The name last typed on this device, so that nobody types it at every tournament. */
const KEY = 'qbsheet.my-name';

export function myName(): string {
  try {
    return localStorage.getItem(KEY) ?? '';
  } catch {
    return '';
  }
}

export function rememberName(name: string): void {
  try {
    if (name.trim()) localStorage.setItem(KEY, name.trim());
  } catch {
    // It is typed again next time.
  }
}
