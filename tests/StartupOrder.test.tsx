/**
 * @vitest-environment jsdom
 */

/**
 * The order of the first three things this application does.
 *
 * A room card in the address bar is a secret, and it is acceptable for exactly as long as it takes to
 * read it. That is an ordering between statements in `main.tsx` that a well-meaning import sort would
 * happily break, so the order is asserted: by the time the error logger is installed the fragment is
 * gone, and by the time React is handed a tree it is still gone. The logger matters because it stamps
 * `event.filename` on an uncaught exception, which during startup is the page URL.
 */
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const card = 'cm9vbS1jYXJkLXNlY3JldA';
const launchFragment = `#j=${card}`;

/** What the URL looked like at each step of startup, in the order the steps ran. */
const timeline: { step: string; href: string }[] = [];

vi.mock('../src/app/ErrorLog', () => ({
  watchForErrors: () => {
    timeline.push({ step: 'watchForErrors', href: window.location.href });
    return () => undefined;
  },
}));

vi.mock('../src/pwa/registerServiceWorker', () => ({
  registerServiceWorker: () => {
    timeline.push({ step: 'registerServiceWorker', href: window.location.href });
  },
}));

vi.mock('../src/app/App', () => {
  timeline.push({ step: 'App.module', href: window.location.href });
  return {
    default: () => {
      timeline.push({ step: 'render', href: window.location.href });
      return null;
    },
  };
});

vi.mock('../src/app/RecoveryMode', () => ({
  default: () => null,
}));

vi.mock('react-dom/client', () => ({
  createRoot: () => ({
    render: () => {
      timeline.push({ step: 'createRoot.render', href: window.location.href });
    },
    unmount: () => undefined,
  }),
}));

beforeEach(() => {
  timeline.length = 0;
  document.body.innerHTML = '<div id="root"></div>';
  vi.resetModules();
});

afterEach(() => {
  window.history.replaceState(null, '', '/scoresheet/');
});

test('a room card is taken out of the address before the error logger and before React', async () => {
  window.history.replaceState(null, '', `/scoresheet/${launchFragment}`);

  await import('../src/main');

  // Every step of startup ran on a URL with nothing secret in it.
  expect(timeline.map((entry) => entry.step)).toEqual([
    'watchForErrors',
    'createRoot.render',
    'registerServiceWorker',
  ]);
  for (const entry of timeline) {
    expect(entry.href).not.toContain(card);
  }
  expect(window.location.pathname).toBe('/scoresheet/');
  expect(window.location.hash).toBe('');
});

test('a URL with no secret fragment starts up exactly as it always did', async () => {
  window.history.replaceState(null, '', '/scoresheet/#anchor');

  await import('../src/main');

  expect(timeline.map((entry) => entry.step)).toEqual([
    'watchForErrors',
    'createRoot.render',
    'registerServiceWorker',
  ]);
  expect(window.location.hash).toBe('#anchor');
});

test('the recovery query loads the safe screen without evaluating the normal app module', async () => {
  window.history.replaceState(null, '', '/scoresheet/?recovery=1#anchor');

  await import('../src/main');
  await vi.waitFor(() => {
    expect(timeline.some((entry) => entry.step === 'createRoot.render')).toBe(true);
  });

  expect(timeline.map((entry) => entry.step)).toEqual([
    'watchForErrors',
    'registerServiceWorker',
    'createRoot.render',
  ]);
  expect(timeline.some((entry) => entry.step === 'App.module')).toBe(false);
  expect(window.location.search).toBe('?recovery=1');
  expect(window.location.hash).toBe('#anchor');
});
