import { cloudflareTest } from '@cloudflare/vitest-pool-workers';
import { defineConfig } from 'vitest/config';

/** Tests run in workerd, the real Workers runtime. */
export default defineConfig({
  plugins: [cloudflareTest({ singleWorker: true, wrangler: { configPath: './wrangler.hosted.jsonc' } })],
  test: { include: ['test/**/*.test.ts'] },
});
