import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readLocalConfig } from './config.mjs';

const local = {
  LOCAL_FRONTEND_DB_PASSWORD: 'synthetic-only',
  LOCAL_FRONTEND_TLS_CERT: 'cert.pem',
  LOCAL_FRONTEND_TLS_KEY: 'key.pem',
};

test('uses dedicated loopback resources and ignores ambient app targets', () => {
  const config = readLocalConfig({
    ...local,
    DB_HOST: 'remote.invalid',
    DB_DATABASE: 'production',
    REDIS_URL: 'rediss://remote.invalid/0',
    AUTH0_DOMAIN: 'real.invalid',
    TRUSTED_PROXY_ADDRESSES: '0.0.0.0/0',
  });
  assert.equal(config.browser.portalOrigin, 'https://127.0.0.1:3443');
  assert.equal(config.browser.csrfKey.length, 32);
  assert.equal(config.appEnv.DB_HOST, '127.0.0.1');
  assert.equal(config.appEnv.DB_PORT, '15432');
  assert.equal(config.appEnv.DB_DATABASE, 'min_ela_frontend_local');
  assert.equal(config.appEnv.REDIS_URL, 'redis://127.0.0.1:16379/15');
  assert.equal(config.appEnv.AUTH0_DOMAIN, 'identity.frontend-local.invalid');
  assert.equal(config.appEnv.TRUSTED_PROXY_ADDRESSES, undefined);
});

test('rejects production, shared default resource ports, and missing TLS paths', () => {
  assert.throws(
    () => readLocalConfig({ NODE_ENV: 'production' }),
    /development/,
  );
  assert.throws(
    () => readLocalConfig({ ...local, LOCAL_FRONTEND_DB_PORT: '5432' }),
    /LOCAL_FRONTEND_DB_PORT/,
  );
  assert.throws(
    () => readLocalConfig({ ...local, LOCAL_FRONTEND_REDIS_PORT: '6379' }),
    /LOCAL_FRONTEND_REDIS_PORT/,
  );
  assert.throws(
    () => readLocalConfig({ ...local, LOCAL_FRONTEND_PORT: '15432' }),
    /separate ports/,
  );
  assert.throws(() => readLocalConfig({}), /LOCAL_FRONTEND_TLS_CERT/);
});

test('accepts a password-protected Windows PFX and retains the PEM form', () => {
  assert.deepEqual(readLocalConfig(local).tlsKey, { keyPath: 'key.pem' });
  const native = { ...local, LOCAL_FRONTEND_TLS_PFX: 'loopback.pfx' };
  assert.throws(
    () => readLocalConfig(native),
    /LOCAL_FRONTEND_TLS_PFX_PASSWORD/,
  );
  assert.deepEqual(
    readLocalConfig({
      ...native,
      LOCAL_FRONTEND_TLS_PFX_PASSWORD: 'synthetic-only',
    }).tlsKey,
    { pfxPath: 'loopback.pfx', passphrase: 'synthetic-only' },
  );
});

test('enables only fixture identities when a private Staff profile is supplied', () => {
  const config = readLocalConfig({
    ...local,
    LOCAL_FRONTEND_STAFF_STATE: 'private-state',
    LOCAL_FRONTEND_BOOTSTRAP: '1',
    LOCAL_FRONTEND_PORTAL_PORT: '3444',
    AUTH0_STAFF_CLIENT_IDS: 'unrelated-staff',
  });
  assert.equal(config.bootstrapStaff, true);
  assert.equal(config.browser.portalOrigin, 'https://127.0.0.1:3444');
  assert.equal(config.appEnv.AUTH0_STAFF_CLIENT_IDS, 'frontend-local-staff');
  assert.equal(
    config.appEnv.AUTH0_STAFF_CONNECTIONS,
    'frontend-local-password',
  );
  assert.equal(readLocalConfig(local).appEnv.AUTH0_STAFF_CLIENT_IDS, undefined);
});
