/**
 * Taking secrets out of text somebody else wrote, before it is shown or exported.
 *
 * The error log and the diagnostics file are designed to be emailed to a stranger who is helping debug
 * a tournament, so this is the reason the export is safe to offer at all. An error message is passed
 * through `redact` rather than trusted, because nobody here decided what is in it.
 */

/** Longest a detail may be. A stack trace does not get to fill the file. */
export const detailLimit = 200;

/**
 * Strip anything that might be a credential out of text somebody else wrote.
 *
 * Three shapes, and the order matters — URLs are cleaned before the token sweep so that a path segment
 * is not mistaken for a secret and a secret in a query string is definitely gone either way:
 *
 *   1. Any `key=value` pair whose key looks like a secret, plus ordinary `Bearer value` syntax.
 *   2. Whole query strings on anything URL-shaped, because a query string is where a token ends up when
 *      somebody is in a hurry.
 *   3. Long unbroken runs of token-ish characters, which is what a bearer token, a session id or a
 *      base64 blob looks like with the label removed.
 *
 * Over-redacting is the correct failure direction. A diagnostics file that says `[redacted]` where a
 * request id used to be is mildly annoying; one that says `Bearer eyJ…` in a support email has given
 * somebody else a credential.
 */
export function redact(text: string): string {
  const cleaned = text
    .replace(/\bBearer\s+\S+/gi, 'Bearer [redacted]')
    .replace(
      /\b(token|access[_-]?token|session(?:[_-]?token)?|secret|code|key|password|auth|bearer)\b\s*[=:]\s*\S+/gi,
      '$1=[redacted]',
    )
    .replace(/(\bhttps?:\/\/[^\s?]+)\?\S*/gi, '$1?[redacted]')
    .replace(/\b[A-Za-z0-9_-]{20,}\b/g, '[redacted]');
  return cleaned.length > detailLimit ? `${cleaned.slice(0, detailLimit)}…` : cleaned;
}
