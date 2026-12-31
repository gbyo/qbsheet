/**
 * Whether this browser is one that somebody directs from. Small, because every visit to Scorer asks.
 * See docs/director-v2/SPEC.md, section 6.18.
 */
const FLAG = 'qbsheet-directing';
let code: string | null = null;

/** Take the code out of the address before anything else runs, as for a room's card. */
export function captureDirectingCode(target: Window = window): void {
  const found = /^#d=([\w-]+)$/.exec(target.location.hash);
  if (!found) return;
  code = found[1];
  target.history.replaceState(target.history.state, '', target.location.pathname + target.location.search);
}
export const takeCode = () => {
  const taken = code;
  code = null;
  return taken;
};

export function rememberDirecting(yes: boolean) {
  try {
    if (yes) localStorage.setItem(FLAG, '1');
    else localStorage.removeItem(FLAG);
  } catch {
    // Nothing is stored in this browser, so it lasts as long as the page does.
  }
}

/** A code in the address, or one that was used here before. */
export function isDirecting(): boolean {
  if (code !== null) return true;
  try {
    return localStorage.getItem(FLAG) === '1';
  } catch {
    return false;
  }
}
