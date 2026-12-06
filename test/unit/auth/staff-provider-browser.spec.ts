import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { Request, Response as ExpressResponse } from 'express';
import { generateKeyPair, SignJWT, type JWTPayload } from 'jose';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import {
  assertStaffCsrf,
  assertStaffHost,
  assertStaffOrigin,
  inspectStaffCookies,
  parseStaffCredential,
  staffCsrf,
  staffFlowCookie,
  staffSessionCookie,
} from '../../../project/src/auth/staff-browser.js';
import {
  StaffBrowserFlows,
  type StaffBrowserSettings,
} from '../../../project/src/auth/staff-browser-flows.js';
import {
  StaffAuth0Oidc,
  type StaffOidcAttempt,
} from '../../../project/src/auth0/staff-auth0-oidc.js';
import { StaffAuth0Management } from '../../../project/src/auth0/staff-auth0-management.js';
import {
  StaffEmail,
  staffNodemailerTransport,
  staffSmtpOptions,
} from '../../../project/src/email/email.module.js';
import type { RedisService } from '../../../project/src/redis/redis.service.js';
import { InvitationCredentials } from '../../../project/src/staff-onboarding/invitation-credentials.js';

const domain = 'tenant.example.test';
const issuer = `https://${domain}/`;
const portalOrigin = 'https://staff.example.test';
const callbackUri = `${portalOrigin}/v1/staff-auth/callback`;
const namespace = 'https://claims.example.test';
const subject = `auth0|staff-${randomUUID()}`;
const seconds = 1_800_000_000;
const now = new Date(seconds * 1000);
const options = {
  issuer,
  clientId: 'staff-web',
  clientSecret: 'fixture-client-secret',
  connection: 'staff-db',
  callbackUri,
  claimNamespace: namespace,
  clockSkewSeconds: 2,
};
const opaque = () => randomBytes(32).toString('base64url');
const attempt: StaffOidcAttempt = {
  clientId: options.clientId,
  connection: options.connection,
  callbackUri,
  startedAt: now.getTime() - 2000,
  nonce: opaque(),
  state: opaque(),
  codeVerifier: opaque(),
  expectedSubject: subject,
};

