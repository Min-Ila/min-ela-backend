import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { Server } from 'node:http';
import { ForbiddenException } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { getDataSourceToken } from '@nestjs/typeorm';
import request, { type Response as TestResponse } from 'supertest';
import type { DataSource } from 'typeorm';
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import {
  AuditLogEntity,
  WorkflowActorType,
} from '../../project/src/audit/audit-log.entity.js';
import { toAuditDetails } from '../../project/src/audit/audit-read-projections.js';
import { AuditService } from '../../project/src/audit/audit.service.js';
import { AccountAccessService } from '../../project/src/auth/account-access.service.js';
import { StaffSessionRevalidator } from '../../project/src/auth/staff-session-revalidator.js';
import { StaffSessions } from '../../project/src/auth/staff-sessions.js';
import type { JwtIdentity } from '../../project/src/auth/jwt-identity.interface.js';
import { JwtVerificationService } from '../../project/src/auth/jwt-verification.service.js';
import type { Auth0User } from '../../project/src/auth0/auth0-user.interface.js';
import { Auth0Service } from '../../project/src/auth0/auth0.service.js';
import { BusinessException } from '../../project/src/common/exceptions/business.exception.js';
import { configureApp } from '../../project/src/config/configure-app.js';
import { seedServices } from '../../project/src/database/seeds/services.seed.js';
import { DeliveryZone } from '../../project/src/geography/entities/delivery-zone.entity.js';
import { AreasService } from '../../project/src/geography/services/areas.service.js';
import { IdempotencyKeyEntity } from '../../project/src/idempotency/idempotency-key.entity.js';
import { Service } from '../../project/src/catalog/entities/service.entity.js';
import { QuoteLineEntity } from '../../project/src/quotes/entities/quote-line.entity.js';
import { QuoteEntity } from '../../project/src/quotes/entities/quote.entity.js';
import {
  QuoteLineSource,
  QuoteLineType,
  QuoteStatus,
  QuoteType,
} from '../../project/src/quotes/quote.enums.js';
import { OrderEntity } from '../../project/src/orders/entities/order.entity.js';
import { OrderStatus } from '../../project/src/orders/enums/order-status.enum.js';
import { OtpService } from '../../project/src/otp/otp.service.js';
import { RedisService } from '../../project/src/redis/redis.service.js';
import { PermissionScope } from '../../project/src/roles/permission-scope.enum.js';
import { RoleCode } from '../../project/src/roles/role-code.enum.js';
import { RoleEntity } from '../../project/src/roles/role.entity.js';
import { RolesService } from '../../project/src/roles/roles.service.js';
import { SMS_PROVIDER } from '../../project/src/sms/sms.constants.js';
import { UserEntity } from '../../project/src/users/user.entity.js';
import { UserStatus } from '../../project/src/users/user-status.enum.js';
import { adminStaffAdmission } from '../support/admin-customer-fixtures.js';
import { migrateTestDatabase } from '../support/postgres.js';

