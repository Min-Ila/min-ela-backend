import { isIP } from 'node:net';
import { X509Certificate } from 'node:crypto';

import { z } from 'zod';

const integer = (min: number, max: number) =>
  z
    .union([z.number(), z.string().regex(/^\d+$/)])
    .transform(Number)
    .pipe(z.number().int().min(min).max(max));
const port = integer(1, 65535);

export const clamAvSettings = z
  .object({
    CLAMAV_HOST: z
      .string()
      .max(253)
      .refine(
        (host) =>
          isIP(host) !== 0 ||
          host
            .split('.')
            .every((label) =>
              /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label),
            ),
      )
      .optional(),
    CLAMAV_PORT: port.optional(),
    CLAMAV_SCAN_TIMEOUT_MS: integer(1, 60_000).optional(),
    CLAMAV_MAX_CONCURRENT_SCANS: integer(1, 8).optional(),
    CLAMAV_MAX_SIGNATURE_AGE_SECONDS: integer(1, 172_800).optional(),
    CLAMAV_SCAN_POLICY_VERSION: z
      .string()
      .max(50)
      .regex(/^[a-z0-9][a-z0-9._-]*$/i)
      .optional(),
  })
  .superRefine((settings, context) => {
    if (Object.values(settings).every((value) => value === undefined)) return;
    for (const field of [
      'CLAMAV_HOST',
      'CLAMAV_SCAN_TIMEOUT_MS',
      'CLAMAV_MAX_SIGNATURE_AGE_SECONDS',
      'CLAMAV_SCAN_POLICY_VERSION',
    ] as const) {
      if (settings[field] === undefined) {
        context.addIssue({
          code: 'custom',
          path: [field],
          message: 'Required when configuring the private scanner',
        });
      }
    }
  });

const boolean = z
  .enum(['true', 'false'])
  .transform((value) => value === 'true');
const nodeEnvironment = z
  .enum(['development', 'test', 'production'])
  .default('development');
const csv = (value: string) =>
  value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
const isTokenList = (values: readonly string[]) =>
  values.length > 0 && values.every((value) => /^\S+$/.test(value));
const optionalAllowlist = z
  .string()
  .transform(csv)
  .pipe(z.array(z.string().regex(/^\S+$/)))
  .default([]);

export const auth0ConnectionName = z
  .string()
  .max(128)
  .regex(/^[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$/);

const customerClientConnections = z
  .string()
  .trim()
  .transform((value) => {
    if (!value) return {};
    try {
      return JSON.parse(value) as unknown;
    } catch {
      return value;
    }
  })
  .pipe(z.record(z.string(), z.array(auth0ConnectionName).min(1)))
  .default({});

function loopbackHost(host: string) {
  return (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host === '[::1]'
  );
}

// Node disables certificate verification process-wide for '0'. Only the
// default verified behavior is accepted, by the application and every CLI.
const verifiedTlsOnly = z.literal('1').optional();

const caBundle = z
  .string()
  .trim()
  .max(64 * 1024)
  .refine((value) => {
    const certificates = value.match(
      /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g,
    );
    if (
      !certificates ||
      certificates.join('').replace(/\s/g, '') !== value.replace(/\s/g, '')
    )
      return false;
    try {
      return certificates.every((pem) => new X509Certificate(pem).ca);
    } catch {
      return false;
    }
  });

const databaseSchema = z.object({
  DB_HOST: z
    .string()
    .trim()
    .max(253)
    .refine(
      (host) =>
        isIP(host) !== 0 ||
        host
          .split('.')
          .every((label) =>
            /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label),
          ),
    ),
  DB_PORT: port,
  DB_USERNAME: z.string().trim().min(1),
  DB_PASSWORD: z.string().min(1),
  DB_DATABASE: z.string().trim().min(1),
  DB_TLS: boolean.optional(),
  DB_TLS_CA_PEM: caBundle.optional(),
});

function validateDatabaseTransport(
  config: z.infer<typeof databaseSchema> & { NODE_ENV?: string },
  context: z.RefinementCtx,
) {
  if (config.DB_TLS_CA_PEM && !config.DB_TLS)
    context.addIssue({
      code: 'custom',
      path: ['DB_TLS_CA_PEM'],
      message: 'Requires DB_TLS=true',
    });
  if (
    config.NODE_ENV === 'production' &&
    !loopbackHost(config.DB_HOST) &&
    !config.DB_TLS
  )
    context.addIssue({
      code: 'custom',
      path: ['DB_TLS'],
      message: 'Remote PostgreSQL requires TLS in production',
    });
}