describe('Staff Auth0 interactive proof', () => {
  let keys: Awaited<ReturnType<typeof generateKeyPair>>;
  beforeAll(async () => {
    keys = await generateKeyPair('RS256');
  });

  async function idToken(patch: JWTPayload = {}) {
    return new SignJWT({
      iss: issuer,
      aud: options.clientId,
      azp: options.clientId,
      iat: seconds - 1,
      exp: seconds + 60,
      sub: subject,
      auth_time: seconds - 1,
      nonce: attempt.nonce,
      [`${namespace}/connection`]: options.connection,
      [`${namespace}/recent-authentication`]: {
        method: 'pwd',
        authenticatedAt: seconds - 1,
        connection: options.connection,
      },
      ...patch,
    })
      .setProtectedHeader({ alg: 'RS256' })
      .sign(keys.privateKey);
  }

  it('uses exact redirect, prompt, maximum age and S256 with openid scope', () => {
    const oidc = new StaffAuth0Oidc(options, async () => keys.publicKey);
    const url = new URL(oidc.authorizationUrl(attempt));
    expect(url.origin).toBe(new URL(issuer).origin);
    expect(url.pathname).toBe('/authorize');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      response_type: 'code',
      response_mode: 'query',
      client_id: options.clientId,
      connection: options.connection,
      redirect_uri: callbackUri,
      scope: 'openid',
      prompt: 'login',
      max_age: '0',
      state: attempt.state,
      nonce: attempt.nonce,
      code_challenge_method: 'S256',
      code_challenge: createHash('sha256')
        .update(attempt.codeVerifier)
        .digest('base64url'),
    });
    expect(() =>
      oidc.authorizationUrl({
        ...attempt,
        callbackUri: 'https://customer.example.test/v1/staff-auth/callback',
      }),
    ).toThrow();
  });

  it('projects only the verified exact-pair evidence', async () => {
    const oidc = new StaffAuth0Oidc(options, async () => keys.publicKey);
    await expect(
      oidc.verifyIdToken(attempt, await idToken(), now),
    ).resolves.toEqual({
      subject,
      clientId: options.clientId,
      connection: options.connection,
      authenticatedAt: seconds - 1,
    });
  });

  it.each<[string, JWTPayload]>([
    ['wrong issuer', { iss: 'https://another.example.test/' }],
    ['extra audience', { aud: [options.clientId, 'customer'] }],
    ['wrong authorized party', { azp: 'customer' }],
    ['wrong subject', { sub: 'auth0|somebody-else' }],
    ['wrong nonce', { nonce: opaque() }],
    ['Customer connection', { [`${namespace}/connection`]: 'customer-db' }],
    [
      'missing interaction',
      { [`${namespace}/recent-authentication`]: undefined },
    ],
    [
      'fresh iat with stale auth_time',
      {
        auth_time: seconds - 120,
        [`${namespace}/recent-authentication`]: {
          method: 'pwd',
          authenticatedAt: seconds - 120,
          connection: options.connection,
        },
      },
    ],
    ['future authentication', { auth_time: seconds + 20 }],
    ['expired token', { exp: seconds - 5 }],
  ])(
    'rejects a correctly signed but invalid claim set (%s)',
    async (_reason, patch) => {
      const oidc = new StaffAuth0Oidc(options, async () => keys.publicKey);
      await expect(
        oidc.verifyIdToken(attempt, await idToken(patch), now),
      ).rejects.toBeDefined();
    },
  );

  it('sanitizes code-exchange failure, disables redirects and keeps credentials out of the URL', async () => {
    const exchange = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        new Response('private provider error', { status: 400 }),
      );
    const oidc = new StaffAuth0Oidc(
      options,
      async () => keys.publicKey,
      exchange,
    );
    await expect(oidc.complete(attempt, 'fixture-code')).rejects.toMatchObject({
      status: 401,
      message: 'Staff sign-in could not be verified',
    });
    const [url, request] = exchange.mock.calls[0];
    expect(url instanceof URL ? url.href : url).toBe(issuer + 'oauth/token');
    expect(request).toMatchObject({
      method: 'POST',
      redirect: 'error',
      signal: expect.any(AbortSignal),
    });
    const body = request?.body;
    assert(body instanceof URLSearchParams);
    expect(body.get('code_verifier')).toBe(attempt.codeVerifier);
  });
});

