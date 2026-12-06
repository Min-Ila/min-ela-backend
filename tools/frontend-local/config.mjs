import { randomBytes } from 'node:crypto';

export const loopback = '127.0.0.1';
const database = 'min_ela_frontend_local';

function required(env, name) {
  const value = env[name];
  if (!value?.trim()) throw new Error(`Set ${name} before starting.`);
  return value;
}

function localPort(env, name, fallback, forbidden) {
  const input = env[name] ?? String(fallback);
  const port = Number(input);
  if (!/^\d+$/.test(input) || port < 1024 || port > 65535 || port === forbidden)
    throw new Error(`Set ${name} to a dedicated non-default loopback port.`);
  return port;
}

export function readLocalConfig(env) {
  if (env.NODE_ENV && env.NODE_ENV !== 'development')
    throw new Error(
      'The local frontend launcher requires development execution.',
    );

  const port = localPort(env, 'LOCAL_FRONTEND_PORT', 3443);
  const portalPort = localPort(env, 'LOCAL_FRONTEND_PORTAL_PORT', port);
  const dbPort = localPort(env, 'LOCAL_FRONTEND_DB_PORT', 15432, 5432);
  const redisPort = localPort(env, 'LOCAL_FRONTEND_REDIS_PORT', 16379, 6379);
  if (new Set([port, dbPort, redisPort]).size !== 3)
    throw new Error('HTTPS, PostgreSQL, and Redis must use separate ports.');

  return {
    port,
    staffStateDir: env.LOCAL_FRONTEND_STAFF_STATE,
    bootstrapStaff: env.LOCAL_FRONTEND_BOOTSTRAP === '1',
    certPath: required(env, 'LOCAL_FRONTEND_TLS_CERT'),
    tlsKey: env.LOCAL_FRONTEND_TLS_PFX
      ? {
          pfxPath: env.LOCAL_FRONTEND_TLS_PFX,
          passphrase: required(env, 'LOCAL_FRONTEND_TLS_PFX_PASSWORD'),
        }
      : { keyPath: required(env, 'LOCAL_FRONTEND_TLS_KEY') },
    browser: {
      portalOrigin: `https://${loopback}:${portalPort}`,
      csrfKey: randomBytes(32),
    },
    appEnv: {
      // AppModule's test mode ignores .env. This launcher supplies every value.
      NODE_ENV: 'test',
      PORT: String(port),
      DB_HOST: loopback,
      DB_PORT: String(dbPort),
      DB_USERNAME: database,
      DB_PASSWORD: required(env, 'LOCAL_FRONTEND_DB_PASSWORD'),
      DB_DATABASE: database,
      REDIS_URL: `redis://${loopback}:${redisPort}/15`,
      AUTH0_DOMAIN: 'identity.frontend-local.invalid',
      AUTH0_AUDIENCE: 'https://api.frontend-local.invalid',
      AUTH0_MANAGEMENT_CLIENT_ID: 'frontend-local-management',
      AUTH0_MANAGEMENT_CLIENT_SECRET: randomBytes(32).toString('hex'),
      AUTH0_MANAGEMENT_AUDIENCE:
        'https://identity.frontend-local.invalid/api/v2/',
      AUTH0_ALLOWED_CLIENT_IDS: env.LOCAL_FRONTEND_STAFF_STATE
        ? 'frontend-local-customer,frontend-local-staff'
        : 'frontend-local-customer',
      AUTH0_CUSTOMER_CLIENT_IDS: 'frontend-local-customer',
      AUTH0_CUSTOMER_CONNECTIONS: 'frontend-local-customers',
      ...(env.LOCAL_FRONTEND_STAFF_STATE && {
        AUTH0_STAFF_CLIENT_IDS: 'frontend-local-staff',
        AUTH0_STAFF_CONNECTIONS: 'frontend-local-password',
        AUTH0_ACCESS_CLAIM_NAMESPACE:
          'https://identity.frontend-local.invalid/claims',
      }),
      MSGPLUS_BASE_URL: 'https://sms.msgplus.tech/api/v1',
      MSGPLUS_API_KEY: randomBytes(32).toString('hex'),
      MSGPLUS_SENDER_NAME: 'frontend-local',
      MSGPLUS_TEMPLATE_ID: '3',
      OTP_HMAC_SECRET: randomBytes(32).toString('hex'),
      SWAGGER_ENABLED: 'true',
    },
  };
}