export function isHttpOrigin(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      (url.protocol === 'https:' || url.protocol === 'http:') &&
      url.origin === value
    );
  } catch {
    return false;
  }
}

const envSchema = databaseSchema
  .extend({
    NODE_ENV: nodeEnvironment,
    PORT: port.default(3000),
    DEMO_CUSTOMER_FLOW: boolean.default(false),

    OSRM_BASE_URL: z
      .string()
      .trim()
      .pipe(
        z.url({ protocol: /^https?$/ }).refine((value) => {
          const url = URL.parse(value);
          return (
            url !== null &&
            !url.username &&
            !url.password &&
            !url.search &&
            !url.hash
          );
        }),
      )
      .default('http://127.0.0.1:5000'),
    CLOUDINARY_CLOUD_NAME: z.string().trim().optional(),
    CLOUDINARY_API_KEY: z.string().trim().optional(),
    CLOUDINARY_API_SECRET: z.string().trim().optional(),

    AUTH0_DOMAIN: z.string().regex(/^[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+$/),
    AUTH0_AUDIENCE: z.url(),
    AUTH0_MANAGEMENT_CLIENT_ID: z.string().min(1),
    AUTH0_MANAGEMENT_CLIENT_SECRET: z.string().min(1),
    AUTH0_MANAGEMENT_AUDIENCE: z.url(),
    AUTH0_ALLOWED_CLIENT_IDS: z
      .string()
      .trim()
      .refine((value) => isTokenList(csv(value))),
    AUTH0_CUSTOMER_CLIENT_IDS: z
      .string()
      .transform(csv)
      .pipe(
        z
          .array(
            z
              .string()
              .max(255)
              .regex(/^[A-Za-z0-9_-]+$/),
          )
          .min(1),
      ),
    AUTH0_CUSTOMER_CONNECTIONS: z
      .string()
      .transform(csv)
      .pipe(z.array(auth0ConnectionName).min(1)),
    AUTH0_CUSTOMER_CLIENT_CONNECTIONS: customerClientConnections,
    AUTH0_STAFF_CLIENT_IDS: optionalAllowlist,
    AUTH0_STAFF_CONNECTIONS: optionalAllowlist,
    AUTH0_ACCESS_CLAIM_NAMESPACE: z
      .string()
      .trim()
      .transform((value) => value || undefined)
      .pipe(
        z
          .url({ protocol: /^https$/ })
          .refine((value) => {
            const url = new URL(value);
            return (
              !value.endsWith('/') &&
              !url.hostname.endsWith('.') &&
              value ===
                url.origin + (url.pathname === '/' ? '' : url.pathname) &&
              !/(^|\.)(auth0\.com|webtask\.io|webtask\.run)$/i.test(
                url.hostname,
              )
            );
          })
          .optional(),
      )
      .optional(),
    AUTH0_RECENT_AUTHENTICATION_ENABLED: boolean.default(false),
    SOCIAL_CONTACT_STEP_UP_ENABLED: boolean.default(false),
    GOOGLE_EMAIL_SYNC_ENABLED: boolean.default(false),

    REDIS_URL: z
      .url({ protocol: /^rediss?$/, hostname: /.+/ })
      .refine((value) => {
        const url = URL.parse(value);
        if (
          !url ||
          !/^rediss?:\/\//.test(value) ||
          url.search ||
          url.hash ||
          !/^(?:\/?|\/(?:0|[1-9]\d*))$/.test(url.pathname) ||
          (url.port && Number(url.port) === 0)
        )
          return false;
        try {
          decodeURIComponent(url.username);
          decodeURIComponent(url.password);
          return true;
        } catch {
          return false;
        }
      }),
    REDIS_TLS_CA_PEM: caBundle.optional(),
    NODE_TLS_REJECT_UNAUTHORIZED: verifiedTlsOnly,
    MSGPLUS_BASE_URL: z.literal('https://sms.msgplus.tech/api/v1'),
    MSGPLUS_API_KEY: z.string().trim().min(1),
    MSGPLUS_SENDER_NAME: z.string().trim().min(1),
    MSGPLUS_TEMPLATE_ID: z.literal('3').transform(Number),
    OTP_HMAC_SECRET: z.string().regex(/^[0-9a-fA-F]{64}$/),

    // Empty leaves cross-origin requests disabled in production.
    CORS_ALLOWED_ORIGINS: z
      .string()
      .transform(csv)
      .pipe(z.array(z.string().refine(isHttpOrigin)))
      .optional(),
    CORS_ALLOW_CREDENTIALS: boolean.default(false),
    HTTP_BODY_LIMIT_BYTES: integer(1024, 1_048_576).default(102_400),
    HTTP_RATE_LIMIT_WINDOW_SECONDS: integer(1, 3600).default(60),
    // Explicit addresses only. A deployment can list multiple last-hop proxies.
    TRUSTED_PROXY_ADDRESSES: z
      .string()
      .transform(csv)
      .pipe(z.array(z.union([z.ipv4(), z.ipv6(), z.cidrv4(), z.cidrv6()])))
      .default([]),
    SWAGGER_ENABLED: boolean.optional(),
  })
  .superRefine((config, context) => {
    const allowedClients = csv(config.AUTH0_ALLOWED_CLIENT_IDS);
    if (
      isTokenList(allowedClients) &&
      config.AUTH0_CUSTOMER_CLIENT_IDS.some(
        (id) => !allowedClients.includes(id),
      )
    ) {
      context.addIssue({
        code: 'custom',
        path: ['AUTH0_CUSTOMER_CLIENT_IDS'],
        message: 'Customer clients must also be allowed API clients',
      });
    }
    const customerClients = new Set(config.AUTH0_CUSTOMER_CLIENT_IDS);
    const connectionsByClient = Object.entries(
      config.AUTH0_CUSTOMER_CLIENT_CONNECTIONS,
    );
    if (
      (connectionsByClient.length > 0 &&
        (connectionsByClient.length !== customerClients.size ||
          connectionsByClient.some(
            ([client, connections]) =>
              !customerClients.has(client) ||
              connections.some(
                (connection) =>
                  !config.AUTH0_CUSTOMER_CONNECTIONS.includes(connection),
              ),
          ))) ||
      ((config.NODE_ENV === 'production' ||
        config.AUTH0_ACCESS_CLAIM_NAMESPACE) &&
        customerClients.size > 1 &&
        connectionsByClient.length === 0)
    ) {
      context.addIssue({
        code: 'custom',
        path: ['AUTH0_CUSTOMER_CLIENT_CONNECTIONS'],
        message: 'Map each customer client to its allowed customer connections',
      });
    }
    if (
      config.AUTH0_RECENT_AUTHENTICATION_ENABLED &&
      !config.AUTH0_ACCESS_CLAIM_NAMESPACE
    ) {
      context.addIssue({
        code: 'custom',
        path: ['AUTH0_RECENT_AUTHENTICATION_ENABLED'],
        message: 'Requires a trusted claim namespace',
      });
    }
    if (
      config.SOCIAL_CONTACT_STEP_UP_ENABLED &&
      !config.AUTH0_ACCESS_CLAIM_NAMESPACE
    ) {
      context.addIssue({
        code: 'custom',
        path: ['SOCIAL_CONTACT_STEP_UP_ENABLED'],
        message: 'Requires a trusted claim namespace',
      });
    }
    if (
      config.GOOGLE_EMAIL_SYNC_ENABLED &&
      (!config.SOCIAL_CONTACT_STEP_UP_ENABLED ||
        !config.AUTH0_CUSTOMER_CONNECTIONS.includes('google-oauth2'))
    ) {
      context.addIssue({
        code: 'custom',
        path: ['GOOGLE_EMAIL_SYNC_ENABLED'],
        message: 'Requires social contact step-up and the Google connection',
      });
    }
    if (
      config.AUTH0_STAFF_CLIENT_IDS.some(
        (id) =>
          !allowedClients.includes(id) ||
          config.AUTH0_CUSTOMER_CLIENT_IDS.includes(id),
      )
    ) {
      context.addIssue({
        code: 'custom',
        path: ['AUTH0_STAFF_CLIENT_IDS'],
        message:
          'Staff clients must be allowed API clients distinct from customer clients',
      });
    }
    if (
      config.AUTH0_STAFF_CONNECTIONS.some((connection) =>
        config.AUTH0_CUSTOMER_CONNECTIONS.includes(connection),
      ) ||
      config.AUTH0_STAFF_CLIENT_IDS.length > 0 !==
        config.AUTH0_STAFF_CONNECTIONS.length > 0 ||
      (config.AUTH0_STAFF_CLIENT_IDS.length > 0 &&
        !config.AUTH0_ACCESS_CLAIM_NAMESPACE)
    ) {
      context.addIssue({
        code: 'custom',
        path: ['AUTH0_STAFF_CONNECTIONS'],
        message:
          'Staff requires distinct connections, client IDs, and a trusted claim namespace',
      });
    }
    validateDatabaseTransport(config, context);
    const redis = URL.parse(config.REDIS_URL);
    if (config.REDIS_TLS_CA_PEM && redis?.protocol !== 'rediss:')
      context.addIssue({
        code: 'custom',
        path: ['REDIS_TLS_CA_PEM'],
        message: 'Requires a rediss URL',
      });
    if (config.NODE_ENV !== 'production') return;
    const osrm = URL.parse(config.OSRM_BASE_URL);
    for (const [field, url, secureProtocol] of [
      ['REDIS_URL', redis, 'rediss:'],
      ['OSRM_BASE_URL', osrm, 'https:'],
    ] as const) {
      if (url && url.protocol !== secureProtocol && !loopbackHost(url.hostname))
        context.addIssue({
          code: 'custom',
          path: [field],
          message: 'Remote connections require TLS in production',
        });
    }
    if (config.DEMO_CUSTOMER_FLOW) {
      context.addIssue({
        code: 'custom',
        path: ['DEMO_CUSTOMER_FLOW'],
        message: 'Development demo is forbidden in production',
      });
    }
    if (!config.AUTH0_ACCESS_CLAIM_NAMESPACE) {
      context.addIssue({
        code: 'custom',
        path: ['AUTH0_ACCESS_CLAIM_NAMESPACE'],
        message: 'Required in production',
      });
    }
    if (config.SWAGGER_ENABLED) {
      context.addIssue({
        code: 'custom',
        path: ['SWAGGER_ENABLED'],
        message: 'Disabled in production',
      });
    }
    if (
      config.CORS_ALLOWED_ORIGINS?.some(
        (origin) => !origin.startsWith('https://'),
      )
    ) {
      context.addIssue({
        code: 'custom',
        path: ['CORS_ALLOWED_ORIGINS'],
        message: 'HTTPS origins required in production',
      });
    }
    if (config.CORS_ALLOW_CREDENTIALS && !config.CORS_ALLOWED_ORIGINS?.length) {
      context.addIssue({
        code: 'custom',
        path: ['CORS_ALLOW_CREDENTIALS'],
        message: 'Requires an explicit allowlist',
      });
    }
  })
  .and(clamAvSettings);

export type Environment = z.infer<typeof envSchema>;
export type DatabaseEnvironment = z.infer<typeof databaseSchema>;

function validate<T>(schema: z.ZodType<T>, config: Record<string, unknown>): T {
  const result = schema.safeParse(config);
  if (!result.success) {
    const fields = [
      ...new Set(result.error.issues.map((issue) => issue.path[0])),
    ];
    throw new Error(
      `Missing or invalid environment variables: ${fields.join(', ')}`,
    );
  }
  return result.data;
}

export function validateEnv(config: Record<string, unknown>): Environment {
  return validate(envSchema, config);
}

export function validateDatabaseEnv(
  config: Record<string, unknown>,
): DatabaseEnvironment {
  // The migration and File preparation CLIs use this path, not validateEnv.
  const {
    NODE_ENV: _environment,
    NODE_TLS_REJECT_UNAUTHORIZED: _verifiedTls,
    ...database
  } = validate(
    databaseSchema
      .extend({
        NODE_ENV: nodeEnvironment,
        NODE_TLS_REJECT_UNAUTHORIZED: verifiedTlsOnly,
      })
      .superRefine(validateDatabaseTransport),
    config,
  );
  return database;
}
