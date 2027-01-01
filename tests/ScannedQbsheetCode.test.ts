import { expect, test, vi } from 'vitest';
import { parseScannedQbsheetCode, readScannedQbsheetCode } from '../src/app/ScannedQbsheetCode';
import { encodePortableGameSetup } from '../src/game/PortableGameSetup';
import { portableInput } from './portableSetupFixtures';
test('the code on a room’s door is recognized, whichever address Director printed', () => {
  expect(parseScannedQbsheetCode('https://qbsheet.com/#j=abc_12-Z')).toEqual({
    kind: 'room-card',
    card: 'abc_12-Z',
  });
  expect(parseScannedQbsheetCode('https://qbsheet.com/#j=')).toEqual({ kind: 'other' });
  expect(parseScannedQbsheetCode('https://qbsheet.com/#d=abc_12-Z')).toEqual({
    kind: 'directing',
    code: 'abc_12-Z',
  });
  expect(parseScannedQbsheetCode('https://qbsheet.com/#r=abZz12')).toEqual({
    kind: 'room-link',
    link: 'abZz12',
  });
});
test('dispatch routes a portable setup to review', () => {
  const encoded = encodePortableGameSetup(portableInput());
  if (!encoded.ok) throw new Error(encoded.message);
  const close = vi.fn(),
    review = vi.fn();
  expect(readScannedQbsheetCode(encoded.text, close, review)).toBeNull();
  expect(close).toHaveBeenCalledWith(false);
  expect(review).toHaveBeenCalledWith(portableInput());
});
test.each(['QBSHEET-SETUP:1:!', 'QBSHEET-SETUP:99:AA', 'https://unrelated.example/'])(
  'a rejected payload leaves the scanner open: %s',
  (text) => {
    const close = vi.fn(),
      review = vi.fn();
    expect(readScannedQbsheetCode(text, close, review)).toEqual(expect.any(String));
    expect(close).not.toHaveBeenCalled();
    expect(review).not.toHaveBeenCalled();
  },
);