describe.skipIf(process.env.POSTGRES_TEST_PORT === undefined)(
  'Customer IAM (PostgreSQL and Redis HTTP e2e)',
  () => {
    let app: NestExpressApplication<Server>;
    let db: DataSource;
    let redis: RedisService;
    const secret = randomBytes(32);
    const staffAdmission = adminStaffAdmission();
    const identities = new Map<string, JwtIdentity>();
    const profiles = new Map<string, Auth0User>();
    const sms = new Map<string, string>();
    let sequence = 0;
    const provider = {
      findUserById: vi.fn(async (id: string) => profiles.get(id) ?? null),
    };
    const names = { firstName: 'Samer', lastName: 'Ali' };

    function otpTag(...values: string[]) {
      return createHmac('sha256', secret)
        .update(JSON.stringify(values))
        .digest('hex');
    }
    const otpPrefix = `min-ela:otp:registration:v1:${otpTag('namespace')}`;

    beforeAll(async () => {
      const redisUrl = new URL(
        process.env.OTP_TEST_REDIS_URL ?? 'redis://127.0.0.1:6379/15',
      );
      if (
        redisUrl.protocol !== 'redis:' ||
        !['127.0.0.1', '[::1]'].includes(redisUrl.hostname) ||
        redisUrl.pathname !== '/15'
      ) {
        throw new Error('Tests require loopback Redis on database 15');
      }
      ({ db } = await migrateTestDatabase('min_ela_iam_test'));
      const config = {
        NODE_ENV: 'test',
        DB_HOST: '127.0.0.1',
        DB_PORT: String(process.env.POSTGRES_TEST_PORT),
        DB_USERNAME: 'min_ela_test',
        DB_PASSWORD: 'unused-by-overridden-data-source',
        DB_DATABASE: 'min_ela_iam_test',
        REDIS_URL: redisUrl.href,
        AUTH0_DOMAIN: 'fixture.example',
        AUTH0_AUDIENCE: 'https://api.fixture.example',
        AUTH0_ALLOWED_CLIENT_IDS: 'customer-app,other-customer-app,staff-app',
        AUTH0_CUSTOMER_CLIENT_IDS: 'customer-app,other-customer-app',
        AUTH0_CUSTOMER_CONNECTIONS:
          'customer-connection,google-oauth2,apple,other-customer-connection',
        AUTH0_CUSTOMER_CLIENT_CONNECTIONS: JSON.stringify({
          'customer-app': ['customer-connection', 'google-oauth2', 'apple'],
          'other-customer-app': ['other-customer-connection'],
        }),
        AUTH0_STAFF_CLIENT_IDS: 'staff-app',
        AUTH0_STAFF_CONNECTIONS: 'staff-connection',
        AUTH0_ACCESS_CLAIM_NAMESPACE: 'https://fixture.example/claims',
        AUTH0_RECENT_AUTHENTICATION_ENABLED: 'true',
        SOCIAL_CONTACT_STEP_UP_ENABLED: 'true',
        GOOGLE_EMAIL_SYNC_ENABLED: 'true',
        AUTH0_MANAGEMENT_CLIENT_ID: 'fixture-management',
        AUTH0_MANAGEMENT_CLIENT_SECRET: 'fixture',
        AUTH0_MANAGEMENT_AUDIENCE: 'https://fixture.example/api/v2/',
        OTP_HMAC_SECRET: secret.toString('hex'),
        MSGPLUS_API_KEY: 'fixture',
        MSGPLUS_BASE_URL: 'https://sms.msgplus.tech/api/v1',
        MSGPLUS_SENDER_NAME: 'fixture',
        MSGPLUS_TEMPLATE_ID: '3',
        TRUSTED_PROXY_ADDRESSES: '127.0.0.0/8,::1/128',
        SWAGGER_ENABLED: 'true',
      };
      for (const [key, value] of Object.entries(config)) vi.stubEnv(key, value);

      const { AppModule } = await import('../../project/src/app.module.js');
      const module = await Test.createTestingModule({ imports: [AppModule] })
        .overrideProvider(AccountAccessService)
        .useFactory(staffAdmission.provider)
        .overrideProvider(getDataSourceToken())
        .useValue(db)
        .overrideProvider(JwtVerificationService)
        .useValue({
          verifyAccessToken(token: string) {
            const identity = identities.get(token);
            if (!identity)
              throw new BusinessException(
                'AUTH_REQUIRED',
                'Authentication is required',
                401,
              );
            return Promise.resolve(identity);
          },
        })
        .overrideProvider(Auth0Service)
        .useValue(provider)
        .overrideProvider(SMS_PROVIDER)
        .useValue({
          sendOtp(phone: string, code: string) {
            sms.set(phone, code);
            return Promise.resolve({ messageId: 'fixture' });
          },
        })
        .compile();
      app = module.createNestApplication<NestExpressApplication<Server>>({
        logger: false,
      });
      configureApp(app);
      await app.init();
      redis = app.get(RedisService);
    }, 20_000);

    afterEach(() => {
      vi.restoreAllMocks();
    });

    afterAll(async () => {
      try {
        if (redis?.getClient().status === 'ready') {
          const client = redis.getClient();
          const keys: string[] = [];
          let cursor = '0';
          do {
            const [next, batch] = await client.scan(
              cursor,
              'MATCH',
              `${otpPrefix}:*`,
            );
            cursor = next;
            keys.push(...batch);
          } while (cursor !== '0');
          if (keys.length) await client.del(...keys);
          for await (const key of client.scanStream({
            match: `min-ela:contacts:operation:v1:${otpTag('contact-operations')}:*`,
          })) {
            const batch = key as string[];
            if (batch.length) await client.del(...batch);
          }
        }
      } finally {
        try {
          await app?.close();
          if (db?.isInitialized) await db.destroy();
        } finally {
          vi.unstubAllEnvs();
        }
      }
    });

    function actor(providerName = 'auth0', connection = 'customer-connection') {
      sequence += 1;
      const token = randomUUID();
      const auth0Id = `${providerName}|${token}`;
      const email = `customer-${token}@example.test`;
      const phone = `+9639${40000000 + sequence}`;
      const now = Math.floor(Date.now() / 1000);
      const identity: JwtIdentity = {
        auth0Id,
        clientId: 'customer-app',
        connection,
        issuedAt: now,
        expiresAt: now + 900,
        tokenBinding: createHash('sha256').update(token).digest('hex'),
      };
      const profile: Auth0User = {
        auth0Id,
        email: email.toUpperCase(),
        emailVerified: true,
        firstName: null,
        lastName: null,
        name: null,
        picture: null,
        blocked: false,
        identities: [
          {
            provider: providerName,
            userId: token,
            connection,
          },
        ],
      };
      identities.set(token, identity);
      profiles.set(auth0Id, profile);
      return {
        auth0Id,
        email,
        phone,
        identity,
        profile,
        headers: {
          Authorization: `Bearer ${token}`,
          'X-Forwarded-For': `198.51.100.${sequence}`,
        },
      };
    }
    type Actor = ReturnType<typeof actor>;
    function staffApplication(user: Actor) {
      user.identity.clientId = 'staff-app';
      user.identity.connection = 'staff-connection';
    }
    const http = () => request(app.getHttpServer());
    const users = () => db.getRepository(UserEntity);
    const audits = () => db.getRepository(AuditLogEntity);

    function controlledStaffMe(userId: string) {
      const sessions = app.get(StaffSessions);
      const sessionId = randomUUID();
      const Cookie = `__Host-staff_session=${sessionId}`;
      vi.spyOn(sessions, 'isReleased').mockReturnValue(true);
      vi.spyOn(sessions, 'resolve').mockImplementation(async (req) => {
        const account = await users().findOneOrFail({
          where: { id: userId },
          relations: { role: true },
        });
        if (
          req.headers.cookie !== Cookie ||
          account.status !== UserStatus.ACTIVE
        )
          throw new ForbiddenException();
        return { kind: 'staff-session', sessionId, account };
      });
      return { Cookie };
    }

    function failNextUserAuditForeignKey() {
      const audit = app.get(AuditService);
      const append = audit.append.bind(audit);
      const missingUserId = randomUUID();
      const failures = vi.fn();
      vi.spyOn(audit, 'append').mockImplementationOnce(
        async (manager, event) => {
          if (
            event.action === 'BOOTSTRAP_OPENED' ||
            event.action === 'PROVIDER_OPERATION_OUTCOME' ||
            event.action === 'STAFF_REACTIVATED' ||
            event.action === 'ADMIN_RECOVERY_APPROVED' ||
            event.action === 'ADMIN_RECOVERY_EXECUTED' ||
            event.action === 'ACCOUNT_ELIGIBILITY_LOST'
          )
            throw new Error('Expected a USER audit fixture');
          if (event.entityType !== 'user') {
            throw new Error('Expected user-target Audit event');
          }
          try {
            await append(manager, {
              ...event,
              entityId: missingUserId,
              principal: {
                type: WorkflowActorType.USER,
                actorId: missingUserId,
              },
            });
          } catch (error) {
            failures(error);
            throw error;
          }
        },
      );
      return failures;
    }
    const records = () => db.getRepository(IdempotencyKeyEntity);
    const post = (path: string, user: Actor) =>
      http().post(`/v1/auth/${path}`).set(user.headers);
    const provision = (
      user: Actor,
      key: string = randomUUID(),
      fields: object = {},
    ) =>
      post('provision', user)
        .set('Idempotency-Key', key)
        .send({ ...names, phone: user.phone, ...fields });
    const getMe = (user: Actor) => http().get('/v1/me').set(user.headers);
    async function verifyPhone(user: Actor) {
      await post('phone/send-otp', user)
        .send({ phone: '0' + user.phone.slice(4) })
        .expect(200);
      const code = sms.get(user.phone);
      if (!code) throw new Error('Expected fake SMS to be sent');
      await post('phone/verify-otp', user)
        .send({ phone: user.phone, code })
        .expect(200, { status: 'verified' });
    }
    async function insertAccount(
      user: Actor,
      roleCode = RoleCode.CUSTOMER,
      status = UserStatus.ACTIVE,
    ) {
      const role = await db
        .getRepository(RoleEntity)
        .findOneByOrFail({ code: roleCode });
      const { auth0Id, email, phone } = user;
      await users().insert({
        auth0Id,
        email,
        phone,
        ...names,
        roleId: role.id,
        status,
      });
      return users().findOneByOrFail({ auth0Id });
    }
    async function effects() {
      return {
        users: await users().count(),
        audits: await audits().count(),
        requests: await records().countBy({ scope: 'customer.provision' }),
        proofs: await records().countBy({
          scope: 'internal.otp.registration.consume',
        }),
      };
    }
    async function expireClaim(user: Actor) {
      const client = redis.getClient();
      const key = `${otpPrefix}:claim:${otpTag('subject', user.auth0Id)}`;
      expect(await client.pexpire(key, 1)).toBe(1);
      await vi.waitFor(async () => expect(await client.exists(key)).toBe(0), {
        interval: 5,
      });
    }

    it('runs the full registration, returns the safe snapshot, and replays the normalized request', async () => {
      const user = actor();
      user.profile.emailVerified = false;
      await post('registration-status', user).expect(200, {
        status: 'EMAIL_VERIFICATION_REQUIRED',
      });
      await post('phone/send-otp', user)
        .send({ phone: user.phone })
        .expect(403);
      await post('phone/verify-otp', user)
        .send({ phone: user.phone, code: '000000' })
        .expect(403);

      user.profile.emailVerified = true;
      await post('registration-status', user)
        .send({ phone: user.phone })
        .expect(200, { status: 'PHONE_VERIFICATION_REQUIRED' });
      await provision(user).expect(403);
      await verifyPhone(user);
      await post('registration-status', user)
        .send({ phone: user.phone })
        .expect(200, { status: 'READY_TO_PROVISION' });
      await getMe(user).expect(403);
      expect(await users().existsBy({ auth0Id: user.auth0Id })).toBe(false);

      const before = await effects();
      const key = randomUUID();
      const [created, concurrentReplay] = await Promise.all([
        provision(user, key).expect(201),
        provision(user, key, {
          firstName: '  Samer ',
          phone: '0' + user.phone.slice(4),
        }).expect(201),
      ]);
      expect(concurrentReplay.body).toEqual(created.body);
      const account = await users().findOneByOrFail({ auth0Id: user.auth0Id });
      expect(created.body).toEqual({
        id: account.id,
        ...names,
        email: user.email,
        phone: user.phone,
        role: {
          id: account.roleId,
          code: RoleCode.CUSTOMER,
          name: expect.any(String),
        },
        status: UserStatus.ACTIVE,
      });
      expect(await effects()).toEqual({
        users: before.users + 1,
        audits: before.audits + 1,
        requests: before.requests + 1,
        proofs: before.proofs + 1,
      });
      const [event] = await audits().findBy({ entityId: account.id });
      expect(event).toMatchObject({
        action: 'USER_CREATED',
        eventCategory: 'SECURITY',
        eventVersion: 1,
        actorId: account.id,
        actorType: 'USER',
        afterValue: { role: RoleCode.CUSTOMER, status: UserStatus.ACTIVE },
      });
      expect([
        created.headers['x-request-id'],
        concurrentReplay.headers['x-request-id'],
      ]).toContain(event.requestId);
      await provision(user, key, { lastName: 'Different' }).expect(409);
      await post('registration-status', user).expect(200, {
        status: 'COMPLETED',
      });

      await getMe(user).expect(200, created.body);
      await http()
        .patch('/v1/me')
        .set(user.headers)
        .send({ firstName: ' Majd ' })
        .expect(200);
      await provision(user, key).expect(201, created.body);
      await users().update(account.id, { status: UserStatus.SUSPENDED });
      await getMe(user).expect(403);
      await provision(user, key).expect(403);
    });

    it('rejects staff application, unsafe provider identities and blocked accounts before SMS', async () => {
      const user = actor();
      const [customerIdentity] = user.profile.identities!;
      user.identity.clientId = 'staff-app';
      const send = () =>
        post('phone/send-otp', user).send({ phone: user.phone });
      const profileCalls = provider.findUserById.mock.calls.length;
      await send().expect(403);
      expect(provider.findUserById).toHaveBeenCalledTimes(profileCalls);
      user.identity.clientId = 'customer-app';
      for (const providerIdentities of [
        undefined,
        [{ ...customerIdentity, connection: 'staff-connection' }],
        [{ ...customerIdentity, userId: 'unrelated' }],
        [
          customerIdentity,
          { ...customerIdentity, connection: 'staff-connection' },
        ],
        [customerIdentity, { ...customerIdentity, userId: 'second-customer' }],
      ]) {
        user.profile.identities = providerIdentities;
        await send().expect(403);
      }
      user.profile.identities = [customerIdentity];
      user.profile.blocked = true;
      await send().expect(403);
      user.profile.blocked = false;
      provider.findUserById.mockRejectedValueOnce(
        new BusinessException('AUTH0_SERVICE_UNAVAILABLE', 'unavailable', 503),
      );
      await send().expect(503);
      expect(sms.has(user.phone)).toBe(false);
    });

    it.each([undefined, '', 'not-allowed', 'other-customer-connection'])(
      'fails closed across registration and account routes for connection %s',
      async (connection) => {
        const user = actor();
        await insertAccount(user);
        user.identity.connection = connection;
        const profileCalls = provider.findUserById.mock.calls.length;
        const before = await effects();
        await post('registration-status', user).expect(403);
        await post('phone/send-otp', user)
          .send({ phone: user.phone })
          .expect(403);
        await post('phone/verify-otp', user)
          .send({ phone: user.phone, code: '000000' })
          .expect(403);
        await provision(user).expect(403);
        await getMe(user).expect(403);
        await contact('contacts/sync', user).expect(403);
        expect(provider.findUserById).toHaveBeenCalledTimes(profileCalls);
        expect(sms.has(user.phone)).toBe(false);
        expect(await effects()).toEqual(before);
      },
    );

    it('requires the fresh provider connection to match even when both names are allowed for that client', async () => {
      const user = actor();
      await insertAccount(user);
      user.identity.connection = 'apple';
      await post('registration-status', user).expect(403);
      await contact('contacts/sync', user).expect(403);
    });

    it.each(['google-oauth2', 'apple'])(
      'allows ordinary %s customer access without password evidence',
      async (connection) => {
        const user = actor(connection, connection);
        await post('registration-status', user).expect(200, {
          status: 'PHONE_VERIFICATION_REQUIRED',
        });
        await insertAccount(user);
        await getMe(user).expect(200);
        await contact('contacts/sync', user).expect(200, {
          status: 'unchanged',
        });
        expect(sms.has(user.phone)).toBe(false);
      },
    );

    it.each([
      [RoleCode.OPERATIONS, UserStatus.ACTIVE],
      [RoleCode.ADMIN, UserStatus.ACTIVE],
      [RoleCode.CUSTOMER, UserStatus.SUSPENDED],
      [RoleCode.CUSTOMER, UserStatus.DEACTIVATED],
    ])(
      'rejects registration for existing %s / %s accounts',
      async (role, status) => {
        const user = actor();
        await insertAccount(user, role, status);
        await post('registration-status', user).expect(403);
        await post('phone/send-otp', user)
          .send({ phone: user.phone })
          .expect(403);
        await provision(user).expect(403);
        expect(sms.has(user.phone)).toBe(false);
      },
    );

    it('validates OTP inputs, identity and phone binding, and forbids caller-owned account fields', async () => {
      const user = actor();
      const other = actor();
      await post('phone/send-otp', user)
        .send({ phone: user.phone })
        .expect(200);
      const code = sms.get(user.phone)!;
      await post('phone/verify-otp', user)
        .send({ phone: user.phone, code: 123456 })
        .expect(400);
      await post('phone/verify-otp', other)
        .send({ phone: user.phone, code })
        .expect(400);
      await post('phone/verify-otp', user)
        .send({ phone: other.phone, code })
        .expect(400);
      await post('phone/verify-otp', user)
        .send({
          phone: user.phone,
          code: code === '000000' ? '000001' : '000000',
        })
        .expect(400);
      await post('phone/verify-otp', user)
        .send({ phone: user.phone, code })
        .expect(200);
      await provision(user, randomUUID(), { phone: other.phone }).expect(403);
      await provision(other, randomUUID(), { phone: user.phone }).expect(403);
      await provision(user, randomUUID(), {
        auth0Id: other.auth0Id,
        role: 'ADMIN',
        status: 'ACTIVE',
      }).expect(400);
      await provision(user, 'a,b').expect(400);
      await post('provision', user)
        .send({ ...names, phone: user.phone })
        .expect(400);
      expect(await users().existsBy({ auth0Id: user.auth0Id })).toBe(false);
    });

    it.each(['email', 'phone'] as const)(
      'rolls back provisioning for a concurrent duplicate %s',
      async (field) => {
        const user = actor();
        await verifyPhone(user);
        const winner = actor();
        winner[field] = user[field];
        await insertAccount(winner);
        const before = await effects();
        await provision(user).expect(409, {
          error: {
            code: 'REGISTRATION_CONFLICT',
            message: 'An account cannot be registered with these details',
            details: [],
          },
        });
        expect(await effects()).toEqual(before);
      },
    );

    it('rolls back every write after a real audit foreign-key failure and can retry immediately', async () => {
      const user = actor();
      await verifyPhone(user);
      const before = await effects();
      const failures = failNextUserAuditForeignKey();
      const key = randomUUID();
      await provision(user, key).expect(500);
      expect(failures).toHaveBeenCalledWith(
        expect.objectContaining({
          code: '23503',
          constraint: 'FK_audit_actor',
        }),
      );
      expect(await effects()).toEqual(before);
      await provision(user, key).expect(201);
    });

    it('allows different actors to use the same key without sharing successful results', async () => {
      const first = actor();
      const second = actor();
      const key = randomUUID();
      await verifyPhone(first);
      const created = await provision(first, key).expect(201);
      await provision(second, key).expect(403);
      await verifyPhone(second);
      const other = await provision(second, key).expect(201);
      expect(other.body).not.toEqual(created.body);
      expect(await users().countBy({ auth0Id: second.auth0Id })).toBe(1);
    });

    it('accepts only one of two concurrent requests with different keys for one proof', async () => {
      const user = actor();
      await verifyPhone(user);
      const before = await effects();
      const responses = await Promise.all([provision(user), provision(user)]);
      expect(
        responses.map(({ status }) => status).sort((a, b) => a - b),
      ).toEqual([201, 409]);
      expect(await effects()).toEqual({
        users: before.users + 1,
        audits: before.audits + 1,
        requests: before.requests + 1,
        proofs: before.proofs + 1,
      });
    });

    it('rolls back a stale claim during SQL work and preserves a newer Redis claim', async () => {
      const user = actor();
      await verifyPhone(user);
      const before = await effects();
      const otp = app.get(OtpService);
      const assert = otp.assertRegistrationPhoneClaim.bind(otp);
      const nextAttempt = randomUUID();
      let nextClaim:
        Awaited<ReturnType<OtpService['claimRegistrationPhone']>> | undefined;
      vi.spyOn(otp, 'assertRegistrationPhoneClaim').mockImplementationOnce(
        async (...args) => {
          await expireClaim(user);
          nextClaim = await otp.claimRegistrationPhone(
            user.auth0Id,
            user.phone,
            nextAttempt,
          );
          await assert(...args);
        },
      );

      await provision(user).expect(403);
      expect(await effects()).toEqual(before);
      if (!nextClaim) throw new Error('No replacement claim');
      await assert(user.auth0Id, user.phone, nextAttempt, nextClaim);
      await otp.finishRegistrationPhoneClaim(
        user.auth0Id,
        user.phone,
        nextAttempt,
        nextClaim,
        'release',
      );
      await provision(user).expect(201);
    });

    it('recovers a committed result when the COMMIT acknowledgement and Redis cleanup both fail', async () => {
      const user = actor();
      await verifyPhone(user);
      const before = await effects();
      const create = db.createQueryRunner.bind(db);
      vi.spyOn(db, 'createQueryRunner').mockImplementationOnce((mode) => {
        const runner = create(mode);
        const commit = runner.commitTransaction.bind(runner);
        vi.spyOn(runner, 'commitTransaction').mockImplementationOnce(
          async () => {
            await commit();
            throw new Error('Simulated lost COMMIT acknowledgement');
          },
        );
        return runner;
      });
      const otp = app.get(OtpService);
      const cleanup = vi
        .spyOn(otp, 'finishRegistrationPhoneClaim')
        .mockRejectedValueOnce(new Error('Redis unavailable'));
      const key = randomUUID();
      const result = await provision(user, key).expect(201);
      expect(cleanup).toHaveBeenCalledExactlyOnceWith(
        user.auth0Id,
        user.phone,
        expect.any(String),
        expect.any(Object),
        'consume',
      );
      await provision(user, key).expect(201, result.body);
      await provision(user).expect(409);
      expect(await effects()).toEqual({
        users: before.users + 1,
        audits: before.audits + 1,
        requests: before.requests + 1,
        proofs: before.proofs + 1,
      });
    });

    it('commits an authorized operation when the lease expires after the final checkpoint', async () => {
      const user = actor();
      await verifyPhone(user);
      const create = db.createQueryRunner.bind(db);
      vi.spyOn(db, 'createQueryRunner').mockImplementationOnce((mode) => {
        const runner = create(mode);
        const commit = runner.commitTransaction.bind(runner);
        vi.spyOn(runner, 'commitTransaction').mockImplementationOnce(
          async () => {
            await expireClaim(user);
            await commit();
          },
        );
        return runner;
      });
      const key = randomUUID();
      const result = await provision(user, key).expect(201);
      await provision(user, key).expect(201, result.body);
      await provision(user).expect(409);
    });

    it('keeps the claim when a COMMIT failure has no durable outcome to recover', async () => {
      const user = actor();
      await verifyPhone(user);
      const before = await effects();
      const create = db.createQueryRunner.bind(db);
      vi.spyOn(db, 'createQueryRunner').mockImplementationOnce((mode) => {
        const runner = create(mode);
        vi.spyOn(runner, 'commitTransaction').mockRejectedValueOnce(
          new Error('Simulated unknown COMMIT'),
        );
        return runner;
      });
      const finish = vi.spyOn(
        app.get(OtpService),
        'finishRegistrationPhoneClaim',
      );
      const key = randomUUID();
      await provision(user, key).expect(503, {
        error: {
          code: 'REGISTRATION_RETRY',
          message:
            'Registration is temporarily unavailable. Retry with the same Idempotency-Key',
          details: [],
        },
      });
      expect(finish).not.toHaveBeenCalled();
      expect(await effects()).toEqual(before);
      await provision(user, key).expect(409);
      await expireClaim(user);
      await provision(user, key).expect(201);
    });

    it.each(Object.values(RoleCode))(
      'exposes only the current %s account and its actual grants',
      async (role) => {
        const user = actor();
        const account = await insertAccount(user, role);
        let headers: Record<string, string> = user.headers;
        if (role !== RoleCode.CUSTOMER) {
          staffApplication(user);
          await getMe(user).expect(403);
          headers = controlledStaffMe(account.id);
        }
        await http()
          .get('/v1/me')
          .set(headers)
          .expect(200)
          .expect(({ body }) => {
            expect(body).toMatchObject({
              id: account.id,
              role: { code: role },
            });
            expect(body).not.toHaveProperty('auth0Id');
          });
        await http()
          .get('/v1/me/permissions')
          .set(headers)
          .expect(200)
          .expect(({ body }) => {
            expect(body).toContainEqual({
              permissionCode: 'account.permissions.read',
              scope: PermissionScope.OWN,
            });
            const financialGrant = {
              permissionCode: 'refunds.complete',
              scope: PermissionScope.ALL,
            };
            if (role === RoleCode.ADMIN)
              expect(body).toContainEqual(financialGrant);
            else expect(body).not.toContainEqual(financialGrant);
          });
      },
    );

    it('confines changes to the authenticated account and audits only actual changes', async () => {
      const user = actor();
      const other = actor();
      const account = await insertAccount(user);
      const otherAccount = await insertAccount(other, RoleCode.ADMIN);
      const patch = (body: object) =>
        http().patch('/v1/me').set(user.headers).send(body);
      await patch({
        id: otherAccount.id,
        email: 'test@example.test',
        roleId: otherAccount.roleId,
      }).expect(400);
      await patch({ firstName: null }).expect(400);
      await patch([{ firstName: 'Unexpected array' }]).expect(400);
      await patch([]).expect(400);
      await patch({ firstName: '   ' }).expect(400);
      await patch({ firstName: names.firstName }).expect(200);
      expect(await audits().countBy({ entityId: account.id })).toBe(0);
      const response = await patch({ firstName: 'Updated' }).expect(200);
      expect(await users().findOneBy({ id: otherAccount.id })).toMatchObject(
        names,
      );
      expect(await audits().findBy({ entityId: account.id })).toEqual([
        expect.objectContaining({
          actorId: account.id,
          action: 'USER_PROFILE_UPDATED',
          eventCategory: 'BUSINESS',
          eventVersion: 1,
          requestId: response.headers['x-request-id'],
          beforeValue: null,
          afterValue: { changedFields: ['firstName'] },
        }),
      ]);

      failNextUserAuditForeignKey();
      await patch({ lastName: 'Failed' }).expect(500);
      expect(await users().findOneBy({ id: account.id })).toMatchObject({
        firstName: 'Updated',
        lastName: names.lastName,
      });
      expect(await audits().countBy({ entityId: account.id })).toBe(1);

      await users().update(account.id, { roleId: otherAccount.roleId });
      await getMe(user).expect(403);
      staffApplication(user);
      await getMe(user).expect(403);
      const staffHeaders = controlledStaffMe(account.id);
      await http()
        .get('/v1/me/permissions')
        .set(staffHeaders)
        .expect(200)
        .expect(({ body }) => {
          expect(body).toContainEqual({
            permissionCode: 'refunds.complete',
            scope: PermissionScope.ALL,
          });
        });
      await users().update(account.id, { status: UserStatus.DEACTIVATED });
      await http()
        .patch('/v1/me')
        .set(staffHeaders)
        .send({ firstName: 'Denied' })
        .expect(403);
    });

    const contact = (path: string, user: Actor) =>
      http().post(`/v1/me/${path}`).set(user.headers);

    const startPhone = (user: Actor, newPhone: string) =>
      contact('phone/current/send-otp', user).send({ newPhone });

    const confirmPhone = (
      user: Actor,
      operationId: string,
      key = randomUUID(),
    ) =>
      contact('phone/change', user)
        .set('Idempotency-Key', key)
        .send({ operationId });

    function reauthenticate(user: Actor, age = 0) {
      user.identity.recentAuthentication = {
        authenticatedAt: Math.floor(Date.now() / 1000) - age,
        connection: 'customer-connection',
        tokenBinding: randomUUID(),
      };
    }

    async function currentPhoneProof(user: Actor, newPhone: string) {
      const result = await startPhone(user, newPhone).expect(200);
      const { operationId } = result.body as { operationId: string };
      await contact('phone/current/verify-otp', user)
        .send({
          operationId,
          code: sms.get(user.phone),
        })
        .expect(200, { status: 'verified' });
      return operationId;
    }

    async function endSubjectCooldown(user: Actor) {
      await redis
        .getClient()
        .del(
          `${otpPrefix}:cooldown:subject:${otpTag('subject', user.auth0Id)}`,
        );
    }

    async function bothPhoneProofs(user: Actor, newPhone: string) {
      const operationId = await currentPhoneProof(user, newPhone);
      await endSubjectCooldown(user);
      await contact('phone/send-otp', user).send({ operationId }).expect(200);
      await contact('phone/verify-otp', user)
        .send({
          operationId,
          code: sms.get(newPhone),
        })
        .expect(200, { status: 'verified' });
      return operationId;
    }

    function withNewToken(user: Actor) {
      const token = randomUUID();
      identities.set(token, {
        ...user.identity,
        tokenBinding: createHash('sha256').update(token).digest('hex'),
      });
      return {
        ...user,
        headers: { ...user.headers, Authorization: `Bearer ${token}` },
      };
    }

    const startEmail = (user: Actor) =>
      contact('contacts/email/send-otp', user);
    const confirmEmail = (
      user: Actor,
      operationId: string,
      code: string,
      key = randomUUID(),
    ) =>
      contact('contacts/sync', user)
        .set('Idempotency-Key', key)
        .send({ operationId, code });
    const newEmail = () =>
      `${randomUUID().replaceAll('-', '').slice(0, 20)}@gmail.com`;

    it.each(['google-oauth2', 'apple'])(
      'changes a %s phone only after both operation-bound proofs',
      async (connection) => {
        const user = actor(connection, connection);
        const account = await insertAccount(user);
        const phone = actor().phone;
        const { body } = await startPhone(user, phone).expect(200);
        const { operationId } = body as { operationId: string };
        expect(sms.has(user.phone)).toBe(true);
        expect(sms.has(phone)).toBe(false);
        await contact('phone/send-otp', user).send({ operationId }).expect(403);
        await confirmPhone(user, operationId).expect(403);
        const code = sms.get(user.phone)!;
        const verify = (using: Actor, candidate = code) =>
          contact('phone/current/verify-otp', using).send({
            operationId,
            code: candidate,
          });
        await verify(withNewToken(user)).expect(409);
        await verify(user, code === '000000' ? '000001' : '000000').expect(400);
        await verify(user).expect(200);
        await contact('phone/current/send-otp', user)
          .send({ operationId, newPhone: actor().phone })
          .expect(409);
        await confirmPhone(user, operationId).expect(403);
        await endSubjectCooldown(user);
        await contact('phone/send-otp', user).send({ operationId }).expect(200);
        await contact('phone/verify-otp', user)
          .send({ operationId, code: sms.get(phone) })
          .expect(200);
        await confirmPhone(withNewToken(user), operationId).expect(409);
        const key = randomUUID();
        await confirmPhone(user, operationId, key).expect(200, {
          status: 'updated',
        });
        await confirmPhone(user, operationId, key).expect(200, {
          status: 'updated',
        });
        await confirmPhone(user, operationId).expect(409);
        expect(
          await users().findOneByOrFail({ id: account.id }),
        ).toHaveProperty('phone', phone);
        expect(
          await audits().countBy({
            entityId: account.id,
            action: 'USER_PHONE_UPDATED',
          }),
        ).toBe(1);
      },
    );

    it('rejects social phone changes with an ineligible account, app, connection or expired token', async () => {
      const user = actor('google-oauth2', 'google-oauth2');
      const account = await insertAccount(user);
      const phone = actor().phone;
      user.identity.clientId = 'other-customer-app';
      await startPhone(user, phone).expect(403);
      user.identity.clientId = 'customer-app';
      delete user.identity.connection;
      await startPhone(user, phone).expect(403);
      user.identity.connection = 'apple';
      await startPhone(user, phone).expect(403);
      user.identity.connection = 'google-oauth2';
      await users().update(account.id, { status: UserStatus.SUSPENDED });
      await startPhone(user, phone).expect(403);
      await users().update(account.id, { status: UserStatus.ACTIVE });
      user.identity.expiresAt = Math.floor(Date.now() / 1000);
      await startPhone(user, phone).expect(401);
      expect(sms.has(user.phone)).toBe(false);
    });

    it('consumes one Google email proof with audit and a concurrent idempotent retry', async () => {
      const user = actor('google-oauth2', 'google-oauth2');
      const { id } = await insertAccount(user);
      await contact('contacts/sync', user).expect(200, { status: 'unchanged' });
      const email = newEmail();
      user.profile.email = email.toUpperCase();
      await contact('contacts/sync', user)
        .expect(403)
        .expect(({ body }) =>
          expect(body.error.code).toBe('PHONE_VERIFICATION_REQUIRED'),
        );
      await startEmail(user).send({ email }).expect(400);
      const { body } = await startEmail(user).expect(200);
      const { operationId } = body as { operationId: string };
      const code = sms.get(user.phone)!;
      await confirmEmail(withNewToken(user), operationId, code).expect(409);
      await confirmEmail(user, randomUUID(), code).expect(409);
      await confirmEmail(
        user,
        operationId,
        code === '000000' ? '000001' : '000000',
      ).expect(400);
      await contact('contacts/sync', user).send({ operationId }).expect(400);
      await contact('contacts/sync', user)
        .send({ operationId, code })
        .expect(400);
      const before = await effects();
      const key = randomUUID();
      await Promise.all([
        confirmEmail(user, operationId, code, key).expect(200, {
          status: 'updated',
        }),
        confirmEmail(user, operationId, code, key).expect(200, {
          status: 'updated',
        }),
      ]);
      expect(await users().findOneByOrFail({ id })).toHaveProperty(
        'email',
        email,
      );
      expect(await audits().findBy({ entityId: id })).toEqual([
        expect.objectContaining({
          action: 'USER_EMAIL_UPDATED',
          eventCategory: 'SECURITY',
          eventVersion: 1,
          beforeValue: null,
          afterValue: { changedFields: ['email'], recoveryProtectionHours: 24 },
        }),
      ]);
      expect((await effects()).proofs - before.proofs).toBe(1);
      await confirmEmail(user, operationId, code, key).expect(200, {
        status: 'updated',
      });
      await confirmEmail(user, operationId, code).expect(409);
    });

    it('keeps Apple email writes closed and requires a fresh, verified Google target', async () => {
      const apple = actor('apple', 'apple');
      await insertAccount(apple);
      apple.profile.email = newEmail();
      await startEmail(apple).expect(503);
      await contact('contacts/sync', apple).expect(503);
      expect(sms.has(apple.phone)).toBe(false);

      const user = actor('google-oauth2', 'google-oauth2');
      const { id } = await insertAccount(user);
      user.profile.email = newEmail();
      user.profile.emailVerified = false;
      await startEmail(user).expect(403);
      expect(sms.has(user.phone)).toBe(false);
      user.profile.emailVerified = true;
      const { body } = await startEmail(user).expect(200);
      const { operationId } = body as { operationId: string };
      const code = sms.get(user.phone)!;
      user.profile.emailVerified = false;
      await confirmEmail(user, operationId, code).expect(403);
      user.profile.emailVerified = true;
      provider.findUserById
        .mockResolvedValueOnce(user.profile)
        .mockResolvedValueOnce({ ...user.profile, email: newEmail() });
      await confirmEmail(user, operationId, code).expect(409);
      expect(await users().findOneByOrFail({ id })).toHaveProperty(
        'email',
        user.email,
      );
      expect(await audits().countBy({ entityId: id })).toBe(0);
    });

    it('requires trusted hosted-domain evidence for a non-Gmail Google address', async () => {
      const user = actor('google-oauth2', 'google-oauth2');
      const { id } = await insertAccount(user);
      user.profile.email = 'workspace-customer@workspace.example';
      await startEmail(user).expect(403);
      user.profile.googleHostedDomain = 'other.example';
      await startEmail(user).expect(403);
      expect(sms.has(user.phone)).toBe(false);
      user.profile.googleHostedDomain = 'workspace.example';
      const { body } = await startEmail(user).expect(200);
      const { operationId } = body as { operationId: string };
      await confirmEmail(user, operationId, sms.get(user.phone)!).expect(200);
      expect(await users().findOneByOrFail({ id })).toHaveProperty(
        'email',
        user.profile.email,
      );
    });

    it('keeps the Google email mutation atomic on uniqueness and audit failures and retries the same proof', async () => {
      const user = actor('google-oauth2', 'google-oauth2');
      const { id } = await insertAccount(user);
      const owner = actor();
      const { id: ownerId } = await insertAccount(owner);
      user.profile.email = newEmail();
      const { body } = await startEmail(user).expect(200);
      const { operationId } = body as { operationId: string };
      const code = sms.get(user.phone)!;
      const key = randomUUID();
      const before = await effects();
      await users().update(ownerId, {
        email: user.profile.email.toUpperCase(),
      });
      await confirmEmail(user, operationId, code, key).expect(409);
      await users().update(ownerId, { email: owner.email });
      failNextUserAuditForeignKey();
      await confirmEmail(user, operationId, code, key).expect(500);
      expect(await effects()).toEqual(before);
      expect(
        await records().countBy({ userId: id, scope: 'account.email.sync' }),
      ).toBe(0);
      expect(await users().findOneByOrFail({ id })).toHaveProperty(
        'email',
        user.email,
      );
      await confirmEmail(user, operationId, code, key).expect(200, {
        status: 'updated',
      });
      expect(
        await records().countBy({ userId: id, scope: 'account.email.sync' }),
      ).toBe(1);
    });

    it('fails closed across Redis, SMS, Auth0 and PostgreSQL errors during social contact operations', async () => {
      const user = actor('google-oauth2', 'google-oauth2');
      const { id } = await insertAccount(user);
      user.profile.email = newEmail();
      vi.spyOn(redis.getClient(), 'eval').mockRejectedValueOnce(
        new Error('redis unavailable'),
      );
      await startEmail(user).expect(503);
      const sender = app.get<{
        sendOtp: (
          phone: string,
          code: string,
        ) => Promise<{ messageId: string }>;
      }>(SMS_PROVIDER);
      vi.spyOn(sender, 'sendOtp').mockRejectedValueOnce(
        new Error('sms unavailable'),
      );
      await startEmail(user).expect(503);
      await endSubjectCooldown(user);
      await redis
        .getClient()
        .del(`${otpPrefix}:cooldown:phone:${otpTag('phone', user.phone)}`);
      const { body } = await startEmail(user).expect(200);
      const { operationId } = body as { operationId: string };
      const code = sms.get(user.phone)!;
      const key = randomUUID();
      provider.findUserById
        .mockResolvedValueOnce(user.profile)
        .mockRejectedValueOnce(
          new BusinessException(
            'AUTH0_SERVICE_UNAVAILABLE',
            'Unavailable',
            503,
          ),
        );
      await confirmEmail(user, operationId, code, key).expect(503);
      const transaction = db.createQueryRunner.bind(db);
      vi.spyOn(db, 'createQueryRunner').mockImplementation((mode) => {
        const runner = transaction(mode);
        const start = runner.startTransaction.bind(runner);
        vi.spyOn(runner, 'startTransaction').mockImplementation(
          async (level) => {
            if (level === 'READ COMMITTED')
              throw new Error('transaction unavailable');
            await start(level);
          },
        );
        return runner;
      });
      await confirmEmail(user, operationId, code, key).expect(500);
      expect(await users().findOneByOrFail({ id })).toHaveProperty(
        'email',
        user.email,
      );
      expect(await audits().countBy({ entityId: id })).toBe(0);
    });

    it('serves the checked-in OpenAPI contract and covers every operation in Postman', async () => {
      const { body } = await http().get('/docs-json').expect(200);
      const readHandoff = (name: string) =>
        readFile(new URL(`../../${name}`, import.meta.url), 'utf8');
      expect(body).toEqual(JSON.parse(await readHandoff('openapi.json')));
      const document = body as {
        paths: Record<string, Record<string, unknown>>;
        components: {
          schemas: Record<string, unknown>;
          securitySchemes: object;
        };
      };
      const operations = [
        ['post', '/v1/auth/registration-status'],
        ['post', '/v1/auth/phone/send-otp'],
        ['post', '/v1/auth/phone/verify-otp'],
        ['post', '/v1/auth/provision'],
        ['get', '/v1/me'],
        ['patch', '/v1/me'],
        ['get', '/v1/me/permissions'],
        ['post', '/v1/me/contacts/sync'],
        ['post', '/v1/me/contacts/email/send-otp'],
        ['post', '/v1/me/phone/current/send-otp'],
        ['post', '/v1/me/phone/current/verify-otp'],
        ['post', '/v1/me/phone/send-otp'],
        ['post', '/v1/me/phone/verify-otp'],
        ['post', '/v1/me/phone/change'],
      ] as const;
      const publicOperations = [
        'GET /v1/governorates',
        'GET /v1/governorates/{id}/areas',
        'GET /v1/health/live',
        'GET /v1/health/ready',
        'GET /v1/packages/{packageId}',
        'GET /v1/services',
        'GET /v1/services/{serviceId}',
        'GET /v1/services/{serviceId}/packages',
        'POST /v1/locations/resolve',
      ];
      const teamProtectedOperations = [
        'GET /v1/addresses',
        'GET /v1/addresses/{id}',
        'POST /v1/addresses',
        'PATCH /v1/addresses/{id}',
        'DELETE /v1/addresses/{id}',
        'GET /v1/orders',
        'POST /v1/orders',
        'GET /v1/orders/{orderId}',
        'GET /v1/orders/{orderId}/timeline',
        'PATCH /v1/orders/{orderId}',
        'DELETE /v1/orders/{orderId}',
        'POST /v1/orders/{orderId}/restart',
        'POST /v1/orders/{orderId}/recover-for-rescheduling',
        'POST /v1/orders/{orderId}/quotes',
        'GET /v1/orders/{orderId}/quotes',
        'GET /v1/orders/{orderId}/quotes/{quoteId}',
        'POST /v1/orders/{orderId}/quotes/{quoteId}/reject',
        'GET /v1/admin/areas',
        'PATCH /v1/admin/areas/delivery-zone',
        'GET /v1/admin/governorates',
        'PATCH /v1/admin/governorates/{id}/status',
        'GET /v1/admin/delivery-zones',
        'POST /v1/admin/delivery-zones',
        'PATCH /v1/admin/delivery-zones/{id}/status',
        'GET /v1/admin/services',
        'PATCH /v1/admin/services/{serviceId}',
        'GET /v1/admin/service-components',
        'PATCH /v1/admin/service-components/{componentId}',
        'GET /v1/admin/packages',
        'PATCH /v1/admin/packages/{packageId}',
        'GET /v1/admin/files/{fileId}',
        'POST /v1/admin/files/uploads',
        'POST /v1/admin/files/{fileId}/finalize',
        'DELETE /v1/admin/files/{fileId}',
        'GET /v1/admin/price-rates',
        'POST /v1/admin/price-rates',
        'POST /v1/admin/price-rates/{rateId}/replace',
        'POST /v1/admin/price-rates/{rateId}/retire',
        'GET /v1/admin/tax-rates',
      ];
      const addedMountedAdminOperations = [
        'GET /v1/admin/audit-events',
        'POST /v1/admin/audit-events/{eventId}/details',
        'GET /v1/admin/customers',
        'GET /v1/admin/customers/{userId}',
        'POST /v1/admin/customers/contact-search',
        'POST /v1/admin/customers/{userId}/contact-reveal',
        'POST /v1/admin/customers/{userId}/addresses/read',
        'PATCH /v1/admin/delivery-zones/{id}/name',
      ];
      const expectedOperations = [
        ...addedMountedAdminOperations,
        ...publicOperations,
        ...teamProtectedOperations,
        ...operations.map(
          ([method, path]) => `${method.toUpperCase()} ${path}`,
        ),
      ].sort();
      expect(
        Object.entries(document.paths)
          .flatMap(([path, methods]) =>
            Object.keys(methods).map(
              (method) => `${method.toUpperCase()} ${path}`,
            ),
          )
          .sort(),
      ).toEqual(expectedOperations);
      for (const key of publicOperations) {
        const [method, path] = key.split(' ');
        expect(document.paths[path][method.toLowerCase()]).not.toHaveProperty(
          'security',
        );
      }
      for (const key of [
        ...teamProtectedOperations,
        ...addedMountedAdminOperations,
      ]) {
        const [method, path] = key.split(' ');
        const pricing = /^\/v1\/admin\/(price-rates|tax-rates)(\/|$)/.test(
          path,
        );
        const expectedSecurity = path.startsWith('/v1/admin/')
          ? [
              method === 'GET'
                ? { staffSession: [] }
                : { staffSession: [], staffCsrf: [] },
            ]
          : [{ bearer: [] }];
        expect(document.paths[path][method.toLowerCase()]).toMatchObject({
          security: expectedSecurity,
          responses: { 401: expect.any(Object), 403: expect.any(Object) },
          ...(path.startsWith('/v1/orders') && {
            'x-authentication-intent': 'customer-protected',
          }),
          ...(pricing && {
            'x-role': 'ADMIN',
            'x-authentication-intent': 'staff-protected',
            'x-release-gate': 'pricing-approval',
            'x-release-open': false,
          }),
        });
      }
      for (const [path, codes] of [
        ['/v1/health/live', { 200: expect.any(Object) }],
        [
          '/v1/health/ready',
          { 200: expect.any(Object), 503: expect.any(Object) },
        ],
      ] as const) {
        expect(document.paths[path].get).not.toHaveProperty('security');
        expect(document.paths[path].get).toMatchObject({ responses: codes });
      }

      for (const [method, path] of [
        ['post', '/v1/orders'],
        ['patch', '/v1/orders/{orderId}'],
        ['delete', '/v1/orders/{orderId}'],
        ['post', '/v1/orders/{orderId}/restart'],
        ['post', '/v1/orders/{orderId}/quotes'],
        ['post', '/v1/admin/price-rates'],
        ['post', '/v1/admin/price-rates/{rateId}/replace'],
        ['post', '/v1/admin/price-rates/{rateId}/retire'],
      ] as const) {
        expect(document.paths[path][method]).toMatchObject({
          parameters: expect.arrayContaining([
            expect.objectContaining({
              name: 'Idempotency-Key',
              in: 'header',
              required: true,
            }),
          ]),
        });
      }

      const swagger = JSON.parse(
        await readHandoff('swagger.json'),
      ) as typeof document;
      expect(swagger).toEqual(document);
      expect(
        document.paths['/v1/admin/price-rates/{rateId}/retire'].post,
      ).toMatchObject({ responses: { 409: expect.any(Object) } });
      expect(
        document.paths['/v1/admin/price-rates/{rateId}/retire'].post,
      ).not.toHaveProperty('responses.200');

      const collection = JSON.parse(
        await readHandoff('postman_collection.json'),
      ) as {
        item: {
          item: {
            request: { method: string; url: string; auth?: { type: string } };
          }[];
        }[];
      };
      const postmanRequests = collection.item.flatMap((folder) =>
        folder.item.map(({ request }) => request),
      );
      const postmanPath = (url: string) =>
        url
          .split('?')[0]
          .replace(/^\{\{(?:baseUrl|staffBaseUrl)\}\}/, '')
          .replace(
            /\{\{(?:addressId|governorateId|deliveryZoneId)\}\}/g,
            '{id}',
          )
          .replace(/\{\{(\w+)\}\}/g, '{$1}');
      expect(
        [
          ...new Set(
            postmanRequests.map(
              ({ method, url }) => `${method} ${postmanPath(url)}`,
            ),
          ),
        ].sort(),
      ).toEqual(expectedOperations);
      expect(
        postmanRequests
          .filter(
            ({ auth, url }) =>
              auth?.type === 'noauth' && !url.includes('/v1/admin/'),
          )
          .map(({ method, url }) => `${method} ${postmanPath(url)}`)
          .sort(),
      ).toEqual(publicOperations);
      for (const [method, path] of operations) {
        const operation = document.paths[path][method];
        expect(operation).toMatchObject({
          security: [{ bearer: [] }],
          responses: {
            401: {
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/ErrorResponseDto' },
                },
              },
            },
          },
        });
        if (method !== 'get')
          expect(operation).toHaveProperty(
            'requestBody.content.application/json.schema',
          );
        if (method === 'post')
          expect(operation).toHaveProperty('responses.429.headers.Retry-After');
      }
      for (const path of ['/v1/auth/provision', '/v1/me/phone/change']) {
        expect(document.paths[path].post).toMatchObject({
          parameters: expect.arrayContaining([
            {
              name: 'Idempotency-Key',
              in: 'header',
              required: true,
              schema: expect.any(Object),
              description: expect.any(String),
            },
          ]),
        });
      }
      expect(document.components.securitySchemes).toHaveProperty(
        'bearer.scheme',
        'bearer',
      );
      expect(document.components.schemas).toHaveProperty(
        'UpdateProfileDto.properties.firstName.maxLength',
        100,
      );
      expect(document.components.schemas).toHaveProperty(
        'PhoneOperationDto.required',
        ['operationId'],
      );
      expect(document.paths['/v1/me/contacts/sync'].post).toMatchObject({
        parameters: expect.arrayContaining([
          expect.objectContaining({ name: 'Idempotency-Key', required: false }),
        ]),
      });
      expect(document.paths['/v1/locations/resolve'].post).toHaveProperty(
        'responses.429.headers.Retry-After.schema.type',
        'integer',
      );
      expect(
        Object.keys(document.paths).filter((path) =>
          path.includes('/recovery'),
        ),
      ).toEqual([]);
    });

    it('authorizes Quote reads and commits rejection together with its typed audit', async () => {
      const owner = actor();
      const other = actor();
      const customer = await insertAccount(owner);
      await insertAccount(other);
      const orderId = randomUUID();
      const quoteId = randomUUID();
      await db.transaction(async (manager) => {
        await seedServices(manager);
        const { id: serviceId } = await manager.findOneByOrFail(Service, {
          slug: 'furniture-moving',
        });
        await manager.insert(OrderEntity, {
          id: orderId,
          orderNumber: 'ORD-9999999',
          serviceId,
          customerId: customer.id,
          createdBy: customer.id,
          status: OrderStatus.AWAITING_APPROVAL,
        });
        await manager.insert(QuoteEntity, {
          id: quoteId,
          orderId,
          serviceId,
          quoteNo: 1,
          baseOrderVersion: 1,
          quoteType: QuoteType.FINAL,
          requestSnapshot: { schema_version: 1 },
          requestHash: 'a'.repeat(64),
          componentsSnapshot: { schema_version: 1 },
          pricingEngineVersion: 'http-fixture',
          currencyCode: 'SYP',
          subtotal: '10.0000',
          surchargeTotal: '0.0000',
          discountTotal: '0.0000',
          taxTotal: '0.0000',
          serviceTotal: '10.0000',
          depositTotal: '0.0000',
          grandTotal: '10.0000',
          expiresAt: new Date('2099-01-01T00:00:00Z'),
        });
        await manager.insert(QuoteLineEntity, {
          quoteId,
          lineNo: 1,
          lineType: QuoteLineType.BASE,
          sourceType: QuoteLineSource.CODE,
          descriptionSnapshot: 'Base charge',
          pricingUnit: 'FIXED',
          quantity: '1.0000',
          unitPrice: '10.0000',
          lineTotal: '10.0000',
          calculationSnapshot: { schema_version: 1 },
        });
      });
      const collection = `/v1/orders/${orderId}/quotes`;
      const detail = `${collection}/${quoteId}`;
      const command = {
        expectedVersion: 1,
        reason: 'Please revise the amount.',
      };
      const reject = () =>
        http().post(`${detail}/reject`).set(owner.headers).send(command);
      await http().get(detail).expect(401);
      await http().get(detail).set(other.headers).expect(404);
      const history = await http()
        .get(collection)
        .set(owner.headers)
        .expect(200);
      expect(history.body).toMatchObject([
        { id: quoteId, status: QuoteStatus.ACTIVE },
      ]);
      expect(history.body[0]).not.toHaveProperty('requestSnapshot');

      const audit = vi
        .spyOn(app.get(AuditService), 'append')
        .mockRejectedValueOnce(new Error('quote audit unavailable'));
      await reject().expect(500);
      audit.mockRestore();
      const before = await http().get(detail).set(owner.headers).expect(200);
      expect(before.body).toMatchObject({ status: QuoteStatus.ACTIVE });
      const rejected = await reject().expect(200);
      expect(rejected.body).toMatchObject({
        status: QuoteStatus.REJECTED,
        allowedActions: [],
      });
      await reject().expect(200);
      const events = await audits().findBy({
        action: 'QUOTE_REJECTED',
        entityId: quoteId,
      });
      expect(events).toMatchObject([
        {
          actorId: customer.id,
          eventCategory: 'BUSINESS',
          eventVersion: 1,
          afterValue: {
            quoteNo: 1,
            status: QuoteStatus.REJECTED,
            reason: command.reason,
          },
        },
      ]);
      expect(toAuditDetails(events[0]).changes).toEqual([
        {
          field: 'status',
          before: QuoteStatus.ACTIVE,
          after: QuoteStatus.REJECTED,
        },
      ]);
      expect(
        await db.manager.findOneByOrFail(OrderEntity, { id: orderId }),
      ).toMatchObject({ status: OrderStatus.AWAITING_APPROVAL, version: 1 });
    });

    it('serves public Geography and Catalog through the global guard', async () => {
      await http().get('/v1/governorates').expect(200);
      await http().get('/v1/governorates/1/areas').expect(200);
      await http().get('/v1/services').expect(200);
      await http().get('/v1/services/2147483647').expect(404);
      await http().get('/v1/services/2147483647/packages').expect(404);
      await http().get('/v1/packages/2147483647').expect(404);
      await http()
        .post('/v1/locations/resolve')
        .send({ latitude: 33.566883, longitude: 36.322161 })
        .expect(200)
        .expect('Cache-Control', 'no-store')
        .expect(({ body }) => expect(body).toMatchObject({ areaId: '1' }));
      await http()
        .post('/v1/locations/resolve')
        .send({ latitude: 0, longitude: 0 })
        .expect(422);
    });

    it('validates public location input before searching the boundaries', async () => {
      const resolve = vi.spyOn(app.get(AreasService), 'resolveLocation');
      const coordinates = { latitude: 33.566883, longitude: 36.322161 };
      for (const body of [
        {},
        { ...coordinates, latitude: '33.566883' },
        { ...coordinates, latitude: 90.000001 },
        { ...coordinates, longitude: -180.000001 },
        { ...coordinates, longitude: 36.3221611 },
        { ...coordinates, userId: randomUUID() },
      ]) {
        await http()
          .post('/v1/locations/resolve')
          .send(body)
          .expect(400)
          .expect(({ body }) =>
            expect(body).toMatchObject({ error: { code: 'VALIDATION_ERROR' } }),
          );
      }
      await http()
        .post('/v1/locations/resolve')
        .send({ latitude: 'x'.repeat(102_400), longitude: 0 })
        .expect(413);
      expect(resolve).not.toHaveBeenCalled();
    });

    it('enforces Redis network and global location quotas before calling Geography', async () => {
      const resolve = vi.spyOn(app.get(AreasService), 'resolveLocation');
      const requestPin = (ip: string) =>
        http()
          .post('/v1/locations/resolve')
          .set('X-Forwarded-For', ip)
          .send({ latitude: 33.566883, longitude: 36.322161 });
      const ip = '203.0.113.150';
      for (let count = 0; count < 30; count++) {
        await requestPin(ip).expect(200);
      }
      await requestPin(ip)
        .expect(429)
        .expect('Retry-After', /^[1-9]\d*$/)
        .expect(({ body }) =>
          expect(body).toMatchObject({ error: { code: 'RATE_LIMITED' } }),
        );
      expect(resolve).toHaveBeenCalledTimes(30);
      await requestPin('203.0.113.151').expect(200);

      const namespace = createHmac('sha256', secret)
        .update('namespace')
        .digest('hex');
      const key = `min-ela:http-rate:v1:${namespace}:location-resolve:global`;
      const redisClient = redis.getClient();
      const previous = await redisClient.get(key);
      const ttl = await redisClient.pttl(key);
      await redisClient.set(key, '600', 'PX', 60_000);
      try {
        await requestPin('203.0.113.152')
          .expect(429)
          .expect('Retry-After', /^[1-9]\d*$/);
        expect(resolve).toHaveBeenCalledTimes(31);
      } finally {
        if (previous !== null && ttl > 0)
          await redisClient.set(key, previous, 'PX', ttl);
        else await redisClient.del(key);
      }
    });

    it('fails closed before location lookup if Redis request protection is unavailable', async () => {
      const resolve = vi.spyOn(app.get(AreasService), 'resolveLocation');
      vi.spyOn(redis.getClient(), 'eval').mockRejectedValueOnce(
        new Error('fixture outage'),
      );
      await http()
        .post('/v1/locations/resolve')
        .send({ latitude: 33.566883, longitude: 36.322161 })
        .expect(503)
        .expect(({ body }) =>
          expect(body).toMatchObject({
            error: { code: 'RATE_LIMIT_SERVICE_UNAVAILABLE' },
          }),
        );
      expect(resolve).not.toHaveBeenCalled();
    });

    it('requires an eligible active customer with OWN and protects address ownership', async () => {
      const owner = actor();
      const other = actor();
      const inactive = actor();
      await insertAccount(owner);
      await insertAccount(other);
      await insertAccount(inactive, RoleCode.CUSTOMER, UserStatus.SUSPENDED);
      await http().get('/v1/addresses').expect(401);
      await http().get('/v1/addresses').set(inactive.headers).expect(403);
      const { body } = await http()
        .post('/v1/addresses')
        .set(owner.headers)
        .send({
          areaId: '1',
          label: 'Home',
          addressLine: 'Fixture street',
          floorNo: 0,
          elevatorType: 'NONE',
          propertyType: 'APARTMENT',
          latitude: 33.566883,
          longitude: 36.322161,
        })
        .expect(201);
      const { id } = body as { id: string };
      await http().get(`/v1/addresses/${id}`).set(owner.headers).expect(200);
      await http().get('/v1/addresses').set(other.headers).expect(200, []);
      await http().get(`/v1/addresses/${id}`).set(other.headers).expect(404);
      await http()
        .patch(`/v1/addresses/${id}`)
        .set(other.headers)
        .send({ label: 'Another label' })
        .expect(404);
      await http().delete(`/v1/addresses/${id}`).set(other.headers).expect(404);
      vi.spyOn(
        app.get(RolesService),
        'getPermissionScope',
      ).mockResolvedValueOnce(PermissionScope.ALL);
      await http().get('/v1/addresses').set(owner.headers).expect(403);
      staffApplication(owner);
      await http().get('/v1/addresses').set(owner.headers).expect(403);
    });

    it('rejects caller-asserted MFA on Staff administration and keeps Pricing admission closed', async () => {
      const customer = actor();
      const admin = actor();
      await insertAccount(customer);
      const localAdmin = await insertAccount(admin, RoleCode.ADMIN);
      await http().get('/v1/admin/areas').expect(401);
      await http().get('/v1/admin/areas').set(customer.headers).expect(403);
      await http().get('/v1/admin/areas').set(admin.headers).expect(403);
      staffApplication(admin);
      const file = randomUUID();
      const rate = randomUUID();
      const account = await users().findOneOrFail({
        where: { id: localAdmin.id },
        relations: { role: true },
      });
      const cookie = staffAdmission.attach(
        randomUUID(),
        account,
        admin.identity,
      );
      for (const [method, path] of [
        ['get', '/v1/admin/areas'],
        ['patch', '/v1/admin/areas/delivery-zone'],
        ['get', '/v1/admin/governorates'],
        ['patch', '/v1/admin/governorates/1/status'],
        ['get', '/v1/admin/delivery-zones'],
        ['post', '/v1/admin/delivery-zones'],
        ['patch', '/v1/admin/delivery-zones/1/status'],
        ['get', '/v1/admin/services'],
        ['patch', '/v1/admin/services/1'],
        ['get', `/v1/admin/files/${file}`],
        ['post', '/v1/admin/files/uploads'],
        ['post', `/v1/admin/files/${file}/finalize`],
        ['delete', `/v1/admin/files/${file}`],
        ['get', '/v1/admin/price-rates'],
        ['post', '/v1/admin/price-rates'],
        ['post', `/v1/admin/price-rates/${rate}/replace`],
        ['post', `/v1/admin/price-rates/${rate}/retire`],
        ['get', '/v1/admin/tax-rates'],
      ] as const) {
        await http()[method](path).expect(401);
        await http()[method](path).set(customer.headers).expect(403);
        await http()
          [method](path)
          .set(admin.headers)
          .set('X-MFA-Verified', 'true')
          .send({ mfaVerified: true, role: 'ADMIN' })
          .expect(403)
          .expect(({ body }) =>
            expect(body).toMatchObject({
              error: { code: 'FORBIDDEN' },
            }),
          );
        if (/^\/v1\/admin\/(price-rates|tax-rates)(\/|$)/.test(path))
          await http()[method](path).set('Cookie', cookie).expect(403);
      }
      expect(await audits().countBy({ actorId: localAdmin.id })).toBe(0);
    });

    async function geographyAdmin() {
      const admin = actor();
      await insertAccount(admin, RoleCode.ADMIN);
      staffApplication(admin);
      const account = await users().findOneOrFail({
        where: { auth0Id: admin.identity.auth0Id },
        relations: { role: true },
      });
      const sessionId = randomUUID();
      const Cookie = staffAdmission.attach(sessionId, account, admin.identity);
      vi.spyOn(
        app.get(StaffSessionRevalidator),
        'assertCurrent',
      ).mockImplementation(async (manager, session) => {
        expect(manager.queryRunner?.isTransactionActive).toBe(true);
        expect(session.sessionId).toBe(sessionId);
        expect(session.account.id).toBe(account.id);
      });
      return { headers: { Cookie }, account };
    }

    function responseAudits(response: TestResponse) {
      const requestId = response.get('X-Request-Id');
      expect(requestId).toMatch(/^[0-9a-f-]{36}$/);
      return audits().find({
        where: { requestId },
        order: { entityId: 'ASC' },
      });
    }

    it('audits authorized Geography HTTP writes with the local actor and server request ID', async () => {
      const { headers, account } = await geographyAdmin();
      for (const collection of ['areas', 'governorates', 'delivery-zones']) {
        await http().get(`/v1/admin/${collection}`).set(headers).expect(200);
      }
      const attemptedRequestId = randomUUID();
      const adminHeaders = {
        ...headers,
        'X-Request-Id': attemptedRequestId,
      };
      const metadata = {
        actorId: account.id,
        actorType: WorkflowActorType.USER,
      };
      const name = 'HTTP audit zone';
      const created = await http()
        .post('/v1/admin/delivery-zones')
        .set(adminHeaders)
        .send({ name: ` ${name} ` })
        .expect(201);
      const zone = created.body as {
        id: number;
        name: string;
        isServiceable: boolean;
      };
      expect(zone).toMatchObject({ name, isServiceable: false });
      expect(created.get('X-Request-Id')).not.toBe(attemptedRequestId);
      expect(await responseAudits(created)).toMatchObject([
        {
          ...metadata,
          action: 'DELIVERY_ZONE_CREATED',
          entityType: 'delivery_zone',
          entityId: String(zone.id),
          beforeValue: null,
          afterValue: { name, isServiceable: false },
        },
      ]);
      const governorate = await http()
        .patch('/v1/admin/governorates/1/status')
        .set(adminHeaders)
        .send({ isActive: true })
        .expect(200);
      expect(governorate.body).toMatchObject({ id: 1, isActive: true });
      expect(await responseAudits(governorate)).toMatchObject([
        {
          ...metadata,
          action: 'GOVERNORATE_STATUS_CHANGED',
          entityType: 'governorate',
          entityId: '1',
          beforeValue: { isActive: false },
          afterValue: { isActive: true },
        },
      ]);
      const status = await http()
        .patch(`/v1/admin/delivery-zones/${zone.id}/status`)
        .set(adminHeaders)
        .send({ isServiceable: true })
        .expect(200);
      expect(status.body).toMatchObject({ id: zone.id, isServiceable: true });
      expect(await responseAudits(status)).toMatchObject([
        {
          ...metadata,
          action: 'DELIVERY_ZONE_STATUS_CHANGED',
          entityType: 'delivery_zone',
          entityId: String(zone.id),
          beforeValue: { isServiceable: false },
          afterValue: { isServiceable: true },
        },
      ]);
      const assign = (areaIds: string[], deliveryZoneId: number | null) =>
        http()
          .patch('/v1/admin/areas/delivery-zone')
          .set(adminHeaders)
          .send({ areaIds, deliveryZoneId })
          .expect(200);
      const areaEvent = {
        ...metadata,
        action: 'AREA_DELIVERY_ZONE_ASSIGNMENT_CHANGED',
        entityType: 'area',
      };
      const assigned = await assign(['2', '1'], zone.id);
      expect(assigned.body).toMatchObject(
        ['1', '2'].map((id) => ({
          id,
          deliveryZoneId: zone.id,
          isCovered: true,
        })),
      );
      expect(await responseAudits(assigned)).toMatchObject(
        ['1', '2'].map((entityId) => ({
          ...areaEvent,
          entityId,
          beforeValue: { deliveryZoneId: null },
          afterValue: { deliveryZoneId: zone.id },
        })),
      );
      expect(await responseAudits(await assign(['1', '2'], zone.id))).toEqual(
        [],
      );
      const unassigned = await assign(['1'], null);
      expect(unassigned.body).toMatchObject([
        { id: '1', deliveryZoneId: null, isCovered: false },
      ]);
      expect(await responseAudits(unassigned)).toMatchObject([
        {
          ...areaEvent,
          entityId: '1',
          beforeValue: { deliveryZoneId: zone.id },
          afterValue: { deliveryZoneId: null },
        },
      ]);
      expect(await audits().countBy({ requestId: attemptedRequestId })).toBe(0);
    });

    it('rejects injected Geography audit context and rolls back if audit append fails', async () => {
      const { headers, account } = await geographyAdmin();
      const name = 'Rolled back HTTP zone';
      const create = (body: object) =>
        http().post('/v1/admin/delivery-zones').set(headers).send(body);
      const audit = app.get(AuditService);
      const append = audit.append.bind(audit);
      const fail = vi
        .spyOn(audit, 'append')
        .mockImplementationOnce(async (manager, event) => {
          await append(manager, event);
          throw new Error('Injected audit failure');
        });
      const rejected = await create({
        name,
        actorId: randomUUID(),
        requestId: randomUUID(),
        mfaVerified: true,
        role: 'ADMIN',
      }).expect(400);
      expect(rejected.body).toMatchObject({
        error: { code: 'VALIDATION_ERROR' },
      });
      expect(fail).not.toHaveBeenCalled();
      expect(await responseAudits(rejected)).toEqual([]);

      const failed = await create({ name }).expect(500);
      expect(failed.body).toEqual({
        error: {
          code: 'INTERNAL_SERVER_ERROR',
          message: 'Internal server error',
          details: [],
        },
      });
      expect(fail).toHaveBeenCalledTimes(1);
      expect(await responseAudits(failed)).toEqual([]);
      expect(await audits().countBy({ actorId: account.id })).toBe(0);
      expect(await db.getRepository(DeliveryZone).existsBy({ name })).toBe(
        false,
      );
    });

    it('rejects cross-application, unknown and ambiguous local-account credentials', async () => {
      const customer = actor();
      await insertAccount(customer);
      customer.identity.connection = 'staff-connection';
      await getMe(customer).expect(403);
      staffApplication(customer);
      await getMe(customer).expect(403);
      customer.identity.clientId = 'unknown-app';
      await getMe(customer).expect(403);
      const admin = actor();
      await insertAccount(admin, RoleCode.ADMIN);
      await getMe(admin).expect(403);
      staffApplication(admin);
      delete admin.identity.connection;
      await getMe(admin).expect(403);
      staffApplication(admin);
      await getMe(admin).expect(403);
      await startPhone(admin, customer.phone).expect(403);
      await http().get('/v1/admin/roles').set(admin.headers).expect(404);
      await contact('phone/recovery/complete', customer).send({}).expect(404);
    });

    it('synchronizes only the fresh verified provider email and records a durable minimized marker', async () => {
      const user = actor();
      const account = await insertAccount(user);
      const sync = () => contact('contacts/sync', user);
      await sync()
        .send({ email: 'ignored@example.invalid', emailVerified: true })
        .expect(400);
      await sync().send([]).expect(400);
      await sync().expect(200, { status: 'unchanged' });
      user.profile.email = '  NEW-VERIFIED@EXAMPLE.INVALID  ';
      user.profile.emailVerified = false;
      await sync()
        .expect(403)
        .expect(({ body }) =>
          expect(body.error.code).toBe('EMAIL_VERIFICATION_REQUIRED'),
        );
      user.profile.emailVerified = true;
      await sync()
        .expect(403)
        .expect(({ body }) =>
          expect(body.error.code).toBe('RECENT_AUTHENTICATION_REQUIRED'),
        );
      reauthenticate(user);
      const result = await sync().expect(200, { status: 'updated' });
      await sync().send({}).expect(200, { status: 'unchanged' });
      expect(await users().findOneByOrFail({ id: account.id })).toHaveProperty(
        'email',
        'new-verified@example.invalid',
      );
      expect(await audits().findBy({ entityId: account.id })).toEqual([
        expect.objectContaining({
          actorId: account.id,
          action: 'USER_EMAIL_UPDATED',
          eventCategory: 'SECURITY',
          eventVersion: 1,
          requestId: result.headers['x-request-id'],
          beforeValue: null,
          afterValue: { changedFields: ['email'], recoveryProtectionHours: 24 },
          createdAt: expect.any(Date),
        }),
      ]);
      user.profile.email = user.email;
      await sync().expect(200, { status: 'updated' });
      expect(
        await audits().countBy({
          entityId: account.id,
          action: 'USER_EMAIL_UPDATED',
        }),
      ).toBe(2);
    });

    it('rejects unsafe provider data and case-insensitive ownership conflicts on email sync', async () => {
      const user = actor();
      const owner = actor();
      await insertAccount(user);
      await insertAccount(owner);
      reauthenticate(user);
      const sync = () => contact('contacts/sync', user);
      provider.findUserById.mockResolvedValueOnce(null);
      await sync().expect(403);
      provider.findUserById.mockResolvedValueOnce(owner.profile);
      await sync().expect(403);
      user.profile.blocked = true;
      await sync().expect(403);
      user.profile.blocked = false;
      const [primary] = user.profile.identities ?? [];
      user.profile.identities = [
        { ...primary, connection: 'staff-connection' },
      ];
      await sync().expect(403);
      user.profile.identities = [primary];
      user.profile.email = owner.email.toUpperCase();
      await sync()
        .expect(409)
        .expect(({ body }) => expect(body.error.code).toBe('CONTACT_CONFLICT'));
    });

    it('serializes concurrent synchronization and rolls back on an audit foreign-key failure', async () => {
      const user = actor();
      const account = await insertAccount(user);
      reauthenticate(user);
      user.profile.email = 'concurrent@example.invalid';
      const sync = () => contact('contacts/sync', user);
      failNextUserAuditForeignKey();
      await sync().expect(500);
      expect(await users().findOneBy({ id: account.id })).toHaveProperty(
        'email',
        user.email,
      );
      const results = await Promise.all([
        sync().expect(200),
        sync().expect(200),
      ]);
      expect(
        results.map(({ body }) => (body as { status: string }).status).sort(),
      ).toEqual(['unchanged', 'updated']);
      expect(
        await audits().countBy({
          entityId: account.id,
          action: 'USER_EMAIL_UPDATED',
        }),
      ).toBe(1);
    });

    it('rejects a stale Auth0 response overtaken by a different email synchronization', async () => {
      const user = actor();
      const account = await insertAccount(user);
      reauthenticate(user);
      let unblock!: () => void;
      const delayed = new Promise<void>((resolve) => {
        unblock = resolve;
      });
      const previousCalls = provider.findUserById.mock.calls.length;
      const oldResponse = { ...user.profile, email: 'stale@example.invalid' };
      provider.findUserById.mockImplementationOnce(async () => {
        await delayed;
        return oldResponse;
      });
      const sync = () => contact('contacts/sync', user);
      const first = sync().then((result) => result);
      try {
        await vi.waitFor(() =>
          expect(provider.findUserById).toHaveBeenCalledTimes(
            previousCalls + 1,
          ),
        );
        user.profile.email = 'winner@example.invalid';
        await sync().expect(200, { status: 'updated' });
      } finally {
        unblock();
      }
      expect((await first).status).toBe(409);
      expect(await users().findOneBy({ id: account.id })).toHaveProperty(
        'email',
        user.profile.email,
      );
      expect(
        await audits().countBy({
          entityId: account.id,
          action: 'USER_EMAIL_UPDATED',
        }),
      ).toBe(1);
    });

    it('rejects untrusted reauthentication, current-phone overrides, and unavailable new phones', async () => {
      const user = actor();
      const other = actor();
      await insertAccount(user);
      await insertAccount(other);
      const newPhone = actor().phone;
      await startPhone(user, newPhone).expect(403);
      reauthenticate(user, 600);
      await startPhone(user, newPhone).expect(403);
      reauthenticate(user);
      await startPhone(user, '0' + user.phone.slice(4)).expect(400);
      await startPhone(user, other.phone).expect(409);
      await contact('phone/current/send-otp', user)
        .send({ newPhone, phone: other.phone })
        .expect(400);
      expect(sms.has(newPhone)).toBe(false);
      expect(sms.has(user.phone)).toBe(false);
    });

    it('updates only after both phone proofs and replays a minimized outcome with current authorization', async () => {
      const user = actor();
      const other = actor();
      const account = await insertAccount(user);
      await insertAccount(other);
      const newPhone = actor().phone;
      reauthenticate(user);
      const start = await startPhone(user, newPhone).expect(200);
      const { operationId } = start.body as { operationId: string };
      expect(start.body).toMatchObject({
        status: 'sent',
        resendAfterSeconds: 60,
      });
      expect(sms.has(newPhone)).toBe(false);
      expect(sms.has(user.phone)).toBe(true);
      reauthenticate(other);
      await contact('phone/current/verify-otp', other)
        .send({ operationId, code: sms.get(user.phone) })
        .expect(409);
      await contact('phone/send-otp', user).send({ operationId }).expect(403);
      const key = randomUUID();
      await confirmPhone(user, operationId, key).expect(403);
      const currentCode = sms.get(user.phone)!;
      await contact('phone/current/verify-otp', user)
        .send({
          operationId,
          code: currentCode === '000000' ? '000001' : '000000',
        })
        .expect(400);
      await contact('phone/current/verify-otp', user)
        .send({ operationId, code: currentCode })
        .expect(200);
      await confirmPhone(user, operationId, key).expect(403);
      await contact('phone/send-otp', user)
        .send({ operationId })
        .expect(429)
        .expect(({ body }) =>
          expect(body.error.code).toBe('OTP_RESEND_COOLDOWN'),
        );
      await endSubjectCooldown(user);
      await contact('phone/send-otp', user).send({ operationId }).expect(200);
      const newCode = sms.get(newPhone)!;
      await contact('phone/verify-otp', user)
        .send({
          operationId,
          code: newCode === '000000' ? '000001' : '000000',
        })
        .expect(400);
      await contact('phone/verify-otp', user)
        .send({ operationId, code: newCode })
        .expect(200);
      await contact('phone/change', user).send({ operationId }).expect(400);
      const before = await effects();
      await confirmPhone(user, operationId, key).expect(200, {
        status: 'updated',
      });
      const after = await effects();
      expect(after.proofs - before.proofs).toBe(2);
      expect(
        await records().findOneByOrFail({
          userId: account.id,
          scope: 'account.phone.change',
        }),
      ).toHaveProperty('responseBody', { status: 'updated' });
      expect(
        await audits().findOneByOrFail({
          entityId: account.id,
          action: 'USER_PHONE_UPDATED',
        }),
      ).toMatchObject({
        eventCategory: 'SECURITY',
        eventVersion: 1,
        afterValue: { changedFields: ['phone'], workflow: 'phone_change' },
      });
      expect(await users().findOneBy({ id: account.id })).toHaveProperty(
        'phone',
        newPhone,
      );
      await confirmPhone(user, operationId).expect(409);
      delete user.identity.recentAuthentication;
      await confirmPhone(user, operationId.toUpperCase(), key).expect(200, {
        status: 'updated',
      });
      await confirmPhone(user, randomUUID(), key).expect(409);
      const grants = vi.spyOn(app.get(RolesService), 'getPermissionScope');
      grants.mockResolvedValueOnce(null);
      await confirmPhone(user, operationId, key).expect(403);
      grants.mockResolvedValueOnce(PermissionScope.WAREHOUSE);
      await confirmPhone(user, operationId, key).expect(403);
      await users().update(account.id, { status: UserStatus.SUSPENDED });
      await confirmPhone(user, operationId, key).expect(403);
    });

    it('rolls back both claims and all SQL writes when phone audit fails', async () => {
      const user = actor();
      const account = await insertAccount(user);
      const newPhone = actor().phone;
      reauthenticate(user);
      const operationId = await bothPhoneProofs(user, newPhone);
      failNextUserAuditForeignKey();
      const before = await effects();
      const key = randomUUID();
      await confirmPhone(user, operationId, key).expect(500);
      expect(await effects()).toEqual(before);
      expect(
        await records().existsBy({
          userId: account.id,
          scope: 'account.phone.change',
        }),
      ).toBe(false);
      expect(await users().findOneBy({ id: account.id })).toHaveProperty(
        'phone',
        user.phone,
      );
      await confirmPhone(user, operationId, key).expect(200);
    });

    it('rejects stale phone evidence after an intervening change and restoration', async () => {
      const user = actor();
      const account = await insertAccount(user);
      reauthenticate(user);
      const operationId = await bothPhoneProofs(user, actor().phone);
      await users().update(account.id, { phone: actor().phone });
      await users().update(account.id, { phone: user.phone });
      await confirmPhone(user, operationId).expect(409);
      expect(await audits().countBy({ entityId: account.id })).toBe(0);
    });

    it('rejects a later local phone owner and rolls back both consumption records', async () => {
      const user = actor();
      const owner = actor();
      const account = await insertAccount(user);
      reauthenticate(user);
      const operationId = await bothPhoneProofs(user, owner.phone);
      await insertAccount(owner);
      const before = await effects();
      await confirmPhone(user, operationId)
        .expect(409)
        .expect(({ body }) => expect(body.error.code).toBe('CONTACT_CONFLICT'));
      expect(await effects()).toEqual(before);
      expect(await users().findOneByOrFail({ id: account.id })).toHaveProperty(
        'phone',
        user.phone,
      );
    });

    it.each(['before', 'after'] as const)(
      'applies the final phone proof check when a proof expires %s the authorization point',
      async (boundary) => {
        const user = actor();
        const account = await insertAccount(user);
        const newPhone = actor().phone;
        reauthenticate(user);
        const operationId = await bothPhoneProofs(user, newPhone);
        const otp = app.get(OtpService);
        const assertClaims = otp.assertClaims.bind(otp);
        vi.spyOn(otp, 'assertClaims').mockImplementationOnce(
          async (subject, attempt, claims) => {
            if (boundary === 'after')
              await assertClaims(subject, attempt, claims);
            const { phone, binding } = claims[0];
            if (!binding || binding.purpose === 'EMAIL_SYNC_CURRENT')
              throw new Error('Expected a phone-change proof');
            const tag = otpTag(
              'contact-operation',
              binding.purpose,
              subject,
              binding.userId,
              binding.operationId,
              binding.currentPhone,
              binding.newPhone,
              binding.accountRevision,
              phone,
            );
            const proofKey = `${otpPrefix}:proof:contact:${tag}`;
            const client = redis.getClient();
            expect(await client.pexpire(proofKey, 1)).toBe(1);
            await vi.waitFor(
              async () => expect(await client.exists(proofKey)).toBe(0),
              { interval: 5 },
            );
            if (boundary === 'before')
              await assertClaims(subject, attempt, claims);
          },
        );
        const before = await effects();
        const committed = boundary === 'after';
        await confirmPhone(user, operationId).expect(committed ? 200 : 403);
        expect((await effects()).proofs - before.proofs).toBe(
          committed ? 2 : 0,
        );
        expect(
          await users().findOneByOrFail({ id: account.id }),
        ).toHaveProperty('phone', committed ? newPhone : user.phone);
      },
    );

    it('rolls back when recent authentication expires before the final write authorization', async () => {
      const user = actor();
      const account = await insertAccount(user);
      reauthenticate(user);
      const operationId = await bothPhoneProofs(user, actor().phone);
      const otp = app.get(OtpService);
      const assertClaims = otp.assertClaims.bind(otp);
      vi.spyOn(otp, 'assertClaims').mockImplementationOnce(async (...args) => {
        await assertClaims(...args);
        const evidence = user.identity.recentAuthentication;
        if (!evidence) throw new Error('Expected recent authentication');
        evidence.authenticatedAt -= 600;
      });
      const before = await effects();
      await confirmPhone(user, operationId)
        .expect(403)
        .expect(({ body }) =>
          expect(body.error.code).toBe('RECENT_AUTHENTICATION_REQUIRED'),
        );
      expect(await effects()).toEqual(before);
      expect(await users().findOneByOrFail({ id: account.id })).toHaveProperty(
        'phone',
        user.phone,
      );
    });

    it('serializes competing confirmations and replays after Redis cleanup fails', async () => {
      const user = actor();
      const account = await insertAccount(user);
      const newPhone = actor().phone;
      reauthenticate(user);
      const operationId = await bothPhoneProofs(user, newPhone);
      const finish = vi
        .spyOn(app.get(OtpService), 'finishClaim')
        .mockRejectedValue(new Error('cleanup unavailable'));
      const key = randomUUID();
      const otherKey = randomUUID();
      const outcomes = await Promise.all([
        confirmPhone(user, operationId, key),
        confirmPhone(user, operationId, otherKey),
      ]);
      expect(
        outcomes
          .map(({ status }) => status)
          .sort((left, right) => left - right),
      ).toEqual([200, 409]);
      expect(finish).toHaveBeenCalledTimes(2);
      expect(
        await audits().countBy({
          entityId: account.id,
          action: 'USER_PHONE_UPDATED',
        }),
      ).toBe(1);
      await confirmPhone(
        user,
        operationId,
        outcomes[0].status === 200 ? key : otherKey,
      ).expect(200);
    });

    it('recovers a phone change when the commit succeeds but its acknowledgement is lost', async () => {
      const user = actor();
      const account = await insertAccount(user);
      const newPhone = actor().phone;
      reauthenticate(user);
      const operationId = await bothPhoneProofs(user, newPhone);
      const createRunner = db.createQueryRunner.bind(db);
      let lostAcknowledgement = false;
      vi.spyOn(db, 'createQueryRunner').mockImplementation(() => {
        const runner = createRunner();
        const commit = runner.commitTransaction.bind(runner);
        vi.spyOn(runner, 'commitTransaction').mockImplementation(async () => {
          await commit();
          if (!lostAcknowledgement) {
            lostAcknowledgement = true;
            throw new Error('COMMIT acknowledgement lost');
          }
        });
        return runner;
      });
      const key = randomUUID();
      await confirmPhone(user, operationId, key).expect(200, {
        status: 'updated',
      });
      expect(lostAcknowledgement).toBe(true);
      expect(await users().findOneBy({ id: account.id })).toHaveProperty(
        'phone',
        newPhone,
      );
      await confirmPhone(user, operationId, key).expect(200);
    });

    it('retains both claims on an unresolved commit and reuses the same key after lease expiry', async () => {
      const user = actor();
      const account = await insertAccount(user);
      reauthenticate(user);
      const operationId = await bothPhoneProofs(user, actor().phone);
      const createRunner = db.createQueryRunner.bind(db);
      let injected = false;
      vi.spyOn(db, 'createQueryRunner').mockImplementation(() => {
        const runner = createRunner();
        const commit = runner.commitTransaction.bind(runner);
        vi.spyOn(runner, 'commitTransaction').mockImplementation(async () => {
          if (injected) return commit();
          injected = true;
          throw new Error('COMMIT state unknown');
        });
        return runner;
      });
      const finish = vi.spyOn(app.get(OtpService), 'finishClaim');
      const key = randomUUID();
      const before = await effects();
      await confirmPhone(user, operationId, key)
        .expect(503)
        .expect(({ body }) =>
          expect(body.error.code).toBe('CONTACT_CHANGE_RETRY'),
        );
      expect(finish).not.toHaveBeenCalled();
      expect(await effects()).toEqual(before);
      expect(
        await records().existsBy({
          userId: account.id,
          scope: 'account.phone.change',
        }),
      ).toBe(false);
      await confirmPhone(user, operationId, key)
        .expect(409)
        .expect(({ body }) =>
          expect(body.error.code).toBe('PHONE_VERIFICATION_IN_USE'),
        );
      const client = redis.getClient();
      const pattern = `${otpPrefix}:claim:contact:*`;
      const claimKeys: string[] = [];
      for await (const batch of client.scanStream({ match: pattern }))
        claimKeys.push(...(batch as string[]));
      expect(claimKeys.length).toBeGreaterThanOrEqual(2);
      for (const claimKey of claimKeys) await client.pexpire(claimKey, 1);
      await vi.waitFor(async () =>
        expect(await client.exists(...claimKeys)).toBe(0),
      );
      await confirmPhone(user, operationId, key).expect(200);
    });
  },
);
