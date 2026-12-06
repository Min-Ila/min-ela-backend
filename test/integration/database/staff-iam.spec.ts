import { AdminAccounts } from '../../../project/src/admin/admin-accounts.service.js';
import {
  ProviderIntents,
  ProviderOperationWorker,
  type StaffProviderPort,
} from '../../../project/src/auth/provider-operations/provider-operations.module.js';
import { GeographyAccessService } from '../../../project/src/geography/services/geography-access.service.js';
import { IdempotencyService } from '../../../project/src/idempotency/idempotency.service.js';
import { WarehouseEntity } from '../../../project/src/inventory/entities/warehouse.entity.js';
import { WarehouseReferences } from '../../../project/src/inventory/warehouse-references.service.js';
import { RolePermissionEntity } from '../../../project/src/roles/role-permission.entity.js';
import { RolesService } from '../../../project/src/roles/roles.service.js';
import { UserStatus } from '../../../project/src/users/user-status.enum.js';
import type { UsersService } from '../../../project/src/users/users.service.js';
import { randomBytes, randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import type { Request, Response } from 'express';
import { Redis } from 'ioredis';
import { generateSync } from 'otplib';
import type { DataSource } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AuditCorrelation } from '../../../project/src/audit/audit-event.js';
import { AuditLogEntity } from '../../../project/src/audit/audit-log.entity.js';
import { AuditService } from '../../../project/src/audit/audit.service.js';
import {
  staffFlowCookie,
  staffSessionCookie,
} from '../../../project/src/auth/staff-browser.js';
import {
  StaffBrowserFlows,
  type BoundStaffFlow,
} from '../../../project/src/auth/staff-browser-flows.js';
import { assertStaffAttemptFence } from '../../../project/src/auth/staff-interactive-auth.js';
import { StaffSessionRevalidator } from '../../../project/src/auth/staff-session-revalidator.js';
import { StaffSessions } from '../../../project/src/auth/staff-sessions.js';
import { lockAdminEligibility } from '../../../project/src/auth/staff-security/admin-eligibility-lock.js';
import { AuthAccountSecurityEntity } from '../../../project/src/auth/staff-security/auth-account-security.entity.js';
import { AuthMfaFactorEntity } from '../../../project/src/auth/staff-security/auth-mfa-factor.entity.js';
import { AuthSessionEntity } from '../../../project/src/auth/staff-security/auth-session.entity.js';
import { StaffAccountSecurity } from '../../../project/src/auth/staff-security/staff-account-security.service.js';
import { StaffFactorEnvelopes } from '../../../project/src/auth/staff-security/staff-factor-envelopes.js';
import { StaffFactorRecords } from '../../../project/src/auth/staff-security/staff-security-records.module.js';
import { StaffSessionRecords } from '../../../project/src/auth/staff-security/staff-session-records.service.js';
import {
  StaffTotp,
  staffTotpLibrary,
} from '../../../project/src/auth/staff-security/staff-totp.js';
import { staffDatabaseTime } from '../../../project/src/auth/staff-security/staff-transaction.js';
import type { Environment } from '../../../project/src/config/env.validation.js';
import { InternalStaffReceipts } from '../../../project/src/idempotency/internal-staff-receipts.js';
import type { RedisService } from '../../../project/src/redis/redis.service.js';
import { RoleCode } from '../../../project/src/roles/role-code.enum.js';
import { RoleEntity } from '../../../project/src/roles/role.entity.js';
import { StaffActivation } from '../../../project/src/staff-onboarding/staff-activation.js';
import { StaffOnboardingEntity } from '../../../project/src/staff-onboarding/staff-onboarding.entity.js';
import { StaffRecords } from '../../../project/src/staff-records/staff-records.module.js';
import { UserEntity } from '../../../project/src/users/user.entity.js';
import { migrateTestDatabase } from '../../support/postgres.js';

const request = () =>
  AuditCorrelation.fromResponse({ getHeader: () => randomUUID() });

