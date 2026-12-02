import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/integration/**/*.spec.ts'],
    testTimeout: 15_000,
    hookTimeout: 20_000,
  },
});
