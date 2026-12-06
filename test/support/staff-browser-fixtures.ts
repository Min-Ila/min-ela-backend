import { Global, Module } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { getDataSourceToken } from '@nestjs/typeorm';
import {
  createHash,
  createHmac,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';
import type { Server } from 'node:http';
import { ManagementError } from 'auth0';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import type { DataSource } from 'typeorm';
import { expect, vi } from 'vitest';

import {
  AdminModule,
  AdminReleaseHttpModule,
} from '../../project/src/admin/admin.module.js';
import { productionAdminRelease } from '../../project/src/admin/admin-release.js';
import { AuditModule } from '../../project/src/audit/audit.module.js';
import { STAFF_BROWSER_SETTINGS } from '../../project/src/auth/staff-browser-flows.js';
import { STAFF_INTERACTIVE_PROVIDER } from '../../project/src/auth/staff-interactive-provider.js';
import {
  ProviderOperationsModule,
  ProviderOperationWorker,
  STAFF_PROVIDER_DISPATCH,
} from '../../project/src/auth/provider-operations/provider-operations.module.js';
import { STAFF_MFA_KEYS } from '../../project/src/auth/staff-security/staff-factor-envelopes.js';
import { STAFF_AUTH0_MANAGEMENT } from '../../project/src/auth0/staff-auth0.module.js';
import { StaffAuth0Management } from '../../project/src/auth0/staff-auth0-management.js';
import { StaffAuth0Oidc } from '../../project/src/auth0/staff-auth0-oidc.js';
import { configureApp } from '../../project/src/config/configure-app.js';
import {
  STAFF_SMTP,
  type StaffSmtpTransport,
} from '../../project/src/email/email.module.js';
import { PRICING_HTTP_ADMISSION } from '../../project/src/pricing/pricing-admin.guard.js';
import { SMS_PROVIDER } from '../../project/src/sms/sms.constants.js';
import {
  BOOTSTRAP_APPROVAL_AUTHORITY,
  BootstrapService,
} from '../../project/src/staff-onboarding/bootstrap.service.js';
import { STAFF_INVITATION_KEYS } from '../../project/src/staff-onboarding/invitation-credentials.js';
import {
  STAFF_BOOTSTRAP_VERIFIER,
  type StaffBootstrapVerifier,
} from '../../project/src/staff-onboarding/staff-onboarding-ceremony.js';

export const portalOrigin = 'https://staff.fixture.example';
const domain = 'identity.fixture.example';
const issuer = 'https://' + domain + '/';
const audience = 'https://api.fixture.example';
const claims = issuer + 'claims';
const clientId = 'staff-browser';
const connection = 'staff-password';
const redirectUri = portalOrigin + '/v1/staff-auth/callback';

function requestUrl(input: string | URL | Request) {
  if (typeof input === 'string') return input;
  return input instanceof URL ? input.href : input.url;
}

export async function staffBrowserApp(db: DataSource, redis: URL) {
  const env = {
    NODE_ENV: 'test',
    DB_HOST: '127.0.0.1',
    DB_PORT: String(process.env.POSTGRES_TEST_PORT),
    DB_USERNAME: 'min_ela_test',
    DB_PASSWORD: 'fixture-data-source',
    DB_DATABASE: 'min_ela_staff_browser_http_test',
    REDIS_URL: redis.href,
    AUTH0_DOMAIN: domain,
    AUTH0_AUDIENCE: audience,
    AUTH0_ALLOWED_CLIENT_IDS: 'customer-browser,' + clientId,
    AUTH0_CUSTOMER_CLIENT_IDS: 'customer-browser',
    AUTH0_CUSTOMER_CONNECTIONS: 'customer-password',
    AUTH0_STAFF_CLIENT_IDS: clientId,
    AUTH0_STAFF_CONNECTIONS: connection,
    AUTH0_ACCESS_CLAIM_NAMESPACE: claims,
    AUTH0_MANAGEMENT_CLIENT_ID: 'customer-management',
    AUTH0_MANAGEMENT_CLIENT_SECRET: 'fixture',
    AUTH0_MANAGEMENT_AUDIENCE: issuer + 'api/v2/',
    OTP_HMAC_SECRET: randomBytes(32).toString('hex'),
    MSGPLUS_API_KEY: 'fixture',
    MSGPLUS_BASE_URL: 'https://sms.msgplus.tech/api/v1',
    MSGPLUS_SENDER_NAME: 'fixture',
    MSGPLUS_TEMPLATE_ID: '3',
    TRUSTED_PROXY_ADDRESSES: '127.0.0.0/8,::1/128',
    SWAGGER_ENABLED: 'false',
  };
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);

  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const jwks = {
    keys: [{ ...(await exportJWK(publicKey)), kid: 'staff-browser-fixture' }],
  };
  const signed = (
    payload: Record<string, unknown>,
    subject: string,
    recipient: string,
  ) =>
    new SignJWT(payload)
      .setProtectedHeader({ alg: 'RS256', kid: 'staff-browser-fixture' })
      .setIssuer(issuer)
      .setSubject(subject)
      .setAudience(recipient)
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(privateKey);

  // The production Customer JWT verifier still validates the fixture signature and claims.
  vi.stubGlobal('fetch', async (input: string | URL | Request) => {
    expect(requestUrl(input)).toBe(issuer + '.well-known/jwks.json');
    return Response.json(jwks);
  });

  type ProviderUser = {
    connection: string;
    user_id: string;
    email: string;
    app_metadata: { min_ila_staff_onboarding: string };
  };
  const providerUsers = new Map<string, ProviderUser>();
  const passwordTickets = new Map<string, string>();
  const passwordSet = new Set<string>();
  const management = new StaffAuth0Management(
    {
      domain,
      managementClientId: 'staff-management',
      managementClientSecret: 'fixture',
      staffClientId: clientId,
      staffConnection: connection,
    },
    {
      users: {
        async get(subject: string) {
          const user = providerUsers.get(subject);
          if (!user) throw new ManagementError({ statusCode: 404 });
          return {
            ...user,
            user_id: subject,
            blocked: false,
            identities: [
              {
                provider: 'auth0',
                user_id: user.user_id,
                connection: user.connection,
              },
            ],
          };
        },
        async create(user: ProviderUser) {
          expect(user.connection).toBe(connection);
          providerUsers.set('auth0|' + user.user_id, user);
        },
      },
      tickets: {
        async changePassword(input: {
          user_id: string;
          client_id: string;
          mark_email_as_verified: boolean;
        }) {
          expect(input).toMatchObject({
            client_id: clientId,
            mark_email_as_verified: false,
          });
          expect(providerUsers.has(input.user_id)).toBe(true);
          const ticket = randomUUID();
          passwordTickets.set(ticket, input.user_id);
          return { ticket: issuer + 'lo/reset?ticket=' + ticket };
        },
      },
    } as unknown as NonNullable<
      ConstructorParameters<typeof StaffAuth0Management>[1]
    >,
  );
  const authorizationCodes = new Map<
    string,
    {
      challenge: string;
      nonce: string;
      subject: string;
    }
  >();
  const oidcSettings = {
    issuer,
    clientId,
    connection,
    callbackUri: redirectUri,
    claimNamespace: claims,
    clientSecret: 'fixture-oidc',
    clockSkewSeconds: 2,
  };
  const exchanged: string[] = [];
  const oidc = new StaffAuth0Oidc(
    oidcSettings,
    createLocalJWKSet(jwks),
    async (input, init) => {
      expect(requestUrl(input)).toBe(issuer + 'oauth/token');
      const body = init?.body;
      expect(body).toBeInstanceOf(URLSearchParams);
      if (!(body instanceof URLSearchParams))
        throw new Error('Missing fixture token request');
      expect(Object.fromEntries(body)).toMatchObject({
        grant_type: 'authorization_code',
        client_id: clientId,
        client_secret: oidcSettings.clientSecret,
        redirect_uri: redirectUri,
      });
      const code = body.get('code') ?? '';
      exchanged.push(code);
      const authorization = authorizationCodes.get(code);
      authorizationCodes.delete(code);
      const challenge = createHash('sha256')
        .update(body.get('code_verifier') ?? '')
        .digest('base64url');
      if (!authorization || challenge !== authorization.challenge)
        return Response.json({ error: 'invalid_grant' }, { status: 400 });
      const now = Math.floor(Date.now() / 1_000);
      return Response.json({
        id_token: await signed(
          {
            nonce: authorization.nonce,
            auth_time: now,
            [claims + '/connection']: connection,
            [claims + '/recent-authentication']: {
              method: 'pwd',
              authenticatedAt: now,
              connection,
            },
          },
          authorization.subject,
          clientId,
        ),
      });
    },
  );

  const mail = new Map<string, Map<string, string>>();
  const sms = new Map<string, string>();
  const smtp: StaffSmtpTransport = {
    settings: {
      host: 'smtp.fixture.example',
      port: 465,
      mode: 'IMPLICIT_TLS',
      user: 'fixture',
      password: 'fixture',
      from: 'staff@example.test',
      portalOrigin,
    },
    async send(message) {
      const inbox = mail.get(message.to) ?? new Map();
      inbox.set(message.subject, message.text);
      mail.set(message.to, inbox);
      return { accepted: [message.to] };
    },
  };
  const bootstrapKey = randomBytes(32);
  const bootstrapSecret = randomBytes(32).toString('base64url');
  const digest = (secret: string) =>
    createHmac('sha256', bootstrapKey).update(secret).digest();
  const initialApproval = {
    operatorRef: 'fixture:bootstrap',
    operationId: randomUUID(),
    email: 'first-admin@example.test',
    phone: '+963941234890',
    verifierDigest: digest(bootstrapSecret),
    keyVersion: 1,
    expiresAt: new Date(Date.now() + 300_000),
  };
  const verifyBootstrap: StaffBootstrapVerifier = {
    verify(row, token) {
      const [id, generation, secret] = token.split('.');
      return (
        row.id === id &&
        row.generation === generation &&
        row.verifierKeyVersion === 1 &&
        row.verifierDigest?.length === 32 &&
        timingSafeEqual(row.verifierDigest, digest(secret))
      );
    },
  };
  const { AppModule } = await import('../../project/src/app.module.js');
  const mfaKey = randomBytes(32);
  const verifierKey = randomBytes(32);
  const deliveryKey = randomBytes(32);
  const intentKey = randomBytes(32);
  const bindings = [
    {
      provide: STAFF_BROWSER_SETTINGS,
      useValue: { portalOrigin, csrfKey: randomBytes(32) },
    },
    {
      provide: STAFF_MFA_KEYS,
      useValue: {
        current: () => ({ version: 1, key: mfaKey }),
        find: (version: number) => (version === 1 ? mfaKey : undefined),
      },
    },
    {
      provide: STAFF_INVITATION_KEYS,
      useValue: {
        audience: portalOrigin,
        currentVersion: () => 1,
        verifier: (version: number) =>
          version === 1 ? verifierKey : undefined,
        delivery: (version: number) =>
          version === 1 ? deliveryKey : undefined,
        intent: () => intentKey,
      },
    },
    { provide: STAFF_BOOTSTRAP_VERIFIER, useValue: verifyBootstrap },
    {
      provide: BOOTSTRAP_APPROVAL_AUTHORITY,
      useValue: {
        verify: (approval: unknown) =>
          Promise.resolve(
            approval === initialApproval ? initialApproval : null,
          ),
      },
    },
    { provide: STAFF_PROVIDER_DISPATCH, useValue: true },
  ];
  @Global()
  @Module({ providers: bindings, exports: bindings })
  class FixtureBindings {}

  @Module({
    imports: [
      AdminReleaseHttpModule.compose({
        ...productionAdminRelease,
        R0: true,
        R1: true,
        R7: true,
        R8: true,
      }),
      AuditModule,
    ],
  })
  class FixtureAdminModule {}

  const module = await Test.createTestingModule({
    imports: [
      FixtureBindings,
      AppModule,
      AuditModule,
      ProviderOperationsModule,
    ],
    providers: [BootstrapService],
  })
    .overrideModule(AdminModule)
    .useModule(FixtureAdminModule)
    .overrideProvider(getDataSourceToken())
    .useValue(db)
    .overrideProvider(PRICING_HTTP_ADMISSION)
    .useValue(true)
    .overrideProvider(STAFF_AUTH0_MANAGEMENT)
    .useValue({ client: management })
    .overrideProvider(STAFF_INTERACTIVE_PROVIDER)
    .useValue({ settings: oidcSettings, oidc, management })
    .overrideProvider(STAFF_SMTP)
    .useValue(smtp)
    .overrideProvider(SMS_PROVIDER)
    .useValue({
      async sendOtp(phone: string, code: string) {
        sms.set(phone, code);
        return { messageId: 'fixture' };
      },
    })
    .compile();
  const app = module.createNestApplication<NestExpressApplication<Server>>({
    logger: false,
  });
  configureApp(app);
  try {
    await app.init();
  } catch (error) {
    await app.close();
    throw error;
  }

  return {
    app,
    async reserve() {
      const reservation = await app
        .get(BootstrapService)
        .reserve(initialApproval);
      return {
        ...reservation,
        email: initialApproval.email,
        phone: initialApproval.phone,
        token: [reservation.id, reservation.generation, bootstrapSecret].join(
          '.',
        ),
      };
    },
    work: () => app.get(ProviderOperationWorker).runBatch(),
    mail,
    sms,
    exchanged,
    setPassword(address: string, subject: string) {
      const url = new URL(address);
      expect(url.origin).toBe(new URL(issuer).origin);
      expect(url.pathname).toBe('/lo/reset');
      const ticket = url.searchParams.get('ticket') ?? '';
      expect(passwordTickets.get(ticket)).toBe(subject);
      passwordTickets.delete(ticket);
      passwordSet.add(subject);
    },
    authorize(address: string, subject: string, invalid?: 'nonce' | 'pkce') {
      const url = new URL(address);
      expect(url.origin).toBe(new URL(issuer).origin);
      expect(url.pathname).toBe('/authorize');
      expect(Object.fromEntries(url.searchParams)).toMatchObject({
        response_type: 'code',
        response_mode: 'query',
        client_id: clientId,
        connection,
        redirect_uri: redirectUri,
        scope: 'openid',
        prompt: 'login',
        max_age: '0',
        code_challenge_method: 'S256',
      });
      const state = url.searchParams.get('state') ?? '';
      const nonce = url.searchParams.get('nonce') ?? '';
      const challenge = url.searchParams.get('code_challenge') ?? '';
      for (const value of [state, nonce, challenge])
        expect(value).toMatch(/^[\w-]{43}$/);
      expect(passwordSet.has(subject)).toBe(true);
      const code = randomUUID();
      authorizationCodes.set(code, {
        challenge:
          invalid === 'pkce'
            ? randomBytes(32).toString('base64url')
            : challenge,
        nonce:
          invalid === 'nonce' ? randomBytes(32).toString('base64url') : nonce,
        subject,
      });
      return { state, code };
    },
    customerToken(subject: string) {
      return signed(
        {
          azp: 'customer-browser',
          [claims + '/connection']: 'customer-password',
        },
        subject,
        audience,
      );
    },
  };
}
