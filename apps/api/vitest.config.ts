import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['test/**/*.spec.ts', 'src/**/*.spec.ts'],
    // Login-limit tests run many real Argon2 hashes; give slower machines headroom
    testTimeout: 30_000,
    // Test-only key so 2FA encryption tests run without a real secret (no code fallback, DA-20)
    env: {
      TWO_FACTOR_ENCRYPTION_KEY: 'vitest-only-two-factor-key-0123456789abcdef',
    },
  },
});
