import { describe, it, expect } from 'vitest';

import { validateEnv } from './env.validation.js';

describe('Environment Validation', () => {
  const validEnv = {
    NODE_ENV: 'test',
    PORT: '3000',
    DB_HOST: 'localhost',
    DB_PORT: '5432',
    DB_USERNAME: 'postgres',
    DB_PASSWORD: 'test_password',
    DB_DATABASE: 'min_ela_test',
  };

  it('should validate correct environment variables', () => {
    const result = validateEnv(validEnv);

    expect(result.PORT).toBe(3000);
    expect(result.DB_PORT).toBe(5432);
  });

  it('should reject missing database password', () => {
    expect(() =>
      validateEnv({
        ...validEnv,
        DB_PASSWORD: '',
      }),
    ).toThrow();
  });

  it('should reject invalid database port', () => {
    expect(() =>
      validateEnv({
        ...validEnv,
        DB_PORT: 'invalid',
      }),
    ).toThrow();
  });
});
