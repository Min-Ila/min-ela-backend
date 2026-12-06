import { randomBytes, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { generate } from 'otplib';
import request, { type Response, type Test } from 'supertest';
import type { DataSource } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { AuditLogEntity } from '../../project/src/audit/audit-log.entity.js';
import { IdentityProviderOperationEntity } from '../../project/src/auth/provider-operations/identity-provider-operation.entity.js';
import {
  staffFlowCookie,
  staffSessionCookie,
} from '../../project/src/auth/staff-browser.js';
import { AuthAccountSecurityEntity } from '../../project/src/auth/staff-security/auth-account-security.entity.js';
import { AuthMfaFactorEntity } from '../../project/src/auth/staff-security/auth-mfa-factor.entity.js';
import { AuthSessionEntity } from '../../project/src/auth/staff-security/auth-session.entity.js';
import * as staffTransactionClock from '../../project/src/auth/staff-security/staff-transaction.js';
import { Area } from '../../project/src/geography/entities/area.entity.js';
import { WarehouseEntity } from '../../project/src/inventory/entities/warehouse.entity.js';
import { PermissionEntity } from '../../project/src/permissions/permission.entity.js';
import { PermissionRegistry } from '../../project/src/permissions/permission-registry.js';
import { RedisService } from '../../project/src/redis/redis.service.js';
import { PermissionScope } from '../../project/src/roles/permission-scope.enum.js';
import { RoleCode } from '../../project/src/roles/role-code.enum.js';
import { RolePermissionEntity } from '../../project/src/roles/role-permission.entity.js';
import { RoleEntity } from '../../project/src/roles/role.entity.js';
import { RolesService } from '../../project/src/roles/roles.service.js';
import { InvitationCredentials } from '../../project/src/staff-onboarding/invitation-credentials.js';
import { StaffOnboardingEntity } from '../../project/src/staff-onboarding/staff-onboarding.entity.js';
import { StaffProfileEntity } from '../../project/src/staff-records/staff-profile.entity.js';
import { UserEntity } from '../../project/src/users/user.entity.js';
import { UserStatus } from '../../project/src/users/user-status.enum.js';
import { migrateTestDatabase } from '../support/postgres.js';
import {
  portalOrigin,
  staffBrowserApp,
} from '../support/staff-browser-fixtures.js';

const context = '/v1/staff-auth/context';
const login = '/v1/staff-auth/login';
const callback = '/v1/staff-auth/callback';
const totp = '/v1/staff-auth/totp';
const session = '/v1/staff-auth/session';
const onboarding = '/v1/staff-onboarding';
const invitations = '/v1/admin/staff-invitations';
const priceRates = '/v1/admin/price-rates';
const taxRates = '/v1/admin/tax-rates';

function cookie(response: Response, name: string) {
  const headers: unknown = response.headers['set-cookie'];
  const header = Array.isArray(headers)
    ? (headers.findLast(
        (value: unknown) =>
          typeof value === 'string' && value.startsWith(name + '='),
      ) as string | undefined)
    : undefined;
  expect(header).toMatch(/; Path=\//i);
  expect(header).toMatch(/; Secure(?:;|$)/i);
  expect(header).toMatch(/; HttpOnly(?:;|$)/i);
  expect(header).toMatch(/; SameSite=Lax(?:;|$)/i);
  expect(header).not.toMatch(/; Domain=/i);
  return header!.split(';')[0];
}

class StaffBrowser {
  private csrf?: string;
  credential?: string;
  constructor(
    private readonly http: ReturnType<typeof request>,
    private readonly address: string,
  ) {}

  send(
    method: 'get' | 'post' | 'delete',
    path: string,
    options: {
      csrf?: string | false;
      origin?: string;
      credential?: string;
    } = {},
  ): Test {
    const call = this.http[method](path)
      .set('Host', new URL(portalOrigin).host)
      .set('X-Forwarded-For', this.address)
      .set('X-Forwarded-Proto', 'https');
    const credential = options.credential ?? this.credential;
    if (credential) call.set('Cookie', credential);
    if (method !== 'get') {
      call.set('Origin', options.origin ?? portalOrigin);
      const csrf = options.csrf ?? this.csrf;
      if (csrf) call.set('X-CSRF-Token', csrf);
    }
    return call;
  }

  async open(expected = 'START') {
    const response = await this.send('get', context).expect(200);
    this.flow(response, expected);
    return response;
  }

  flow(response: Response, step: string) {
    expect(response.body).toMatchObject({
      step,
      csrfToken: expect.stringMatching(/^[\w-]{43}$/),
    });
    this.csrf = response.body.csrfToken;
    if (response.headers['set-cookie'])
      this.credential = cookie(response, staffFlowCookie);
  }

  admitted(response: Response) {
    this.credential = cookie(response, staffSessionCookie);
    this.csrf = response.body.csrfToken;
    expect(cookie(response, staffFlowCookie)).toBe(staffFlowCookie + '=');
  }
}

describe.skipIf(process.env.POSTGRES_TEST_PORT === undefined)(
  'Staff browser ceremony (isolated PostgreSQL and Redis)',
  () => {
    let db: DataSource;
    let fixture: Awaited<ReturnType<typeof staffBrowserApp>>;
    let http: ReturnType<typeof request>;
    let browserNumber = 0;
    const freshBrowser = () =>
      new StaffBrowser(http, '198.51.100.' + ++browserNumber);

    beforeAll(async () => {
      const redis = new URL(process.env.OTP_TEST_REDIS_URL ?? 'invalid:');
      if (
        redis.protocol !== 'redis:' ||
        redis.hostname !== '127.0.0.1' ||
        redis.pathname !== '/15' ||
        Number(redis.port) <= 1024 ||
        Number(redis.port) === 6379
      )
        throw new Error(
          'Staff browser tests require dedicated loopback Redis database 15',
        );
      ({ db } = await migrateTestDatabase('min_ela_staff_browser_http_test'));
      fixture = await staffBrowserApp(db, redis);
      http = request(fixture.app.getHttpServer());
    }, 30_000);

    afterAll(async () => {
      try {
        await fixture?.app.close();
      } finally {
        try {
          if (db?.isInitialized) await db.destroy();
        } finally {
          vi.unstubAllGlobals();
          vi.unstubAllEnvs();
        }
      }
    });

    async function audit(
      action: string,
      entityId: string,
      response?: Response,
      afterValue?: object,
    ) {
      const rows = await db
        .getRepository(AuditLogEntity)
        .findBy({ action, entityId });
      const matching = response
        ? rows.filter(
            ({ requestId }) => requestId === response.headers['x-request-id'],
          )
        : rows;
      expect(matching, action).toHaveLength(1);
      expect(matching[0]).toMatchObject({
        eventVersion: 1,
        ...(afterValue && { afterValue }),
      });
      return matching[0];
    }

    it('validates canonical HTTPS authority, exact origin, and CSRF at the HTTP boundary', async () => {
      const browser = freshBrowser();
      await browser.send('get', session).expect(401);
      const opened = await browser
        .send('get', context)
        .set('Host', new URL(portalOrigin).host + ':443')
        .expect(200);
      browser.flow(opened, 'START');
      for (const [header, value] of [
        ['Host', 'staff.fixture.example:444'],
        ['Host', 'other.fixture.example'],
        ['Host', 'staff.fixture.example:99999'],
        ['X-Forwarded-Host', new URL(portalOrigin).host + ', invalid.example'],
        ['X-Forwarded-Proto', 'https, http'],
        ['X-Forwarded-Proto', 'http'],
        ['Origin', 'https://other.fixture.example'],
      ]) {
        await freshBrowser()
          .send('get', context)
          .set(header, value)
          .expect(403);
      }
      await browser.send('post', login, { csrf: false }).send({}).expect(403);
      await browser.send('post', login).send({}).expect(200);
    });

    it('restarts stale flows independently and preserves fail-closed Redis errors', async () => {
      const browser = freshBrowser();
      const opened = await browser.open();
      const stale = browser.credential!;
      const redis = fixture.app.get(RedisService).getClient();
      const key =
        'min-ila:staff:flow:v1:' +
        stale.slice(staffFlowCookie.length + 1).split('.')[0];
      expect(await redis.del(key)).toBe(1);
      const recovered = await Promise.all([
        freshBrowser().send('get', context, { credential: stale }).expect(200),
        freshBrowser().send('get', context, { credential: stale }).expect(200),
      ]);
      const credentials = recovered.map((response) =>
        cookie(response, staffFlowCookie),
      );
      expect(new Set([stale, ...credentials]).size).toBe(3);
      expect(
        new Set([
          opened.body.csrfToken,
          ...recovered.map(({ body }) => body.csrfToken),
        ]).size,
      ).toBe(3);
      for (const response of recovered) {
        expect(response.body).toMatchObject({ step: 'START' });
        expect(response.headers['set-cookie'][0]).toMatch(
          /Expires=Thu, 01 Jan 1970/,
        );
      }
      await browser.send('post', login).send({}).expect(401);
      await freshBrowser()
        .send('get', context, {
          credential: staffFlowCookie + '=invalid',
        })
        .expect(200);
      const unavailable = vi
        .spyOn(redis, 'get')
        .mockRejectedValueOnce(new Error('fixture outage'));
      try {
        const response = await browser.send('get', context).expect(503);
        expect(response.headers['set-cookie']).toBeUndefined();
      } finally {
        unavailable.mockRestore();
      }
    });

    async function providerOutcome(operation: IdentityProviderOperationEntity) {
      expect(operation.status).toBe('SUCCEEDED');
      const row = await db.getRepository(AuditLogEntity).findOneByOrFail({
        action: 'PROVIDER_OPERATION_OUTCOME',
        entityId: operation.onboardingId!,
        operationId: operation.id,
      });
      expect(row).toMatchObject({
        actorRef: 'identity-provider-worker',
        afterValue: { status: 'SUCCEEDED', outcome: 'CONFIRMED' },
      });
    }

    async function beginLogin(
      browser: StaffBrowser,
      destination: 'HOME' | 'ONBOARDING',
    ) {
      const response = await browser
        .send('post', login)
        .send({ destination })
        .expect(200);
      return response.body.url as string;
    }

    async function completeLogin(
      browser: StaffBrowser,
      address: string,
      subject: string,
      destination: 'HOME' | 'ONBOARDING',
    ) {
      const query = fixture.authorize(address, subject);
      const result = await browser
        .send('get', callback)
        .query(query)
        .expect(({ status, body }) =>
          expect(status, JSON.stringify(body)).toBe(303),
        );
      expect(result.headers.location).toBe(
        portalOrigin +
          (destination === 'HOME' ? '/sign-in/continue' : '/onboarding'),
      );
      const previous = browser.credential;
      browser.credential = cookie(result, staffFlowCookie);
      expect(browser.credential).not.toBe(previous);
      const events = await db.getRepository(AuditLogEntity).findBy({
        action: 'STAFF_AUTH_CONTEXT_ESTABLISHED',
        requestId: result.headers['x-request-id'],
      });
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({
        entityType: 'staff_auth_attempt',
        operationId: events[0].entityId,
        afterValue: { outcome: 'CONFIRMED' },
      });
      return { result, query };
    }

    async function enrollAccount(
      input: {
        id: string;
        email: string;
        phone: string;
        token: string;
        role: RoleCode;
        warehouseId?: string;
      },
      exerciseDenials = false,
    ) {
      const subject = 'auth0|staff-' + input.id;
      const browser = freshBrowser();
      await browser.open();
      if (exerciseDenials) {
        for (const options of [
          { csrf: false as const },
          { csrf: randomBytes(32).toString('base64url') },
          { origin: 'https://wrong.fixture.example' },
        ]) {
          await browser
            .send('post', onboarding + '/accept', options)
            .send({ token: input.token })
            .expect(403);
        }
        expect(
          await db
            .getRepository(StaffOnboardingEntity)
            .findOneByOrFail({ id: input.id }),
        ).toMatchObject({ acceptedAt: null });
      }

      const accept = await browser
        .send('post', onboarding + '/accept')
        .send({ token: input.token })
        .expect(200);
      browser.flow(accept, 'SET_PASSWORD');
      expect(
        await db
          .getRepository(StaffOnboardingEntity)
          .findOneByOrFail({ id: input.id }),
      ).toMatchObject({
        state: 'OPEN',
        acceptedAt: expect.any(Date),
        verifierDigest: null,
      });
      await audit('STAFF_INVITATION_ACCEPTED', input.id, accept, {
        outcome: 'ACCEPTED',
      });
      const password = await browser
        .send('post', onboarding + '/password')
        .expect(200);
      fixture.setPassword(password.body.url as string, subject);

      if (exerciseDenials) {
        const address = await beginLogin(browser, 'ONBOARDING');
        const valid = fixture.authorize(address, subject);
        await browser
          .send('get', callback)
          .query({ ...valid, state: randomBytes(32).toString('base64url') })
          .expect(401);

        const stranger = freshBrowser();
        await stranger.open();
        await stranger.send('get', callback).query(valid).expect(401);
        expect(fixture.exchanged).not.toContain(valid.code);

        for (const invalid of ['pkce', 'nonce'] as const) {
          const authorization =
            invalid === 'pkce'
              ? address
              : await beginLogin(browser, 'ONBOARDING');
          const query = fixture.authorize(authorization, subject, invalid);
          const denied = await browser
            .send('get', callback)
            .query(query)
            .expect(401);
          expect(fixture.exchanged).toContain(query.code);
          expect(
            await db.getRepository(AuditLogEntity).countBy({
              action: 'STAFF_AUTH_DENIED',
              requestId: denied.headers['x-request-id'],
            }),
          ).toBe(1);
        }
      }
      const { result: signedIn, query } = await completeLogin(
        browser,
        await beginLogin(browser, 'ONBOARDING'),
        subject,
        'ONBOARDING',
      );
      await audit('STAFF_IDENTITY_PROOF_CONFIRMED', input.id, signedIn, {
        kind: 'PASSWORD',
        outcome: 'CONFIRMED',
      });
      await browser.open('VERIFY_EMAIL');
      if (exerciseDenials) {
        await browser.send('get', callback).query(query).expect(401);
        expect(
          fixture.exchanged.filter((code) => code === query.code),
        ).toHaveLength(1);
        await browser.send('post', onboarding + '/phone/send-otp').expect(401);
      }

      await browser
        .send('post', onboarding + '/email/proof')
        .send({ action: 'SEND' })
        .expect(200);
      const emailMessage = fixture.mail
        .get(input.email)
        ?.get('Min Ila staff email verification');
      const emailCode = emailMessage?.match(/\b\d{6}\b/)?.[0];
      expect(emailCode).toBeDefined();
      const email = await browser
        .send('post', onboarding + '/email/proof')
        .send({ action: 'VERIFY', code: emailCode })
        .expect(200, { state: 'VERIFIED' });
      await audit('STAFF_IDENTITY_PROOF_CONFIRMED', input.id, email, {
        kind: 'EMAIL',
        outcome: 'CONFIRMED',
      });
      expect(
        await db
          .getRepository(StaffOnboardingEntity)
          .findOneByOrFail({ id: input.id }),
      ).toMatchObject({
        emailVerifiedAt: expect.any(Date),
        phoneVerifiedAt: null,
      });

      await browser.send('post', onboarding + '/phone/send-otp').expect(200);
      const smsCode = fixture.sms.get(input.phone);
      expect(smsCode).toMatch(/^\d{6}$/);
      const phone = await browser
        .send('post', onboarding + '/phone/verify-otp')
        .send({ code: smsCode })
        .expect(200);
      browser.flow(phone, 'ENROLL_TOTP');
      await audit('STAFF_IDENTITY_PROOF_CONFIRMED', input.id, phone, {
        kind: 'PHONE',
        outcome: 'CONFIRMED',
      });
      expect(
        await db
          .getRepository(StaffOnboardingEntity)
          .findOneByOrFail({ id: input.id }),
      ).toMatchObject({
        emailVerifiedAt: expect.any(Date),
        phoneVerifiedAt: expect.any(Date),
      });

      const enrollment = await browser
        .send('post', totp + '/enrollment')
        .expect(200);
      const setup = new URL(enrollment.body.setupUri as string);
      expect(setup.protocol).toBe('otpauth:');
      expect(setup.hostname).toBe('totp');
      const secret = setup.searchParams.get('secret')!;
      expect(secret).toMatch(/^[A-Z2-7]{26,128}$/);
      const currentStep = Math.floor(Date.now() / 30_000);
      const enrollmentStep = currentStep - 1;
      const code = await generate({ secret, epoch: enrollmentStep * 30 });
      const confirmed = await browser
        .send('post', totp + '/enrollment/confirm')
        .send({ challengeId: enrollment.body.challengeId, code })
        .expect(200);
      browser.flow(confirmed, 'ACTIVATE');
      const factor = await db
        .getRepository(AuthMfaFactorEntity)
        .findOneByOrFail({ onboardingId: input.id });
      expect(factor).toMatchObject({
        status: 'VERIFIED',
        userId: null,
        lastAcceptedStep: String(enrollmentStep),
        secretEnvelope: expect.any(Buffer),
      });
      await audit('STAFF_TOTP_ENROLLMENT_CONFIRMED', input.id, confirmed, {
        outcome: 'CONFIRMED',
      });
      expect(
        await db.getRepository(UserEntity).findOneBy({ auth0Id: subject }),
      ).toBeNull();

      const body = { firstName: 'Ceremony', lastName: input.role };
      const key = randomUUID();
      const activate = () =>
        browser
          .send('post', onboarding + '/activate')
          .set('Idempotency-Key', key)
          .send(body);
      const active = await activate().expect(201);
      await activate().expect(201, active.body);
      const userId = active.body.userId as string;
      const [user, profile, security, ownedFactor, row] = await Promise.all([
        db
          .getRepository(UserEntity)
          .findOneOrFail({ where: { id: userId }, relations: { role: true } }),
        db.getRepository(StaffProfileEntity).findOneByOrFail({ userId }),
        db.getRepository(AuthAccountSecurityEntity).findOneByOrFail({ userId }),
        db
          .getRepository(AuthMfaFactorEntity)
          .findOneByOrFail({ id: factor.id }),
        db
          .getRepository(StaffOnboardingEntity)
          .findOneByOrFail({ id: input.id }),
      ]);
      expect(user).toMatchObject({
        auth0Id: subject,
        email: input.email,
        phone: input.phone,
        status: UserStatus.ACTIVE,
        role: { code: input.role },
      });
      expect(profile.employeeNo).toBe(active.body.employeeNumber);
      expect(profile.warehouseId).toBe(input.warehouseId ?? null);
      expect(security).toMatchObject({
        securityGeneration: '1',
        factorGeneration: '1',
        providerState: 'ELIGIBLE',
        emailVerifiedAt: expect.any(Date),
        phoneVerifiedAt: expect.any(Date),
        mfaEnrolledAt: expect.any(Date),
      });
      expect(row).toMatchObject({
        state: 'ACTIVATED',
        activatedUserId: userId,
        providerSubject: null,
        targetEmail: null,
        targetPhone: null,
      });
      expect(ownedFactor).toMatchObject({
        userId,
        onboardingId: null,
        status: 'ACTIVE',
        lastAcceptedStep: String(enrollmentStep),
      });
      expect(ownedFactor.secretEnvelope).not.toEqual(factor.secretEnvelope);
      await audit('STAFF_ACTIVATED', userId, active, {
        role: input.role,
        outcome: 'ACTIVATED',
      });
      expect(
        await db
          .getRepository(AuditLogEntity)
          .countBy({ entityId: userId, action: 'STAFF_ACTIVATED' }),
      ).toBe(1);
      if (input.role === RoleCode.ADMIN)
        await audit('BOOTSTRAP_ACTIVATED', input.id, active, {
          role: RoleCode.ADMIN,
        });
      expect(
        await db.getRepository(AuthSessionEntity).countBy({ userId }),
      ).toBe(0);
      return {
        userId,
        subject,
        secret,
        role: input.role,
        securityUpdatedAt: security.updatedAt,
      };
    }

    async function openOperationalAttempt(subject: string) {
      const browser = freshBrowser();
      await browser.open();
      const address = await beginLogin(browser, 'HOME');
      await completeLogin(browser, address, subject, 'HOME');
      await browser.open('VERIFY_TOTP');
      await browser.send('get', '/v1/me').expect(403);
      return browser;
    }

    async function signIn(account: Awaited<ReturnType<typeof enrollAccount>>) {
      // OIDC auth_time uses whole seconds and must be strictly after activation's fence.
      const firstEligibleSecond =
        (Math.floor(account.securityUpdatedAt.getTime() / 1_000) + 1) * 1_000;
      if (Date.now() <= firstEligibleSecond)
        await delay(firstEligibleSecond - Date.now() + 10);
      const browser = await openOperationalAttempt(account.subject);
      const challenge = await browser
        .send('post', totp + '/challenge')
        .expect(200);
      const step = Math.floor(Date.now() / 30_000);
      const code = await generate({ secret: account.secret, epoch: step * 30 });
      const verified = await browser
        .send('post', totp + '/verify')
        .send({ challengeId: challenge.body.challengeId, code })
        .expect(200);
      browser.admitted(verified);
      const sessionId = verified.body.sessionId as string;
      const persisted = await db
        .getRepository(AuthSessionEntity)
        .findOneByOrFail({ id: sessionId });
      expect(persisted).toMatchObject({
        userId: account.userId,
        securityGeneration: '1',
        factorGeneration: '1',
        revokedAt: null,
        providerClientId: 'staff-browser',
        providerConnection: 'staff-password',
      });
      expect(persisted.tokenHash).toBeInstanceOf(Buffer);
      expect(
        await db
          .getRepository(AuthMfaFactorEntity)
          .findOneByOrFail({ userId: account.userId }),
      ).toMatchObject({
        lastAcceptedStep: String(step),
      });
      await audit('STAFF_SESSION_ADMITTED', sessionId, verified, {
        outcome: 'ADMITTED',
      });
      await browser.send('get', session).expect(200, verified.body);
      await browser
        .send('get', '/v1/me')
        .expect(200)
        .expect(({ body }) => {
          expect(body).toMatchObject({
            id: account.userId,
            role: { code: account.role },
            status: 'ACTIVE',
          });
        });
      return { browser, sessionId, persisted, code };
    }

    async function continueThenLogout(
      admission: Awaited<ReturnType<typeof signIn>>,
    ) {
      const { browser, sessionId, persisted } = admission;
      await browser
        .send('post', session + '/continue', { csrf: false })
        .expect(403);
      const continued = await browser
        .send('post', session + '/continue')
        .expect(200);
      expect(continued.body).toMatchObject({
        sessionId,
        absoluteExpiresAt: persisted.expiresAt.toISOString(),
        mfaExpiresAt: persisted.assuranceExpiresAt.toISOString(),
      });
      const after = await db
        .getRepository(AuthSessionEntity)
        .findOneByOrFail({ id: sessionId });
      expect(after.lastActivityAt.getTime()).toBeGreaterThan(
        persisted.lastActivityAt.getTime(),
      );
      expect(after.expiresAt).toEqual(persisted.expiresAt);

      const logout = await browser.send('delete', session).expect(204);
      expect(cookie(logout, staffSessionCookie)).toBe(staffSessionCookie + '=');
      expect(
        await db
          .getRepository(AuthSessionEntity)
          .findOneByOrFail({ id: sessionId }),
      ).toMatchObject({ revokedAt: expect.any(Date) });
      await audit('STAFF_SESSION_REVOKED', sessionId, logout);
      await browser
        .send('get', '/v1/me')
        .expect(401)
        .expect(({ body }) => {
          expect(body.error.code).toBe('SESSION_REVOKED');
        });
    }

    async function exercisePricing(
      admin: StaffBrowser,
      staff: StaffBrowser,
      bearer: string,
    ) {
      const key = randomUUID();
      const input = {
        rateType: 'BOX_RENTAL_DAILY',
        amount: '20',
        currencyCode: 'SYP',
        pricingUnit: 'PER_UNIT_DAY',
        reason: 'Fixture rate',
      };
      for (const path of [priceRates, taxRates]) {
        await http.get(path).expect(401);
        await http.get(path).set('Authorization', bearer).expect(403);
        await admin.send('get', path).set('Authorization', bearer).expect(400);
        await staff.send('get', path).expect(403);
        await admin.send('get', path).expect(200);
      }
      for (const options of [
        { csrf: false as const },
        { csrf: randomBytes(32).toString('base64url') },
        { origin: 'https://wrong.fixture.example' },
      ]) {
        await admin
          .send('post', priceRates, options)
          .set('Idempotency-Key', key)
          .send(input)
          .expect(403);
      }
      const created = await admin
        .send('post', priceRates)
        .set('Idempotency-Key', key)
        .send(input)
        .expect(201);
      const id = created.body.data.id as string;
      await audit('PRICE_RATE_CREATED', id, created);
      const replay = await admin
        .send('post', priceRates)
        .set('Idempotency-Key', key)
        .send(input)
        .expect(201);
      expect(replay.body.data).toEqual(created.body.data);

      const role = await db
        .getRepository(RoleEntity)
        .findOneByOrFail({ code: RoleCode.ADMIN });
      const permission = await db
        .getRepository(PermissionEntity)
        .findOneByOrFail({
          code: PermissionRegistry.PRICING_RATES_CREATE.code,
        });
      const grant = { roleId: role.id, permissionId: permission.id };
      const grants = db.getRepository(RolePermissionEntity);
      await grants.update(grant, { scope: PermissionScope.OWN });
      try {
        await admin
          .send('post', priceRates)
          .set('Idempotency-Key', key)
          .send(input)
          .expect(403);
        // Simulate admission seeing the old grant while the transaction sees the persisted downgrade.
        const lookup = vi
          .spyOn(fixture.app.get(RolesService), 'getPermissionScope')
          .mockResolvedValueOnce(PermissionScope.ALL);
        try {
          await admin
            .send('post', priceRates)
            .set('Idempotency-Key', key)
            .send(input)
            .expect(403);
          expect(lookup).toHaveBeenCalledExactlyOnceWith(
            role.id,
            permission.code,
          );
        } finally {
          lookup.mockRestore();
        }
      } finally {
        await grants.update(grant, { scope: PermissionScope.ALL });
      }
      await audit('PRICE_RATE_CREATED', id);

      const replace = `${priceRates}/${id}/replace`;
      const retire = `${priceRates}/${id}/retire`;
      for (const path of [replace, retire]) {
        await admin.send('post', path, { csrf: false }).expect(403);
        await staff.send('post', path).expect(403);
      }
      await admin
        .send('post', retire)
        .set('Idempotency-Key', randomUUID())
        .send({ reason: 'Fixture retirement' })
        .expect(409);
      const replacement = await admin
        .send('post', replace)
        .set('Idempotency-Key', randomUUID())
        .send({ ...input, amount: '30' })
        .expect(200);
      expect(replacement.body.data).toMatchObject({
        retiredRateId: id,
        newRate: { amount: '30.0000' },
      });
      await audit('PRICE_RATE_REPLACED', id, replacement);
    }

    it('completes first-Admin bootstrap and invited Staff ceremonies with persisted authorization and Audit', async () => {
      const reservation = await fixture.reserve();
      const id = reservation.id;
      expect(reservation.generation).toBe('1');
      expect(
        await audit('BOOTSTRAP_OPENED', id, undefined, { status: 'OPEN' }),
      ).toMatchObject({
        actorRef: 'fixture:bootstrap',
        operationId: expect.any(String),
      });
      expect(await fixture.work()).toBe(1);
      const provision = await db
        .getRepository(IdentityProviderOperationEntity)
        .findOneByOrFail({ onboardingId: id, kind: 'PROVISION_STAFF' });
      await providerOutcome(provision);

      const admin = await enrollAccount(
        { ...reservation, role: RoleCode.ADMIN },
        true,
      );
      const adminSession = await signIn(admin);
      const area = await db
        .getRepository(Area)
        .findOneOrFail({ where: {}, order: { id: 'ASC' } });
      const warehouse = await db.getRepository(WarehouseEntity).save({
        areaId: area.id,
        code: 'BROWSER_FIXTURE',
        name: 'Browser Fixture',
        addressLine: 'Fixture address',
        latitude: '33.50',
        longitude: '36.30',
        isStaffAssignmentEligible: true,
      });
      const invitation = {
        email: 'invited-staff@example.test',
        phone: '+963941234891',
        role: RoleCode.OPERATIONS,
        warehouseId: warehouse.id,
      };
      const customerRole = await db
        .getRepository(RoleEntity)
        .findOneByOrFail({ code: RoleCode.CUSTOMER });
      const customerSubject = 'auth0|fixture-customer';
      const customer = await db.getRepository(UserEntity).save({
        auth0Id: customerSubject,
        email: 'customer@example.test',
        phone: '+963941234892',
        firstName: 'Fixture',
        lastName: 'Customer',
        roleId: customerRole.id,
        status: UserStatus.ACTIVE,
      });
      const bearer = 'Bearer ' + (await fixture.customerToken(customerSubject));
      await http
        .get('/v1/me')
        .set('Authorization', bearer)
        .expect(200)
        .expect(({ body }) => expect(body.id).toBe(customer.id));
      await adminSession.browser
        .send('get', '/v1/me')
        .set('Authorization', bearer)
        .expect(400);
      await http
        .post(invitations)
        .set('Authorization', bearer)
        .send(invitation)
        .expect(403);
      await adminSession.browser.send('get', '/v1/me/permissions').expect(200);

      const issued = await adminSession.browser
        .send('post', invitations)
        .set('Idempotency-Key', randomUUID())
        .send(invitation)
        .expect(201);
      const invitationId = issued.body.id as string;
      await audit('STAFF_INVITATION_ISSUED', invitationId, issued);
      await adminSession.browser
        .send('get', invitations + '/' + invitationId)
        .expect(200);
      for (const kind of ['PROVISION_STAFF', 'SEND_INVITATION'] as const) {
        expect(await fixture.work()).toBe(1);
        const operation = await db
          .getRepository(IdentityProviderOperationEntity)
          .findOneByOrFail({ onboardingId: invitationId, kind });
        await providerOutcome(operation);
      }
      const delivered = fixture.mail
        .get(invitation.email)
        ?.get('Min Ila staff invitation');
      const address = new URL(delivered?.split('\n')[1] ?? '');
      expect(address.origin).toBe(portalOrigin);
      const token = new URLSearchParams(address.hash.slice(1)).get(
        'invitation',
      )!;
      const staff = await enrollAccount({
        ...invitation,
        id: invitationId,
        token,
      });
      const staffSession = await signIn(staff);
      const activeSessionContext = await staffSession.browser
        .send('get', context)
        .expect(401);
      expect(activeSessionContext.headers['set-cookie']).toBeUndefined();
      await staffSession.browser.send('get', session).expect(200);
      await staffSession.browser
        .send('get', invitations + '/' + invitationId)
        .expect(403);
      await staffSession.browser
        .send('post', invitations)
        .set('Idempotency-Key', randomUUID())
        .send(invitation)
        .expect(403);

      await exercisePricing(adminSession.browser, staffSession.browser, bearer);

      for (const invalidation of ['reissued', 'expired'] as const) {
        const fresh = await adminSession.browser
          .send('post', invitations)
          .set('Idempotency-Key', randomUUID())
          .send({
            ...invitation,
            email: `${invalidation}@example.test`,
            phone:
              invalidation === 'expired' ? '+963941234893' : '+963941234894',
          })
          .expect(201);
        const id = (fresh.body as { id: string }).id;
        const row = await db.manager.findOneByOrFail(StaffOnboardingEntity, {
          id,
        });
        const token = fixture.app
          .get(InvitationCredentials)
          .recover(
            { id, generation: row.generation },
            row.verifierKeyVersion!,
            row.verifierDigest!,
          );
        const browser = freshBrowser();
        await browser.open();
        const accepted = await browser
          .send('post', onboarding + '/accept')
          .send({ token })
          .expect(200);
        browser.flow(accepted, 'PROVIDER_PENDING');
        const stale = browser.credential;
        if (invalidation === 'reissued') {
          await adminSession.browser
            .send('post', `${invitations}/${id}/reissue`)
            .set('Idempotency-Key', randomUUID())
            .send({ reason: 'OPERATIONS' })
            .expect(200);
          await browser.open();
        } else {
          const clock = vi
            .spyOn(staffTransactionClock, 'staffDatabaseTime')
            .mockResolvedValueOnce(row.expiresAt);
          try {
            await browser.open();
          } finally {
            clock.mockRestore();
          }
        }
        expect(browser.credential).not.toBe(stale);
        await browser
          .send('post', onboarding + '/accept')
          .send({ token })
          .expect(401);
      }

      const replay = await openOperationalAttempt(staff.subject);
      const replayChallenge = await replay
        .send('post', totp + '/challenge')
        .expect(200);
      const replayDenied = await replay
        .send('post', totp + '/verify')
        .send({
          challengeId: replayChallenge.body.challengeId,
          code: staffSession.code,
        })
        .expect(409);
      expect(replayDenied.body.error.code).toBe('MFA_REPLAY');
      expect(replayDenied.headers['set-cookie']).toBeUndefined();
      await audit('STAFF_TOTP_REPLAY_DENIED', staff.userId, replayDenied);

      await continueThenLogout(staffSession);
      await continueThenLogout(adminSession);
      await adminSession.browser.send('get', priceRates).expect(401);

      const stale = await openOperationalAttempt(staff.subject);
      const staleChallenge = await stale
        .send('post', totp + '/challenge')
        .expect(200);
      await db.getRepository(AuthAccountSecurityEntity).update(
        { userId: staff.userId },
        {
          securityGeneration: '2',
          updatedAt: () => 'clock_timestamp()',
        },
      );
      const freshCode = await generate({ secret: staff.secret });
      const staleDenied = await stale
        .send('post', totp + '/verify')
        .send({ challengeId: staleChallenge.body.challengeId, code: freshCode })
        .expect(401);
      expect(staleDenied.headers['set-cookie']).toBeUndefined();
      expect(
        await db
          .getRepository(AuthSessionEntity)
          .countBy({ userId: staff.userId }),
      ).toBe(1);

      const expired = freshBrowser();
      await expired.open();
      const expires = fixture.authorize(
        await beginLogin(expired, 'HOME'),
        staff.subject,
      );
      const flowId = expired
        .credential!.slice(staffFlowCookie.length + 1)
        .split('.')[0];
      const redis = fixture.app.get(RedisService).getClient();
      const flowKey = 'min-ila:staff:flow:v1:' + flowId;
      expect(await redis.pexpireat(flowKey, Date.now() - 1)).toBe(1);
      await expired.send('get', callback).query(expires).expect(401);
      expect(fixture.exchanged).not.toContain(expires.code);
      await expired.open();
      expect(expired.credential).not.toContain(flowId);
    }, 60_000);
  },
);
