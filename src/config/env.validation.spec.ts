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

    AUTH0_DOMAIN: 'test-tenant.us.auth0.com',
    AUTH0_AUDIENCE: 'https://api.example.com',
    AUTH0_MANAGEMENT_CLIENT_ID: 'test-client-id',
    AUTH0_MANAGEMENT_CLIENT_SECRET: 'test-client-secret',
    AUTH0_MANAGEMENT_AUDIENCE: 'https://test-tenant.us.auth0.com/api/v2/',
    AUTH0_ALLOWED_CLIENT_IDS: 'test-spa-client-id',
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

  it('accepts empty Cloudinary placeholders in shared environment validation', () => {
    const placeholders = {
      CLOUDINARY_CLOUD_NAME: '',
      CLOUDINARY_API_KEY: '',
      CLOUDINARY_API_SECRET: '',
    };

    expect(validateEnv({ ...validEnv, ...placeholders })).toMatchObject(
      placeholders,
    );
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
