import { describe, it, expect } from 'vitest';
import { getCACertificates } from 'node:tls';

import {
  validateDatabaseEnv,
  validateEnv,
} from '../../../project/src/config/env.validation.js';

describe('Environment Validation', () => {
  const namespace = 'https://claims.example.com/min-ela';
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
    AUTH0_CUSTOMER_CLIENT_IDS: 'test-spa-client-id',
    AUTH0_CUSTOMER_CONNECTIONS: 'fixture-cn',
    REDIS_URL: 'redis://127.0.0.1:6379/0',
    MSGPLUS_BASE_URL: 'https://sms.msgplus.tech/api/v1',
    MSGPLUS_API_KEY: 'test-msgplus-api-key',
    MSGPLUS_SENDER_NAME: 'Msgplus',
    MSGPLUS_TEMPLATE_ID: '3',
    OTP_HMAC_SECRET: 'a'.repeat(64),
  };
  const production = {
    ...validEnv,
    NODE_ENV: 'production',
    AUTH0_ACCESS_CLAIM_NAMESPACE: namespace,
  };

  it('should validate correct environment variables', () => {
    const result = validateEnv(validEnv);

    expect(result.PORT).toBe(3000);
    expect(result.DB_PORT).toBe(5432);
    expect(result.AUTH0_CUSTOMER_CLIENT_IDS).toEqual(['test-spa-client-id']);
    expect(result.AUTH0_CUSTOMER_CONNECTIONS).toEqual(['fixture-cn']);
  });

  it('defaults customer demo to off and allows explicit activation only outside production', () => {
    expect(validateEnv(validEnv).DEMO_CUSTOMER_FLOW).toBe(false);
    expect(
      validateEnv({ ...validEnv, DEMO_CUSTOMER_FLOW: 'true' })
        .DEMO_CUSTOMER_FLOW,
    ).toBe(true);
    expect(() =>
      validateEnv({ ...production, DEMO_CUSTOMER_FLOW: 'true' }),
    ).toThrow(/DEMO_CUSTOMER_FLOW/);
  });

  it('validates database CLI settings without service credentials', () => {
    const { DB_HOST, DB_PORT, DB_USERNAME, DB_PASSWORD, DB_DATABASE } =
      validEnv;
    const database = {
      DB_HOST,
      DB_PORT,
      DB_USERNAME,
      DB_PASSWORD,
      DB_DATABASE,
    };
    expect(validateDatabaseEnv(database)).toEqual({
      ...database,
      DB_PORT: 5432,
    });
    expect(() => validateEnv(database)).toThrow(/AUTH0_DOMAIN/);
  });

  it('accepts verified transport with bundled or explicit CA trust', () => {
    const [ca] = getCACertificates('bundled');
    const remote = {
      ...production,
      DB_HOST: 'postgres.example.test',
      DB_TLS: 'true',
      REDIS_URL: 'rediss://redis.example.test:6380/15',
      OSRM_BASE_URL: 'https://routing.example.test/osrm',
    };
    expect(validateEnv(remote).DB_TLS).toBe(true);
    expect(
      validateEnv({ ...remote, DB_TLS_CA_PEM: ca, REDIS_TLS_CA_PEM: ca }),
    ).toMatchObject({ DB_TLS_CA_PEM: ca.trim(), REDIS_TLS_CA_PEM: ca.trim() });
    expect(() => validateDatabaseEnv({ ...remote, DB_TLS: 'false' })).toThrow(
      /DB_TLS/,
    );
  });

  it.each([
    [{ DB_HOST: '10.0.0.2' }, /DB_TLS/],
    [{ REDIS_URL: 'redis://redis.example.test:6379/15' }, /REDIS_URL/],
    [{ OSRM_BASE_URL: 'http://routing.example.test' }, /OSRM_BASE_URL/],
    [{ REDIS_URL: 'rediss://redis.example.test/hello' }, /REDIS_URL/],
    [{ REDIS_URL: 'rediss://redis.example.test/?tls=false' }, /REDIS_URL/],
    [{ NODE_TLS_REJECT_UNAUTHORIZED: '0' }, /NODE_TLS_REJECT_UNAUTHORIZED/],
    [{ DB_TLS: 'true', DB_TLS_CA_PEM: 'invalid' }, /DB_TLS_CA_PEM/],
    [
      { REDIS_URL: 'rediss://redis.example.test', REDIS_TLS_CA_PEM: 'invalid' },
      /REDIS_TLS_CA_PEM/,
    ],
  ])('rejects unsupported production transport %j', (overrides, field) => {
    expect(() => validateEnv({ ...production, ...overrides })).toThrow(field);
  });

  it.each(['development', 'test', 'production'])(
    'rejects disabled certificate verification for the %s migration CLI',
    (NODE_ENV) => {
      const database = {
        NODE_ENV,
        DB_HOST: '127.0.0.1',
        DB_PORT: '5432',
        DB_USERNAME: 'migrator',
        DB_PASSWORD: 'local-only',
        DB_DATABASE: 'min_ela',
      };
      for (const value of ['0', '', 'false'])
        expect(() =>
          validateDatabaseEnv({
            ...database,
            NODE_TLS_REJECT_UNAUTHORIZED: value,
          }),
        ).toThrow(/NODE_TLS_REJECT_UNAUTHORIZED/);
      const accepted = validateDatabaseEnv({
        ...database,
        NODE_TLS_REJECT_UNAUTHORIZED: '1',
      });
      expect(accepted).not.toHaveProperty('NODE_TLS_REJECT_UNAUTHORIZED');
      expect(accepted).not.toHaveProperty('NODE_ENV');
      expect(() =>
        validateEnv({
          ...production,
          NODE_ENV,
          NODE_TLS_REJECT_UNAUTHORIZED: '0',
        }),
      ).toThrow(/NODE_TLS_REJECT_UNAUTHORIZED/);
    },
  );

  it('admits plaintext only for loopback production PostgreSQL in the migration CLI', () => {
    const database = {
      NODE_ENV: 'production',
      DB_PORT: '5432',
      DB_USERNAME: 'migrator',
      DB_PASSWORD: 'local-only',
      DB_DATABASE: 'min_ela',
    };
    for (const DB_HOST of ['127.0.0.1', 'localhost', '::1'])
      expect(validateDatabaseEnv({ ...database, DB_HOST })).toMatchObject({
        DB_HOST,
      });
    for (const DB_HOST of ['10.0.0.2', 'db.internal', '127.0.0.2'])
      expect(() => validateDatabaseEnv({ ...database, DB_HOST })).toThrow(
        /DB_TLS/,
      );
    expect(
      validateDatabaseEnv({
        ...database,
        DB_HOST: 'db.internal',
        DB_TLS: 'true',
      }),
    ).toMatchObject({ DB_TLS: true });
  });

  const scannerEnv = {
    CLAMAV_HOST: 'clamd.internal',
    CLAMAV_SCAN_TIMEOUT_MS: '15000',
    CLAMAV_MAX_SIGNATURE_AGE_SECONDS: '172800',
    CLAMAV_SCAN_POLICY_VERSION: 'clamav-catalog-v1',
  };

  it('accepts an absent scanner or complete scanner settings without adding activation', () => {
    expect(validateEnv(production)).not.toHaveProperty('CLAMAV_HOST');
    expect(
      validateEnv({
        ...production,
        ...scannerEnv,
        CLAMAV_PORT: '65535',
        CLAMAV_MAX_CONCURRENT_SCANS: '2',
      }),
    ).toMatchObject({
      ...scannerEnv,
      CLAMAV_PORT: 65535,
      CLAMAV_MAX_CONCURRENT_SCANS: 2,
      CLAMAV_SCAN_TIMEOUT_MS: 15000,
      CLAMAV_MAX_SIGNATURE_AGE_SECONDS: 172800,
    });
  });

  it.each([
    ['CLAMAV_HOST', undefined],
    ['CLAMAV_HOST', 'https://clamd.internal/'],
    ['CLAMAV_PORT', '0'],
    ['CLAMAV_PORT', '65536'],
    ['CLAMAV_SCAN_TIMEOUT_MS', undefined],
    ['CLAMAV_SCAN_TIMEOUT_MS', '60001'],
    ['CLAMAV_MAX_CONCURRENT_SCANS', '0'],
    ['CLAMAV_MAX_CONCURRENT_SCANS', '9'],
    ['CLAMAV_MAX_SIGNATURE_AGE_SECONDS', undefined],
    ['CLAMAV_MAX_SIGNATURE_AGE_SECONDS', '172801'],
    ['CLAMAV_SCAN_POLICY_VERSION', ' '],
    ['CLAMAV_SCAN_POLICY_VERSION', 'x'.repeat(51)],
  ])('rejects invalid or incomplete %s', (key, value) => {
    expect(() =>
      validateEnv({ ...validEnv, ...scannerEnv, [key]: value }),
    ).toThrow(key);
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

  it('defaults OSRM to loopback and accepts an HTTP base path', () => {
    expect(validateEnv(validEnv).OSRM_BASE_URL).toBe('http://127.0.0.1:5000');
    expect(
      validateEnv({
        ...validEnv,
        OSRM_BASE_URL: ' https://routing.example/osrm ',
      }).OSRM_BASE_URL,
    ).toBe('https://routing.example/osrm');
  });

  it.each([
    'garbage',
    'ftp://routing.example',
    'https://user:pass@routing.example',
    'https://routing.example?test=1',
    'https://routing.example#test',
  ])('rejects invalid OSRM URL %s', (url) => {
    expect(() => validateEnv({ ...validEnv, OSRM_BASE_URL: url })).toThrow(
      /OSRM_BASE_URL/,
    );
  });

  it('disables staff and recent evidence by default and rejects ambiguous configuration', () => {
    expect(validateEnv(validEnv)).toMatchObject({
      AUTH0_STAFF_CLIENT_IDS: [],
      AUTH0_STAFF_CONNECTIONS: [],
      AUTH0_RECENT_AUTHENTICATION_ENABLED: false,
    });
    expect(() =>
      validateEnv({
        ...validEnv,
        AUTH0_RECENT_AUTHENTICATION_ENABLED: 'true',
      }),
    ).toThrow(/AUTH0_RECENT_AUTHENTICATION_ENABLED/);
    const staff = {
      ...validEnv,
      AUTH0_ALLOWED_CLIENT_IDS: 'test-spa-client-id,staff-app',
      AUTH0_STAFF_CLIENT_IDS: 'staff-app',
      AUTH0_STAFF_CONNECTIONS: 'staff-connection',
      AUTH0_ACCESS_CLAIM_NAMESPACE: 'https://claims.example.com',
    };
    expect(validateEnv(staff).AUTH0_STAFF_CLIENT_IDS).toEqual(['staff-app']);
    expect(() =>
      validateEnv({ ...staff, AUTH0_STAFF_CLIENT_IDS: 'test-spa-client-id' }),
    ).toThrow(/AUTH0_STAFF_CLIENT_IDS/);
    expect(() =>
      validateEnv({ ...staff, AUTH0_STAFF_CLIENT_IDS: 'unknown' }),
    ).toThrow(/AUTH0_STAFF_CLIENT_IDS/);
    expect(() =>
      validateEnv({ ...staff, AUTH0_STAFF_CONNECTIONS: 'fixture-cn' }),
    ).toThrow(/AUTH0_STAFF_CONNECTIONS/);
  });

  it.each([
    ['CORS_ALLOWED_ORIGINS', '*'],
    ['CORS_ALLOWED_ORIGINS', 'https://ui.example/path'],
    ['CORS_ALLOW_CREDENTIALS', 'yes'],
    ['TRUSTED_PROXY_ADDRESSES', '1'],
    ['HTTP_BODY_LIMIT_BYTES', '0'],
    ['HTTP_RATE_LIMIT_WINDOW_SECONDS', 'Infinity'],
    ['AUTH0_ALLOWED_CLIENT_IDS', ' , '],
    ['AUTH0_CUSTOMER_CLIENT_IDS', 'unlisted-customer-app'],
    ['AUTH0_CUSTOMER_CLIENT_IDS', 'app#fragment'],
    ['AUTH0_CUSTOMER_CONNECTIONS', ' , '],
    ['AUTH0_CUSTOMER_CONNECTIONS', 'invalid connection'],
    ['AUTH0_CUSTOMER_CONNECTIONS', 'bad--connection'],
    ['AUTH0_CUSTOMER_CONNECTIONS', 'x'.repeat(129)],
  ])('rejects invalid %s without printing its value', (name, value) => {
    expect(() => validateEnv({ ...validEnv, [name]: value })).toThrow(
      new Error(`Missing or invalid environment variables: ${name}`),
    );
  });

  it('accepts strict production customer settings with staff and recent authentication unset', () => {
    expect(validateEnv(production)).toMatchObject({
      AUTH0_ACCESS_CLAIM_NAMESPACE: namespace,
      AUTH0_RECENT_AUTHENTICATION_ENABLED: false,
      SOCIAL_CONTACT_STEP_UP_ENABLED: false,
      GOOGLE_EMAIL_SYNC_ENABLED: false,
      AUTH0_STAFF_CLIENT_IDS: [],
      AUTH0_STAFF_CONNECTIONS: [],
    });
  });

  it('requires a namespace for social step-up and gates Google email separately from password evidence', () => {
    expect(() =>
      validateEnv({ ...validEnv, SOCIAL_CONTACT_STEP_UP_ENABLED: 'true' }),
    ).toThrow(/SOCIAL_CONTACT_STEP_UP_ENABLED/);
    expect(() =>
      validateEnv({ ...production, GOOGLE_EMAIL_SYNC_ENABLED: 'true' }),
    ).toThrow(/GOOGLE_EMAIL_SYNC_ENABLED/);
    expect(() =>
      validateEnv({
        ...production,
        SOCIAL_CONTACT_STEP_UP_ENABLED: 'true',
        GOOGLE_EMAIL_SYNC_ENABLED: 'true',
      }),
    ).toThrow(/GOOGLE_EMAIL_SYNC_ENABLED/);
    expect(
      validateEnv({
        ...production,
        AUTH0_CUSTOMER_CONNECTIONS: 'fixture-cn,google-oauth2,apple',
        SOCIAL_CONTACT_STEP_UP_ENABLED: 'true',
        GOOGLE_EMAIL_SYNC_ENABLED: 'true',
      }),
    ).toMatchObject({
      SOCIAL_CONTACT_STEP_UP_ENABLED: true,
      GOOGLE_EMAIL_SYNC_ENABLED: true,
      AUTH0_RECENT_AUTHENTICATION_ENABLED: false,
    });
  });

  it.each([
    'AUTH0_CUSTOMER_CLIENT_IDS',
    'AUTH0_CUSTOMER_CONNECTIONS',
    'AUTH0_ACCESS_CLAIM_NAMESPACE',
  ])(
    'requires %s in production even when recent authentication is disabled',
    (field) => {
      for (const value of [undefined, '', '  ']) {
        expect(() => validateEnv({ ...production, [field]: value })).toThrow(
          new RegExp(field),
        );
      }
    },
  );

  it.each([
    'http://claims.example.com',
    'https:claims.example.com',
    'https://sub.auth0.com',
    'https://sub.auth0.com.',
    'https://sub.webtask.run',
    'https://claims.example.com/',
    'https://claims.example.com?',
    'https://claims.example.com#fragment',
    'https://user:pass@claims.example.com',
  ])('rejects invalid production namespaces', (value) => {
    expect(() =>
      validateEnv({ ...production, AUTH0_ACCESS_CLAIM_NAMESPACE: value }),
    ).toThrow(/AUTH0_ACCESS_CLAIM_NAMESPACE/);
  });

  it('requires an explicit, complete client-to-connection allowlist for multiple strict customer clients', () => {
    const config = {
      ...production,
      AUTH0_ALLOWED_CLIENT_IDS: 'test-spa-client-id,second-app',
      AUTH0_CUSTOMER_CLIENT_IDS: 'test-spa-client-id,second-app',
      AUTH0_CUSTOMER_CONNECTIONS: 'fixture-cn,google-oauth2,apple',
    };
    const pairs = {
      'test-spa-client-id': ['fixture-cn', 'google-oauth2'],
      'second-app': ['apple'],
    };
    expect(
      validateEnv({
        ...config,
        AUTH0_CUSTOMER_CLIENT_CONNECTIONS: JSON.stringify(pairs),
      }).AUTH0_CUSTOMER_CLIENT_CONNECTIONS,
    ).toEqual(pairs);
    for (const value of [
      undefined,
      'not JSON',
      '{}',
      '{"test-spa-client-id":["fixture-cn"]}',
      JSON.stringify({ ...pairs, 'second-app': [] }),
      JSON.stringify({ ...pairs, 'second-app': ['unknown'] }),
      JSON.stringify({ ...pairs, 'unknown-app': ['apple'] }),
    ]) {
      expect(() =>
        validateEnv({ ...config, AUTH0_CUSTOMER_CLIENT_CONNECTIONS: value }),
      ).toThrow(/AUTH0_CUSTOMER_CLIENT_CONNECTIONS/);
    }
    expect(() => validateEnv({ ...config, NODE_ENV: 'test' })).toThrow(
      /AUTH0_CUSTOMER_CLIENT_CONNECTIONS/,
    );
    expect(
      validateEnv({
        ...config,
        NODE_ENV: 'test',
        AUTH0_ACCESS_CLAIM_NAMESPACE: '',
      }).AUTH0_CUSTOMER_CLIENT_CONNECTIONS,
    ).toEqual({});
  });

  it('requires explicit HTTPS CORS origins when production credentials are enabled', () => {
    expect(validateEnv(production).CORS_ALLOWED_ORIGINS).toBeUndefined();
    expect(() =>
      validateEnv({ ...production, SWAGGER_ENABLED: 'true' }),
    ).toThrow(/SWAGGER_ENABLED/);
    expect(() =>
      validateEnv({ ...production, CORS_ALLOWED_ORIGINS: 'http://ui.example' }),
    ).toThrow(/CORS_ALLOWED_ORIGINS/);
    expect(() =>
      validateEnv({ ...production, CORS_ALLOW_CREDENTIALS: 'true' }),
    ).toThrow(/CORS_ALLOW_CREDENTIALS/);
    expect(
      validateEnv({
        ...production,
        CORS_ALLOW_CREDENTIALS: 'true',
        CORS_ALLOWED_ORIGINS: 'https://ui.example',
        TRUSTED_PROXY_ADDRESSES: '10.0.0.2, ::1',
      }),
    ).toMatchObject({
      CORS_ALLOW_CREDENTIALS: true,
      CORS_ALLOWED_ORIGINS: ['https://ui.example'],
      TRUSTED_PROXY_ADDRESSES: ['10.0.0.2', '::1'],
    });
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