describe('Staff Auth0 Management boundary', () => {
  const onboardingId = randomUUID();
  const localId = `staff-${onboardingId}`;
  const providerSubject = `auth0|${localId}`;
  const email = 'candidate@example.test';
  const settings = {
    domain,
    managementClientId: 'staff-service',
    managementClientSecret: 'fixture-service-secret',
    staffClientId: options.clientId,
    staffConnection: options.connection,
  };
  const binding = {
    clientId: options.clientId,
    connection: options.connection,
    subject: providerSubject,
  };

  function fixture() {
    const user = {
      user_id: providerSubject,
      email,
      blocked: false,
      identities: [
        {
          user_id: localId,
          provider: 'auth0',
          connection: options.connection,
          isSocial: false,
        },
      ],
      app_metadata: { min_ila_staff_onboarding: onboardingId },
    };
    const users = {
      get: vi.fn().mockResolvedValue(user),
      create: vi.fn(),
      update: vi.fn(),
    };
    const tickets = { changePassword: vi.fn() };
    const userGrants = { list: vi.fn(), delete: vi.fn() };
    const management = new StaffAuth0Management(settings, {
      users,
      tickets,
      userGrants,
    } as unknown as NonNullable<
      ConstructorParameters<typeof StaffAuth0Management>[1]
    >);
    return { management, user, users, tickets, userGrants };
  }

  it('reuses only the exact marked provider identity and refuses a Customer connection', async () => {
    const { management, users, user } = fixture();
    await expect(management.provision(onboardingId, email)).resolves.toEqual(
      binding,
    );
    expect(users.create).not.toHaveBeenCalled();
    users.get.mockResolvedValue({
      ...user,
      identities: [{ ...user.identities[0], connection: 'customer-db' }],
    });
    await expect(
      management.provision(onboardingId, email),
    ).rejects.toMatchObject({ status: 503 });
    expect(users.create).not.toHaveBeenCalled();
    expect(users.update).not.toHaveBeenCalled();
  });

  it('limits ticket lifetime and refuses a provider URL outside the exact hosted password route', async () => {
    const { management, tickets } = fixture();
    tickets.changePassword.mockResolvedValue({
      ticket: 'https://other.example.test/lo/reset?ticket=abc',
    });
    await expect(
      management.passwordTicket(binding, new Date(now.getTime() + 40_000), now),
    ).rejects.toMatchObject({ status: 503 });
    expect(tickets.changePassword).toHaveBeenCalledWith({
      user_id: providerSubject,
      client_id: options.clientId,
      ttl_sec: 30,
      mark_email_as_verified: false,
      includeEmailInRedirect: false,
    });
    tickets.changePassword.mockResolvedValue({
      ticket: `${issuer}lo/reset?ticket=abc`,
    });
    await expect(
      management.passwordTicket(binding, new Date(now.getTime() + 40_000), now),
    ).resolves.toBe(`${issuer}lo/reset?ticket=abc`);
  });

  it('requires blocking and exact user/client scope before revoking a provider grant', async () => {
    const { management, users, user, userGrants } = fixture();
    await expect(
      management.revokeGrants(providerSubject),
    ).rejects.toMatchObject({ status: 503 });
    expect(userGrants.list).not.toHaveBeenCalled();
    users.get.mockResolvedValue({ ...user, blocked: true });
    userGrants.list.mockResolvedValueOnce({
      data: [{ id: 'one', user_id: providerSubject, clientID: 'customer' }],
    });
    await expect(
      management.revokeGrants(providerSubject),
    ).rejects.toMatchObject({ status: 503 });
    expect(userGrants.delete).not.toHaveBeenCalled();
    userGrants.list
      .mockResolvedValueOnce({
        data: [
          { id: 'one', user_id: providerSubject, clientID: options.clientId },
        ],
      })
      .mockResolvedValueOnce({ data: [] });
    await expect(
      management.revokeGrants(providerSubject),
    ).resolves.toBeUndefined();
    expect(userGrants.delete).toHaveBeenCalledExactlyOnceWith('one');
  });
});

function req(headers: Request['headers'], host = 'staff.example.test') {
  return { headers, protocol: 'https', host } as Request;
}

