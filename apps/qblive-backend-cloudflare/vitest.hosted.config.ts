import { cloudflareTest } from '@cloudflare/vitest-pool-workers';
import { defineConfig } from 'vitest/config';

/** The same Worker, set up the way QBSheet hosts it for everyone. */
export default defineConfig({
  plugins: [
    cloudflareTest({
      singleWorker: true,
      wrangler: { configPath: './wrangler.jsonc' },
      miniflare: { bindings: { HOSTED: 'yes', OWNER_TOKEN: 'test-owner-token' } },
    }),
  ],
  test: { include: ['test/hosted/*.test.ts'] },
});
