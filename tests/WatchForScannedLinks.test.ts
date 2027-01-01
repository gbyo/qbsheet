import { expect, test, vi } from 'vitest';
import { watchForScannedLinks } from '../src/app/ScannedQbsheetCode';

function page() {
  const heard: (() => void)[] = [];
  const location = { href: 'https://qbsheet.com/', reload: vi.fn() };
  watchForScannedLinks({
    location,
    addEventListener: (_: string, f: () => void) => heard.push(f),
  } as unknown as Window);
  const arrive = (href: string) => {
    location.href = href;
    heard.forEach((f) => f());
  };
  return { arrive, reload: location.reload };
}

test('a room’s code opened in the tab that already shows Scorer takes effect', () => {
  const { arrive, reload } = page();
  arrive('http://192.168.1.20:4801/scorer/#j=abc_DEF-123');
  expect(reload).toHaveBeenCalledTimes(1);
});

test('any other change of address leaves the page alone', () => {
  const { arrive, reload } = page();
  arrive('https://qbsheet.com/#');
  arrive('https://qbsheet.com/#practice');
  expect(reload).not.toHaveBeenCalled();
});
