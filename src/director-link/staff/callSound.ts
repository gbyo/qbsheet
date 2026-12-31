/** Whether this device makes a sound when a room asks for somebody. It does until it is told not to. */
const KEY = 'qbsheet.call-sound';

export function callSound(): boolean {
  try {
    return localStorage.getItem(KEY) !== 'off';
  } catch {
    return true;
  }
}

export function rememberCallSound(on: boolean): void {
  try {
    if (on) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, 'off');
  } catch {
    // It lasts as long as the page does.
  }
}
