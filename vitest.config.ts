import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

// Backend tests run inside workerd with isolated local D1 storage; migrations are applied in setup.
export default defineConfig(async () => {
  const migrations = await readD1Migrations('backend/migrations');
  return {
    plugins: [
      cloudflareTest({
        main: './backend/src/index.ts',
        wrangler: { configPath: './wrangler.jsonc' },
        miniflare: {
          // S06: local simulated private media bucket (production has no R2 binding until R2 is enabled).
          r2Buckets: ['MEDIA'],
          // Test-only fixture values; not real credentials.
          bindings: {
            TEST_MIGRATIONS: migrations,
            APP_ENV: 'development',
            APP_PASSWORD: 'vitest-fixture-password',
            SESSION_SECRET: 'vitest-fixture-session-secret-0123456789abcdef',
          },
        },
      }),
    ],
    test: {
      include: ['backend/test/**/*.test.ts'],
      setupFiles: ['backend/test/apply-migrations.ts'],
    },
  };
});