describe('Staff browser and delivery boundaries', () => {
  it('accepts only the configured nondefault authority and its exact origin', () => {
    const origin = 'https://staff.example.test:8443';
    const request = req({ origin }, 'STAFF.example.test:8443');
    expect(() => assertStaffHost(request, origin)).not.toThrow();
    expect(() => assertStaffOrigin(request, origin, true)).not.toThrow();
    expect(() => assertStaffHost(req({ origin }), origin)).toThrow();
    expect(() =>
      assertStaffHost(req({ origin }, 'staff.example.test:8444'), origin),
    ).toThrow();
  });
  it.each([
    ['missing origin', { csrfKey: Buffer.alloc(32) }],
    ['null origin', { portalOrigin: null, csrfKey: Buffer.alloc(32) }],
    ['numeric origin', { portalOrigin: 123, csrfKey: Buffer.alloc(32) }],
    [
      'URL object',
      { portalOrigin: new URL(portalOrigin), csrfKey: Buffer.alloc(32) },
    ],
    [
      'HTTP origin',
      { portalOrigin: 'http://staff.example.test', csrfKey: Buffer.alloc(32) },
    ],
    [
      'malformed HTTPS URL',
      { portalOrigin: 'https://', csrfKey: Buffer.alloc(32) },
    ],
    [
      'noncanonical origin',
      { portalOrigin: `${portalOrigin}/`, csrfKey: Buffer.alloc(32) },
    ],
    ['short CSRF key', { portalOrigin, csrfKey: Buffer.alloc(31) }],
  ] as const)('returns HTTP 503 for %s', (_case, settings) => {
    const flows = new StaffBrowserFlows(
      {} as RedisService,
      settings as unknown as StaffBrowserSettings,
    );

    expect(() => flows.policy()).toThrow(
      expect.objectContaining({
        status: 503,
        message: 'Staff authentication is unavailable',
      }),
    );
  });

  it('accepts a canonical HTTPS origin with a 32-byte CSRF key', () => {
    const settings = { portalOrigin, csrfKey: Buffer.alloc(32) };
    const flows = new StaffBrowserFlows({} as RedisService, settings);

    expect(flows.policy()).toBe(settings);
  });

  it('rejects mixed, duplicate and malformed Staff cookies and distinguishes CSRF purposes', () => {
    const value = `${randomUUID()}.${opaque()}`;
    const settings = { portalOrigin, csrfKey: randomBytes(32) };
    expect(parseStaffCredential(value).secret).toHaveLength(32);
    expect(
      inspectStaffCookies(
        req({ cookie: `theme=light; ${staffFlowCookie}=${value}` }),
      ),
    ).toEqual({ name: staffFlowCookie, value });
    for (const headers of [
      { cookie: `${staffFlowCookie}=${value}`, authorization: 'Bearer other' },
      { cookie: `${staffFlowCookie}=${value}; ${staffSessionCookie}=${value}` },
      { cookie: `${staffFlowCookie}=` },
    ])
      expect(() => inspectStaffCookies(req(headers))).toThrow();
    for (const origin of [
      undefined,
      'null',
      'https://customer.example.test',
      portalOrigin + '/',
    ])
      expect(() =>
        assertStaffOrigin(req({ origin }), portalOrigin, true),
      ).toThrow();
    expect(() =>
      assertStaffOrigin(req({ origin: portalOrigin }), portalOrigin, true),
    ).not.toThrow();
    const header = req({
      'x-csrf-token': staffCsrf(settings.csrfKey, staffFlowCookie, value),
    });
    expect(() =>
      assertStaffCsrf(header, settings.csrfKey, staffFlowCookie, value),
    ).not.toThrow();
    expect(() =>
      assertStaffCsrf(header, settings.csrfKey, staffSessionCookie, value),
    ).toThrow();
  });

  it('ignores an unbound callback, rotates a browser credential and fails closed after Redis loss', async () => {
    const stored = new Map<string, string>();
    const redis = {
      getClient: () => ({
        async set(key: string, value: string) {
          stored.set(key, value);
          return 'OK';
        },
        async get(key: string) {
          return stored.get(key) ?? null;
        },
        async eval(
          _script: string,
          _keys: number,
          key: string,
          old: string,
          next: string,
        ) {
          if (stored.get(key) !== old) return 0;
          stored.set(key, next);
          return 1;
        },
      }),
    } as unknown as RedisService;
    const flows = new StaffBrowserFlows(redis, {
      portalOrigin,
      csrfKey: randomBytes(32),
    });
    const response = {
      set: vi.fn(),
      cookie: vi.fn(),
    } as unknown as ExpressResponse;
    await expect(
      flows.browser(req({}), response, 'callback'),
    ).rejects.toMatchObject({ status: 401 });
    const first = await flows.browser(req({}), response, 'context');
    const next = await flows.change(first, {}, true);
    await expect(flows.change(first, {}, true)).rejects.toMatchObject({
      status: 401,
    });
    await expect(
      flows.browser(
        req({ cookie: `${staffFlowCookie}=${first.credential}` }),
        response,
        'callback',
      ),
    ).rejects.toMatchObject({ status: 401 });
    await expect(
      flows.browser(
        req({ cookie: `${staffFlowCookie}=${next.credential}` }),
        response,
        'callback',
      ),
    ).resolves.toEqual(next);
    stored.clear();
    await expect(
      flows.browser(
        req({ cookie: `${staffFlowCookie}=${next.credential}` }),
        response,
        'callback',
      ),
    ).rejects.toMatchObject({ status: 401 });
    expect(response.cookie).toHaveBeenCalledWith(
      staffFlowCookie,
      first.credential,
      expect.objectContaining({
        secure: true,
        httpOnly: true,
        sameSite: 'lax',
        path: '/',
      }),
    );
  });

  it('rederives only the current invitation token using distinct audience and generation keys', () => {
    const verifier = randomBytes(32),
      delivery = randomBytes(32),
      intent = randomBytes(32);
    const keys = {
      audience: portalOrigin,
      currentVersion: () => 1,
      verifier: () => verifier,
      delivery: () => delivery,
      intent: () => intent,
    };
    const credentials = new InvitationCredentials(keys);
    const binding = { id: randomUUID(), generation: '1' };
    const reserve = credentials.reserve(binding);
    const token = credentials.recover(binding, 1, reserve.verifierDigest);
    expect(credentials.recover(binding, 1, reserve.verifierDigest)).toBe(token);
    expect(
      credentials.verify(
        { ...binding, generation: '2' },
        1,
        reserve.verifierDigest,
        token,
      ),
    ).toBe(false);
    expect(
      new InvitationCredentials({ ...keys, audience: 'another' }).verify(
        binding,
        1,
        reserve.verifierDigest,
        token,
      ),
    ).toBe(false);
    expect(() =>
      new InvitationCredentials({ ...keys, delivery: () => verifier }).reserve(
        binding,
      ),
    ).toThrow();
  });

  it('prepares strict TLS and bounded SMTP without exposing transport failures', async () => {
    const settings = {
      host: 'smtp.example.test',
      port: 587,
      user: 'fixture',
      password: 'secret',
      mode: 'STARTTLS',
      from: 'staff@example.test',
      portalOrigin,
    } as const;
    expect(staffSmtpOptions(settings)).toMatchObject({
      secure: false,
      requireTLS: true,
      ignoreTLS: false,
      opportunisticTLS: false,
      tls: { rejectUnauthorized: true, servername: settings.host },
      connectionTimeout: 5000,
      greetingTimeout: 5000,
      socketTimeout: 15000,
      logger: false,
      debug: false,
    });
    expect(
      staffSmtpOptions({ ...settings, mode: 'IMPLICIT_TLS' }),
    ).toMatchObject({ secure: true, requireTLS: false });
    const sendMail = vi.fn();
    const email = new StaffEmail(
      staffNodemailerTransport(settings, {
        createTransport: () => ({ sendMail }),
      }),
    );
    sendMail.mockResolvedValueOnce({ accepted: ['candidate@example.test'] });
    await expect(
      email.invite('candidate@example.test', 'opaque-token'),
    ).resolves.toBe('ACCEPTED');
    expect(sendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        text: expect.stringContaining(
          'https://staff.example.test/onboarding#invitation=opaque-token',
        ),
        signal: expect.any(AbortSignal),
      }),
    );
    sendMail.mockRejectedValueOnce(new Error('raw SMTP transcript and proof'));
    await expect(
      email.verifyEmail('candidate@example.test', '123456'),
    ).rejects.toThrow('Staff email was not confirmed');
  });
});
