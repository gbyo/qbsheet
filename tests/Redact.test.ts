/**
 * The redaction has to be right, because what it cleans ends up in a file attached to a support email.
 * So the cases below are deliberately adversarial and the bar is over-redaction, not elegance.
 */
import { describe, expect, test } from 'vitest';
import { detailLimit, redact } from '../src/app/Redact';

describe('redacting text somebody else wrote', () => {
  test.each([
    ['Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9', 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9'],
    ['token=abc123def456ghi789jkl', 'abc123def456ghi789jkl'],
    ['access_token: 9f8e7d6c5b4a39281706', '9f8e7d6c5b4a39281706'],
    ['sessionToken=abc7', 'abc7'],
    ['accessToken: xy9', 'xy9'],
    ['Bearer q7x', 'q7x'],
    ['pairing code=884213', '884213'],
    ['session: sess_01HQ2X3Y4Z5A6B7C8D9E', 'sess_01HQ2X3Y4Z5A6B7C8D9E'],
    ['secret=hunter2hunter2hunter2', 'hunter2hunter2hunter2'],
    ['?auth=Zm9vYmFyYmF6cXV1eA', 'Zm9vYmFyYmF6cXV1eA'],
  ])('%s does not survive', (input, secret) => {
    expect(redact(input)).not.toContain(secret);
  });

  test('a query string is removed wholesale, whatever is in it', () => {
    // The case that matters most: nobody has to have anticipated the parameter name.
    const cleaned = redact('POST http://192.168.1.24:8787/qbtcp/v1/session?t=Q7xR2&room=204 failed');

    expect(cleaned).not.toContain('Q7xR2');
    expect(cleaned).toContain('http://192.168.1.24:8787/qbtcp/v1/session');
  });

  test('a long unbroken run of token characters goes even with no label at all', () => {
    expect(redact('unexpected value 4f8a2b9c1d7e3f5a6b8c9d0e')).toBe('unexpected value [redacted]');
  });

  test('ordinary server text survives, so the log stays useful', () => {
    expect(redact('Room is not the writer for this session')).toBe('Room is not the writer for this session');
    expect(redact('HTTP 503 from tournament control')).toBe('HTTP 503 from tournament control');
    expect(redact('Timed out after 4000 ms')).toBe('Timed out after 4000 ms');
  });

  test('a stack trace cannot fill the file', () => {
    const long = redact('x'.repeat(5000));

    expect(long.length).toBeLessThanOrEqual(detailLimit + 1);
  });
});