describe.skipIf(process.env.POSTGRES_TEST_PORT === undefined)(
  'Staff IAM PostgreSQL ordering and rollback',
  () => {
    let db: DataSource;
    const key = randomBytes(32);
    const envelopes = new StaffFactorEnvelopes({
      current: () => ({ version: 1, key }),
      find: () => key,
    });
    const config = {
      get: (name: string) =>
        name === 'AUTH0_STAFF_CLIENT_IDS' ? ['staff-client'] : ['staff-db'],
    } as unknown as ConfigService<Environment, true>;
    const sessionAuthority = new StaffSessionRevalidator(config);
    const audit = new AuditService();
    const totpSecret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';

    beforeAll(async () => {
      ({ db } = await migrateTestDatabase('min_ela_batch02_staff_test'));
    });
    afterAll(async () => {
      if (db?.isInitialized) await db.destroy();
    });

    async function bootstrapFixture() {
      const role = await db.manager.findOneByOrFail(RoleEntity, {
        code: RoleCode.ADMIN,
      });
      const id = randomUUID(),
        factorId = randomUUID();
      const now = await staffDatabaseTime(db.manager);
      const subject = `auth0|staff-${id}`;
      await db.manager.insert(StaffOnboardingEntity, {
        id,
        kind: 'BOOTSTRAP',
        state: 'OPEN',
        generation: '1',
        targetEmail: 'staff-fixture@example.test',
        targetPhone: '+963941234899',
        intendedRoleId: role.id,
        warehouseId: null,
        bootstrapOperatorRef: 'isolated-integration',
        issuedAt: now,
        createdAt: now,
        updatedAt: now,
        expiresAt: new Date(now.getTime() + 60_000),
        acceptedAt: now,
        providerSubject: subject,
        providerConnection: 'staff-db',
        providerClientId: 'staff-client',
        emailVerifiedAt: now,
        phoneVerifiedAt: now,
      });
      await db.manager.insert(AuthMfaFactorEntity, {
        id: factorId,
        onboardingId: id,
        onboardingGeneration: '1',
        factorGeneration: '1',
        status: 'VERIFIED',
        createdAt: now,
        enrolledAt: now,
        lastAcceptedStep: '2',
        ...envelopes.encrypt(
          {
            owner: 'onboarding',
            factorId,
            onboardingId: id,
            onboardingGeneration: '1',
            factorGeneration: '1',
          },
          Buffer.from(totpSecret, 'ascii'),
        ),
      });
      const browserId = randomUUID();
      const flow = {
        credential: `${browserId}.${randomBytes(32).toString('base64url')}`,
        state: {
          id: browserId,
          expiresAt: now.getTime() + 60_000,
          invitation: { id, generation: '1' },
          proven: {
            attemptId: randomUUID(),
            startedAt: now.getTime(),
            subject,
            clientId: 'staff-client',
            connection: 'staff-db',
            authenticatedAt: Math.floor(now.getTime() / 1000),
          },
        },
      } as BoundStaffFlow;
      return { id, flow, factorId, subject };
    }

    it('rolls back activation on Audit fault, then serializes duplicate attempts to one receipt and denies a different fingerprint', async () => {
      const fixture = await bootstrapFixture();
      const service = new StaffActivation(
        db,
        new StaffRecords(),
        envelopes,
        new InternalStaffReceipts(),
        sessionAuthority,
        audit,
      );
      const body = { firstName: 'Integration', lastName: 'Fixture' };
      const failure = vi
        .spyOn(audit, 'append')
        .mockRejectedValueOnce(new Error('mandatory Audit unavailable'));
      try {
        await expect(
          service.activate(fixture.flow, body, 'activation', request()),
        ).rejects.toThrow('mandatory Audit unavailable');
      } finally {
        failure.mockRestore();
      }
      expect(
        await db.manager.existsBy(UserEntity, { auth0Id: fixture.subject }),
      ).toBe(false);
      expect(
        await db.manager.findOneByOrFail(AuthMfaFactorEntity, {
          id: fixture.factorId,
        }),
      ).toMatchObject({
        onboardingId: fixture.id,
        status: 'VERIFIED',
      });
      const results = await Promise.all([
        service.activate(fixture.flow, body, 'activation', request()),
        service.activate(fixture.flow, body, 'activation', request()),
      ]);
      expect(results[0]).toEqual(results[1]);
      expect(
        await db.manager.countBy(AuditLogEntity, {
          action: 'BOOTSTRAP_ACTIVATED',
          entityId: fixture.id,
        }),
      ).toBe(1);
      expect(
        await db.manager.countBy(AuthSessionEntity, {
          userId: results[0].userId,
        }),
      ).toBe(0);
      await expect(
        service.activate(fixture.flow, body, 'distinct', request()),
      ).rejects.toMatchObject({ status: 409 });
    });

    it.skipIf(process.env.STAFF_TEST_REDIS_PORT === undefined)(
      'admits only one concurrent TOTP proof and revalidates the session through continuation and logout',
      async () => {
        const port = Number(process.env.STAFF_TEST_REDIS_PORT);
        if (
          !Number.isInteger(port) ||
          port <= 1024 ||
          port > 65535 ||
          port === 6379
        )
          throw new Error(
            'Staff tests require a dedicated loopback Redis port',
          );
        const redis = new Redis({
          host: '127.0.0.1',
          port,
          db: 15,
          password: process.env.STAFF_TEST_REDIS_PASSWORD,
          lazyConnect: true,
          maxRetriesPerRequest: 0,
          retryStrategy: () => null,
        });
        const ids: string[] = [];
        try {
          await redis.connect();
          const row = await db.manager.findOneByOrFail(StaffOnboardingEntity, {
            kind: 'BOOTSTRAP',
            state: 'ACTIVATED',
          });
          const userId = row.activatedUserId!;
          const account = await db.manager.findOneByOrFail(UserEntity, {
            id: userId,
          });
          const security = await db.manager.findOneByOrFail(
            AuthAccountSecurityEntity,
            { userId },
          );
          await db.transaction(async (manager) => {
            await lockAdminEligibility(manager);
            const accounts = new StaffAccountSecurity();
            expect(await accounts.countEligibleAdmins(manager)).toBe(1);
            await expect(
              accounts.assertElectiveAdminLossAllowed(manager, userId),
            ).rejects.toMatchObject({ code: 'LAST_ELIGIBLE_ADMIN' });
          });
          const portalOrigin = 'https://staff.example.test';
          const flows = new StaffBrowserFlows(
            { getClient: () => redis } as unknown as RedisService,
            { portalOrigin, csrfKey: randomBytes(32) },
          );
          const sessions = new StaffSessions(
            db,
            flows,
            sessionAuthority,
            new StaffSessionRecords(),
            new StaffFactorRecords(),
            envelopes,
            new StaffTotp(staffTotpLibrary),
            new InternalStaffReceipts(),
            audit,
            true,
          );
          const setCookie = vi.fn();
          const clearCookie = vi.fn();
          const response = {
            set: vi.fn(),
            cookie: setCookie,
            clearCookie,
          } as unknown as Response;
          const browserRequest = (
            method: string,
            headers: Request['headers'] = {},
          ) =>
            ({
              method,
              headers,
              host: 'staff.example.test',
              protocol: 'https',
            }) as Request;
          const fresh = await vi.waitFor(
            async () => {
              const now = await staffDatabaseTime(db.manager);
              expect(Math.floor(now.getTime() / 1000) * 1000).toBeGreaterThan(
                security.updatedAt.getTime(),
              );
              return now;
            },
            { timeout: 3000 },
          );
          async function loginAttempt() {
            const initial = await flows.browser(
              browserRequest('GET'),
              response,
              'context',
            );
            ids.push(initial.state.id);
            const proven = await flows.change(initial, {
              proven: {
                attemptId: randomUUID(),
                startedAt: fresh.getTime(),
                subject: account.auth0Id,
                clientId: 'staff-client',
                connection: 'staff-db',
                authenticatedAt: Math.floor(fresh.getTime() / 1000),
                account: {
                  userId,
                  securityGeneration: security.securityGeneration,
                  factorGeneration: security.factorGeneration,
                },
              },
            });
            const challenge = await sessions.challenge(proven);
            const flow = await flows.browser(
              browserRequest('POST', {
                cookie: `${staffFlowCookie}=${proven.credential}`,
                origin: portalOrigin,
                'x-csrf-token': flows.csrf(proven),
              }),
              response,
              'unsafe',
            );
            return { flow, challengeId: challenge.challengeId };
          }
          const attempts = await Promise.all([loginAttempt(), loginAttempt()]);
          const now = await staffDatabaseTime(db.manager);
          const epoch = Math.floor(now.getTime() / 30_000) * 30;
          const code = generateSync({ secret: totpSecret, epoch, digits: 6 });
          const outcomes = await Promise.allSettled(
            attempts.map(({ flow, challengeId }) =>
              sessions.verify(flow, challengeId, code, request()),
            ),
          );
          const admitted = outcomes.find(
            (outcome) => outcome.status === 'fulfilled',
          );
          expect(admitted).toBeDefined();
          expect(
            outcomes.filter((outcome) => outcome.status === 'rejected'),
          ).toMatchObject([{ reason: { code: 'MFA_REPLAY' } }]);
          const { credential, expiresAt, view } = admitted!.value;
          const factor = await db.manager.findOneByOrFail(AuthMfaFactorEntity, {
            userId,
            status: 'ACTIVE',
          });
          expect(factor.lastAcceptedStep).toBe(String(epoch / 30));
          expect(await db.manager.countBy(AuthSessionEntity, { userId })).toBe(
            1,
          );
          expect(
            await db.manager.countBy(AuditLogEntity, {
              entityId: userId,
              action: 'STAFF_TOTP_REPLAY_DENIED',
            }),
          ).toBe(1);
          sessions.issueCookie(response, credential, expiresAt);
          expect(setCookie).toHaveBeenLastCalledWith(
            staffSessionCookie,
            credential,
            {
              secure: true,
              httpOnly: true,
              sameSite: 'lax',
              path: '/',
              expires: expiresAt,
            },
          );
          const cookie = `${staffSessionCookie}=${credential}`;
          await expect(
            sessions.resolve(browserRequest('GET', { cookie }), response),
          ).resolves.toMatchObject({
            sessionId: view.sessionId,
            account: { id: userId },
          });
          await expect(
            sessions.inspect(
              browserRequest('POST', { cookie, origin: portalOrigin }),
              response,
              true,
            ),
          ).rejects.toMatchObject({ status: 403 });
          const headers = {
            cookie,
            origin: portalOrigin,
            'x-csrf-token': view.csrfToken,
          };
          await expect(
            sessions.inspect(
              browserRequest('POST', {
                ...headers,
                origin: 'https://other.example.test',
              }),
              response,
              true,
            ),
          ).rejects.toMatchObject({ status: 403 });
          await expect(
            sessions.resolve(
              browserRequest('GET', {
                cookie,
                authorization: 'Bearer fixture',
              }),
              response,
            ),
          ).rejects.toMatchObject({ status: 400 });
          await expect(
            sessions.inspect(browserRequest('POST', headers), response, true),
          ).resolves.toMatchObject({
            sessionId: view.sessionId,
            absoluteExpiresAt: view.absoluteExpiresAt,
          });
          await sessions.logout(
            browserRequest('DELETE', headers),
            response,
            request(),
          );
          expect(clearCookie).toHaveBeenLastCalledWith(
            staffSessionCookie,
            expect.objectContaining({ secure: true }),
          );
          await expect(
            sessions.resolve(browserRequest('GET', { cookie }), response),
          ).rejects.toMatchObject({ code: 'SESSION_REVOKED' });
        } finally {
          if (ids.length)
            await redis.del(...ids.map((id) => `min-ila:staff:flow:v1:${id}`));
          redis.disconnect();
        }
      },
    );

    it('rejects an attempt and a persisted session after a competing security transition commits', async () => {
      const row = await db.manager.findOneByOrFail(StaffOnboardingEntity, {
        kind: 'BOOTSTRAP',
        state: 'ACTIVATED',
      });
      const userId = row.activatedUserId!;
      const account = await db.manager.findOneOrFail(UserEntity, {
        where: { id: userId },
        relations: { role: true },
      });
      const sessionId = randomUUID();
      const started = await staffDatabaseTime(db.manager);
      const deadline = new Date(started.getTime() + 60_000);
      await db.transaction((manager) =>
        new StaffSessionRecords().persist(
          manager,
          {
            id: sessionId,
            userId,
            securityGeneration: '1',
            factorGeneration: '1',
            providerClientId: 'staff-client',
            providerConnection: 'staff-db',
            admittedAt: started,
            assuredAt: started,
            expiresAt: deadline,
            assuranceExpiresAt: deadline,
          },
          randomBytes(32),
        ),
      );
      const writer = db.createQueryRunner(),
        reader = db.createQueryRunner();
      let pending: Promise<unknown> | undefined;
      try {
        await writer.startTransaction('READ COMMITTED');
        await reader.startTransaction('READ COMMITTED');
        const [{ pid }] = (await reader.query(
          'SELECT pg_backend_pid() AS pid',
        )) as { pid: number }[];
        await lockAdminEligibility(writer.manager);
        const security = await writer.manager.findOneByOrFail(
          AuthAccountSecurityEntity,
          { userId },
        );
        await new StaffAccountSecurity().advanceGenerations(
          writer.manager,
          security,
          false,
        );
        pending = lockAdminEligibility(reader.manager);
        void pending.catch(() => undefined);
        await vi.waitFor(
          async () => {
            const [{ waiting }] = (await db.query(
              "SELECT EXISTS (SELECT 1 FROM pg_locks WHERE pid = $1 AND locktype = 'advisory' AND classid = 1296387137 AND objid = 1 AND objsubid = 2 AND NOT granted) AS waiting",
              [pid],
            )) as { waiting: boolean }[];
            expect(waiting).toBe(true);
          },
          { timeout: 3000 },
        );
        await writer.commitTransaction();
        await pending;
        await expect(
          assertStaffAttemptFence(
            reader.manager,
            userId,
            started.getTime(),
            Math.floor(started.getTime() / 1000),
          ),
        ).rejects.toMatchObject({ status: 401 });
        await expect(
          sessionAuthority.assertCurrent(reader.manager, {
            kind: 'staff-session',
            sessionId,
            account,
          }),
        ).rejects.toMatchObject({ status: 403 });
      } finally {
        if (writer.isTransactionActive) await writer.rollbackTransaction();
        await pending?.catch(() => undefined);
        if (reader.isTransactionActive) await reader.rollbackTransaction();
        await Promise.all([writer.release(), reader.release()]);
      }
    });

    it('commits Staff lifecycle effects and prevents a late unblock from undoing deactivation', async () => {
      const bootstrap = await db.manager.findOneByOrFail(
        StaffOnboardingEntity,
        {
          kind: 'BOOTSTRAP',
          state: 'ACTIVATED',
        },
      );
      const actorId = bootstrap.activatedUserId!;
      const actor = await db.manager.findOneOrFail(UserEntity, {
        where: { id: actorId },
        relations: { role: true },
      });
      const actorSecurity = await db.manager.findOneByOrFail(
        AuthAccountSecurityEntity,
        { userId: actorId },
      );
      const target = randomUUID();
      const targetSubject = `auth0|staff-${target}`;
      const now = await staffDatabaseTime(db.manager);
      const factorId = randomUUID();
      const sessionId = randomUUID();
      const deadline = new Date(now.getTime() + 120_000);
      const sessions = new StaffSessionRecords();
      const staff = new StaffRecords();
      await db.transaction(async (manager) => {
        await manager.insert(UserEntity, {
          id: target,
          roleId: actor.roleId,
          auth0Id: targetSubject,
          status: UserStatus.ACTIVE,
          firstName: 'Batch',
          lastName: 'Fixture',
          email: 'batch03-staff@example.test',
          phone: '+963941234898',
        });
        await staff.createProfile(manager, target, null, now);
        await manager.insert(AuthAccountSecurityEntity, {
          userId: target,
          providerState: 'ELIGIBLE',
          mfaEnrolledAt: now,
          emailVerifiedAt: now,
          phoneVerifiedAt: now,
          providerCheckedAt: now,
          updatedAt: now,
        });
        await manager.insert(AuthMfaFactorEntity, {
          id: factorId,
          userId: target,
          factorGeneration: '1',
          status: 'ACTIVE',
          lastAcceptedStep: '2',
          enrolledAt: now,
          createdAt: now,
          ...envelopes.encrypt(
            { owner: 'user', userId: target, factorId, factorGeneration: '1' },
            randomBytes(20),
          ),
        });
        await sessions.persist(
          manager,
          {
            id: sessionId,
            userId: actorId,
            securityGeneration: actorSecurity.securityGeneration,
            factorGeneration: actorSecurity.factorGeneration,
            providerClientId: 'staff-client',
            providerConnection: 'staff-db',
            admittedAt: now,
            assuredAt: now,
            expiresAt: deadline,
            assuranceExpiresAt: deadline,
          },
          randomBytes(32),
        );
      });
      const roles = new RolesService(
        db.getRepository(RoleEntity),
        db.getRepository(RolePermissionEntity),
      );
      const access = new GeographyAccessService(
        {} as UsersService,
        roles,
        sessionAuthority,
      );
      const idempotency = new IdempotencyService();
      const security = new StaffAccountSecurity();
      const intents = new ProviderIntents();
      const warehouse = new WarehouseReferences(
        db.getRepository(WarehouseEntity),
        idempotency,
        access,
        audit,
        staff,
      );
      const accounts = new AdminAccounts(
        db,
        access,
        idempotency,
        warehouse,
        security,
        sessions,
        intents,
        audit,
      );
      const authentication = {
        kind: 'staff-session',
        sessionId,
        account: actor,
      } as const;
      let late = false;
      let announceDispatch!: () => void;
      let finishDispatch!: () => void;
      const started = new Promise<void>((resolve) => {
        announceDispatch = resolve;
      });
      const confirmed = new Promise<void>((resolve) => {
        finishDispatch = resolve;
      });
      const port: StaffProviderPort = {
        acceptsStaffBinding: () => false,
        async execute(effect) {
          expect(effect).toMatchObject({ subject: targetSubject });
          await db.transaction(async (manager) => {
            const [{ available }] = (await manager.query(
              'SELECT pg_try_advisory_xact_lock(1296387137, 1) AS available',
            )) as { available: boolean }[];
            expect(available).toBe(true);
          });
          if (late && effect.kind === 'UNBLOCK_STAFF') {
            announceDispatch();
            await confirmed;
          }
          return { kind: 'confirmed' };
        },
      };
      const worker = new ProviderOperationWorker(
        db,
        audit,
        port,
        true,
        sessions,
        intents,
      );
      const suspend = (key: string) =>
        accounts.mutate(
          target,
          { kind: 'suspendStaff', reason: 'SECURITY' },
          key,
          authentication,
          request(),
        );
      const reactivate = (key: string) =>
        accounts.mutate(
          target,
          { kind: 'reactivateStaff', reason: 'POLICY' },
          key,
          authentication,
          request(),
        );
      await expect(suspend('suspend-1')).resolves.toMatchObject({
        status: 'SUSPENDED',
        providerOperation: 'QUEUED',
      });
      await expect(reactivate('before-revocation')).rejects.toMatchObject({
        status: 409,
      });
      await expect(worker.runBatch()).resolves.toBe(1);
      await expect(worker.runBatch()).resolves.toBe(1);
      await expect(reactivate('unblock-1')).resolves.toMatchObject({
        status: 'SUSPENDED',
      });
      await expect(worker.runBatch()).resolves.toBe(1);
      await expect(accounts.getStaff(target)).resolves.toMatchObject({
        status: 'ACTIVE',
        providerOperation: 'CONFIRMED',
      });

      await suspend('suspend-2');
      await worker.runBatch();
      await worker.runBatch();
      await reactivate('unblock-2');
      late = true;
      const reconcile = worker.runBatch();
      try {
        await started;
        await expect(
          accounts.mutate(
            target,
            { kind: 'deactivateStaff', reason: 'EMPLOYMENT' },
            'terminal',
            authentication,
            request(),
          ),
        ).resolves.toMatchObject({ status: 'DEACTIVATED' });
      } finally {
        finishDispatch();
        await reconcile;
      }
      await expect(accounts.getStaff(target)).resolves.toMatchObject({
        status: 'DEACTIVATED',
      });
    }, 20_000);
  },
);
