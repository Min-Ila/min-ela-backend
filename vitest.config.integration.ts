import { defineConfig } from 'vitest/config';

export default defineConfig({
  oxc: { decorator: { legacy: true, emitDecoratorMetadata: true } },
  test: {
    include: ['test/integration/**/*.spec.ts', 'test/warehouses.e2e-spec.ts'],
    testTimeout: 15_000,
    hookTimeout: 20_000,
  },
});
