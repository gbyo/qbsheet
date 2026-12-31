/** Things about QBSheet Live's service that are written in two places, because two programs need them. */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from 'vitest';

const read = (file: string) => readFileSync(path.join(process.cwd(), file), 'utf8');
const service = 'apps/qblive-backend-cloudflare';

test('Director knows the newest release of the service', () => {
  const released = /RELEASE = (\d+)/.exec(read(`${service}/src/release.ts`))?.[1];
  const known = /const RELEASE: u64 = (\d+)/.exec(read('crates/qb-hub/src/live.rs'))?.[1];
  expect(released).toBeTruthy();
  expect(known).toBe(released);
});

test('the container and the copy for Cloudflare are set up alike', () => {
  const container = JSON.parse(read('deploy/live/wrangler.json'));
  const cloudflare = JSON.parse(
    read(`${service}/wrangler.hosted.jsonc`)
      .replace(/^\s*\/\/.*$/gm, '')
      .replace(/,(\s*[}\]])/g, '$1'),
  );
  for (const part of ['compatibility_date', 'compatibility_flags', 'vars', 'durable_objects', 'migrations']) {
    expect(container[part], part).toEqual(cloudflare[part]);
  }
});
