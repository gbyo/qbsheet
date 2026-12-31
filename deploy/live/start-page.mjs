/** Start a page and put a made-up tournament on it, for tests:  node start-page.mjs ORIGIN  → "ID KEY" */
import { createHash, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';

const [origin] = process.argv.slice(2);
const key = randomBytes(32).toString('hex');
const hash = createHash('sha256').update(`qbsheet live v1/${key}`).digest().subarray(0, 20);
const id = Array.from(hash, (b) => '0123456789bcdfghjkmnpqrstvwxyz'[b % 30]).join('');
const fixture = new URL('../../packages/qblive-protocol/fixtures/snapshot-maximal.json', import.meta.url);
const page = { ...JSON.parse(await readFile(fixture, 'utf8')), publicationId: id, revision: 1 };
const send = async (method, path, body) => {
  const headers = { authorization: `Bearer ${key}`, 'content-type': 'application/json' };
  const answer = await fetch(`${origin}/qblive/v1/manage${path}`, {
    method,
    headers,
    body: JSON.stringify(body),
  });
  if (!answer.ok) throw new Error(`${path}: ${answer.status} ${await answer.text()}`);
};
await send('POST', '/claim', { publicationId: id, managementToken: key });
await send('PUT', `/tournaments/${id}/snapshot`, page);
console.log(id, key);
