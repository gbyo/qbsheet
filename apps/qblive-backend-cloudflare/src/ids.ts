/** The characters of a publication id. It is typed and read aloud, so it has no vowels to spell words with. */
const letters = '0123456789bcdfghjkmnpqrstvwxyz';

/**
 * The page that a management token publishes to. Must match `publication_for` in crates/qb-hub/src/live.rs.
 *
 * Made from the token, so that only the Director holding it can start the page, even on an empty server.
 */
export async function publicationIdFor(token: string): Promise<string> {
  const bytes = new TextEncoder().encode(`qbsheet live v1/${token}`);
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(hash.subarray(0, 20), (byte) => letters[byte % letters.length]).join('');
}
