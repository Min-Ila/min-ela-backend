import { randomBytes, randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import type { DataSource, EntityManager } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';
import {
  AuditCorrelation,
  userAuditContext,
} from '../../../project/src/audit/audit-event.js';
import { AuditService } from '../../../project/src/audit/audit.service.js';
import { projectAuditEvent } from '../../../project/src/audit/audit-projections.js';
import { StaffSessionRevalidator } from '../../../project/src/auth/staff-session-revalidator.js';
import type {
  BoundStaffFlow,
  StaffBrowserFlows,
} from '../../../project/src/auth/staff-browser-flows.js';
import { StaffSessions } from '../../../project/src/auth/staff-sessions.js';
import { AuthAccountSecurityEntity } from '../../../project/src/auth/staff-security/auth-account-security.entity.js';
import { AuthMfaFactorEntity } from '../../../project/src/auth/staff-security/auth-mfa-factor.entity.js';
import { AuthSessionEntity } from '../../../project/src/auth/staff-security/auth-session.entity.js';
import { StaffFactorEnvelopes } from '../../../project/src/auth/staff-security/staff-factor-envelopes.js';
import { StaffFactorRecords } from '../../../project/src/auth/staff-security/staff-security-records.module.js';
import {
  StaffSessionRecords,
  staffSessionDigest,
} from '../../../project/src/auth/staff-security/staff-session-records.service.js';
import { parseStaffCredential } from '../../../project/src/auth/staff-browser.js';
import {
  StaffTotp,
  type StaffTotpLibrary,
} from '../../../project/src/auth/staff-security/staff-totp.js';
import type { Environment } from '../../../project/src/config/env.validation.js';
import { InternalStaffReceipts } from '../../../project/src/idempotency/internal-staff-receipts.js';
import { IdempotencyKeyEntity } from '../../../project/src/idempotency/idempotency-key.entity.js';
import {
  OtpService,
  type StaffContactOtp,
} from '../../../project/src/otp/otp.service.js';
import type { RedisService } from '../../../project/src/redis/redis.service.js';
import { RoleCode } from '../../../project/src/roles/role-code.enum.js';
import { RoleEntity } from '../../../project/src/roles/role.entity.js';
import type { SmsProvider } from '../../../project/src/sms/sms-provider.interface.js';
import { StaffActivation } from '../../../project/src/staff-onboarding/staff-activation.js';
import { StaffOnboardingEntity } from '../../../project/src/staff-onboarding/staff-onboarding.entity.js';
import { StaffProfileEntity } from '../../../project/src/staff-records/staff-profile.entity.js';
import { StaffRecords } from '../../../project/src/staff-records/staff-records.module.js';
import { UserEntity } from '../../../project/src/users/user.entity.js';
import { UserStatus } from '../../../project/src/users/user-status.enum.js';

const request = () =>
  AuditCorrelation.fromResponse({ getHeader: () => randomUUID() });
const providerConfig = {
  get: (name: string) =>
    name === 'AUTH0_STAFF_CLIENT_IDS' ? ['staff-client'] : ['staff-db'],
} as unknown as ConfigService<Environment, true>;
const now = new Date('2026-01-01T00:00:00Z');

describe('Staff Audit privacy', () => {
  it('rejects private Staff invitation Audit payload fields', () => {
    const event = {
      ...userAuditContext(randomUUID(), request()),
      eventCategory: 'SECURITY',
      action: 'STAFF_INVITATION_REVOKED',
      entityType: 'staff_onboarding',
      entityId: randomUUID(),
      reasonCode: 'INVITATION_REVOCATION',
      afterValue: {
        role: RoleCode.ADMIN,
        warehouseId: null,
        state: 'REVOKED',
        reason: 'SECURITY',
      },
    };
    expect(projectAuditEvent(event).afterValue).toEqual(event.afterValue);
    for (const field of ['email', 'subject', 'token', 'factorSecret'])
      expect(() =>
        projectAuditEvent({
          ...event,
          afterValue: { ...event.afterValue, [field]: 'private' },
        }),
      ).toThrow('Invalid typed audit event');
  });
});

describe('Staff contact and TOTP proof policies', () => {
  it('uses distinct Staff email and phone namespaces and binds OTP to the browser and login attempt', async () => {
    const command = vi
      .fn()
      .mockResolvedValueOnce('reserved')
      .mockResolvedValueOnce('reserved')
      .mockResolvedValueOnce(0);
    const redis = {
      getClient: () => ({ eval: command }),
    } as unknown as RedisService;
    const config = {
      getOrThrow: () => 'a'.repeat(64),
    } as unknown as ConfigService;
    const sms = { sendOtp: vi.fn() } as unknown as SmsProvider;
    const notify = vi.fn();
    const otp = new OtpService(config, redis, sms);
    const binding: StaffContactOtp = {
      onboardingId: randomUUID(),
      browserId: randomUUID(),
      loginAttemptId: randomUUID(),
      generation: '1',
      subject: 'auth0|fixture',
      purpose: 'EMAIL',
      contact: 'fixture@example.test',
      expiresAt: Date.now() + 30_000,
    };
    await otp.sendStaffContactOtp(binding, notify);
    await otp.sendStaffContactOtp(
      { ...binding, purpose: 'PHONE', contact: '+963941234567' },
      notify,
    );
    expect(notify).toHaveBeenCalledExactlyOnceWith(
      binding.contact,
      expect.stringMatching(/^\d{6}$/),
    );
    expect(sms.sendOtp).toHaveBeenCalledExactlyOnceWith(
      '+963941234567',
      expect.stringMatching(/^\d{6}$/),
    );
    await expect(
      otp.verifyStaffContactOtp(
        { ...binding, browserId: randomUUID() },
        '123456',
      ),
    ).rejects.toMatchObject({ code: 'INVALID_OR_EXPIRED_OTP' });
    expect(command.mock.calls[0][2]).toContain(':staff:email:challenge:');
    expect(command.mock.calls[1][2]).toContain(':staff:phone:challenge:');
    expect(command.mock.calls[2][2]).not.toBe(command.mock.calls[0][2]);
  });

  it('allows only three exact 30-second TOTP steps and denies ambiguous matches', async () => {
    const verify = vi
      .fn<StaffTotpLibrary['verify']>()
      .mockImplementation(async ({ epoch }) => ({ valid: epoch === 30 }));
    const totp = new StaffTotp({
      verify,
      generateSecret: () => '',
      generateURI: () => '',
    });
    const secret = Buffer.from('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    await expect(
      totp.matchingStep(secret, '123456', new Date(31_000)),
    ).resolves.toBe('1');
    expect(verify.mock.calls.map(([options]) => options.epoch)).toEqual([
      0, 30, 60,
    ]);
    expect(
      verify.mock.calls.every(
        ([options]) => options.epochTolerance === 0 && options.digits === 6,
      ),
    ).toBe(true);
    verify.mockResolvedValue({ valid: true });
    await expect(
      totp.matchingStep(secret, '123456', new Date(31_000)),
    ).resolves.toBeNull();
    expect(() => new StaffTotp().setup()).toThrow('Staff TOTP is unavailable');
  });
});

describe('Shared transactional Staff session checks', () => {
  const id = randomUUID(),
    sessionId = randomUUID();
  const role = { id: 1, code: RoleCode.ADMIN };
  function fixture(overrides: Partial<AuthSessionEntity> = {}) {
    const account = {
      id,
      status: UserStatus.ACTIVE,
      roleId: role.id,
      auth0Id: 'auth0|fixture',
      role,
    } as UserEntity;
    const data = new Map<unknown, unknown>([
      [UserEntity, account],
      [RoleEntity, role],
      [StaffProfileEntity, { warehouseId: null }],
      [
        AuthAccountSecurityEntity,
        {
          userId: id,
          emailVerifiedAt: now,
          phoneVerifiedAt: now,
          providerCheckedAt: now,
          providerState: 'ELIGIBLE',
          recoveryMarkerId: null,
          securityGeneration: '1',
          factorGeneration: '1',
        },
      ],
      [
        AuthMfaFactorEntity,
        {
          enrolledAt: now,
          keyVersion: 1,
          secretEnvelope: randomBytes(48),
          lastAcceptedStep: '1',
        },
      ],
      [
        AuthSessionEntity,
        {
          id: sessionId,
          userId: id,
          securityGeneration: '1',
          factorGeneration: '1',
          providerClientId: 'staff-client',
          providerConnection: 'staff-db',
          revokedAt: null,
          lastActivityAt: now,
          expiresAt: new Date(now.getTime() + 8 * 60 * 60_000),
          assuranceExpiresAt: new Date(now.getTime() + 8 * 60 * 60_000),
          ...overrides,
        },
      ],
    ]);
    const findOne = vi.fn(async (entity) => data.get(entity));
    const query = vi.fn().mockResolvedValue([{ now }]);
    const manager = {
      findOne,
      query,
      queryRunner: { isTransactionActive: true },
    } as unknown as EntityManager;
    return { account, findOne, query, manager };
  }

  it('rechecks provider, security, factor and session under the caller transaction before accepting', async () => {
    const { account, findOne, query, manager } = fixture();
    const auth = new StaffSessionRevalidator(providerConfig);
    await expect(
      auth.assertCurrent(manager, {
        kind: 'staff-session',
        account,
        sessionId,
      }),
    ).resolves.toBeUndefined();
    expect(findOne.mock.calls.map(([entity]) => entity)).toEqual([
      UserEntity,
      RoleEntity,
      StaffProfileEntity,
      AuthAccountSecurityEntity,
      AuthMfaFactorEntity,
      AuthSessionEntity,
    ]);
    expect(query).toHaveBeenCalledExactlyOnceWith(
      'SELECT clock_timestamp() AS now',
    );
    query.mockResolvedValue([{ now: new Date(now.getTime() + 30 * 60_000) }]);
    await expect(
      auth.assertCurrent(manager, {
        kind: 'staff-session',
        account,
        sessionId,
      }),
    ).rejects.toMatchObject({ status: 403 });
  });

  it.each([
    { securityGeneration: '2' },
    { providerConnection: 'customer-db' },
    { revokedAt: now },
  ])(
    'rejects a stale or wrong-mechanism persisted session (%o)',
    async (overrides) => {
      const { account, manager } = fixture(overrides);
      await expect(
        new StaffSessionRevalidator(providerConfig).assertCurrent(manager, {
          kind: 'staff-session',
          account,
          sessionId,
        }),
      ).rejects.toMatchObject({ status: 403 });
    },
  );
});

describe('Staff activation transaction', () => {
  function fixture() {
    const id = randomUUID(),
      factorId = randomUUID(),
      attemptId = randomUUID();
    const key = randomBytes(32),
      subject = 'auth0|fixture';
    const originalSecret = randomBytes(20);
    const envelopes = new StaffFactorEnvelopes({
      current: () => ({ version: 1, key }),
      find: () => key,
    });
    const envelope = envelopes.encrypt(
      {
        owner: 'onboarding',
        onboardingId: id,
        onboardingGeneration: '1',
        factorGeneration: '1',
        factorId,
      },
      originalSecret,
    );
    const browserId = randomUUID();
    const flow = {
      credential: `${browserId}.${randomBytes(32).toString('base64url')}`,
      state: {
        id: browserId,
        expiresAt: now.getTime() + 5000,
        invitation: { id, generation: '1' },
        proven: {
          attemptId,
          startedAt: now.getTime() - 3000,
          subject,
          clientId: 'staff-client',
          connection: 'staff-db',
        },
      },
    } as BoundStaffFlow;
    let onboarding = {
      id,
      kind: 'INVITATION',
      state: 'OPEN',
      generation: '1',
      intendedRoleId: 1,
      expiresAt: new Date(now.getTime() + 10_000),
      acceptedAt: new Date(now.getTime() - 3000),
      targetEmail: 'fixture@example.test',
      targetPhone: '+963941234567',
      warehouseId: null,
      providerSubject: subject,
      providerClientId: 'staff-client',
      providerConnection: 'staff-db',
      emailVerifiedAt: now,
      phoneVerifiedAt: now,
    };
    let factor = {
      id: factorId,
      factorGeneration: '1',
      status: 'VERIFIED',
      enrolledAt: now,
      lastAcceptedStep: '10',
      ...envelope,
    };
    let receipt:
      | {
          id: string;
          requestHash: unknown;
          userId: unknown;
          responseBody: unknown;
        }
      | undefined;
    let inserted: unknown[] = [];
    const audit = new AuditService();
    const append = vi.spyOn(audit, 'append').mockResolvedValue(undefined);
    const manager = {
      queryRunner: { isTransactionActive: true },
      query: vi.fn(async (sql: string, bindings?: readonly unknown[]) => {
        if (sql.includes(' AS now')) return [{ now }];
        if (sql.includes(' AS conflict'))
          return [{ conflict: false, has_staff: false }];
        if (sql.includes('INSERT INTO idempotency_keys')) {
          receipt = {
            id: randomUUID(),
            requestHash: bindings?.[3],
            userId: bindings?.[4],
            responseBody: bindings?.[5],
          };
          return [{ id: receipt.id }];
        }
        return [];
      }),
      findOne: vi.fn(async (entity) =>
        entity === StaffOnboardingEntity ? onboarding : factor,
      ),
      findOneBy: vi.fn(async (entity) =>
        entity === RoleEntity
          ? { id: 1, code: RoleCode.ADMIN }
          : entity === IdempotencyKeyEntity
            ? receipt
            : factor,
      ),
      findOneByOrFail: vi.fn(async () => ({ employeeNo: '9007199254740993' })),
      insert: vi.fn(async (entity) => {
        inserted.push(entity);
      }),
      update: vi.fn(async (entity, _id, changes) => {
        if (entity === StaffOnboardingEntity)
          onboarding = { ...onboarding, ...changes };
        if (entity === AuthMfaFactorEntity) factor = { ...factor, ...changes };
      }),
    };
    const db = {
      transaction: async (
        _mode: string,
        run: (manager: unknown) => Promise<unknown>,
      ) => {
        const snapshot = {
          onboarding,
          factor,
          receipt,
          inserted: [...inserted],
        };
        try {
          return await run(manager);
        } catch (error) {
          ({ onboarding, factor, receipt, inserted } = snapshot);
          throw error;
        }
      },
    } as unknown as DataSource;
    const service = new StaffActivation(
      db,
      new StaffRecords(),
      envelopes,
      new InternalStaffReceipts(),
      new StaffSessionRevalidator(providerConfig),
      audit,
    );
    return {
      flow,
      service,
      append,
      envelopes,
      originalSecret,
      manager,
      factor: () => factor,
      onboarding: () => onboarding,
      inserted: () => inserted,
      receipt: () => receipt,
    };
  }

  const body = { firstName: 'Staff', lastName: 'Fixture' };
  it('transfers and re-encrypts the exact factor, writes only a minimal replay and issues no session', async () => {
    const test = fixture();
    const result = await test.service.activate(
      test.flow,
      body,
      'same-key',
      request(),
    );
    expect(result).toEqual({
      userId: expect.any(String),
      employeeNumber: '9007199254740993',
    });
    expect(test.inserted()).toEqual([
      UserEntity,
      StaffProfileEntity,
      AuthAccountSecurityEntity,
    ]);
    expect(test.onboarding()).toMatchObject({
      state: 'ACTIVATED',
      targetEmail: null,
      providerSubject: null,
    });
    const factor = test.factor();
    expect(factor).toMatchObject({
      userId: result.userId,
      onboardingId: null,
      status: 'ACTIVE',
      lastAcceptedStep: '10',
    });
    expect(
      test.envelopes.decrypt(
        {
          owner: 'user',
          userId: result.userId,
          factorId: factor.id,
          factorGeneration: '1',
        },
        factor.keyVersion,
        factor.secretEnvelope,
      ),
    ).toEqual(test.originalSecret);
    expect(test.receipt()?.responseBody).toEqual(result);
    await expect(
      test.service.activate(test.flow, body, 'same-key', request()),
    ).resolves.toEqual(result);
    await expect(
      test.service.activate(test.flow, body, 'other-key', request()),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      test.service.activate(
        { ...test.flow, state: { ...test.flow.state, id: randomUUID() } },
        body,
        'same-key',
        request(),
      ),
    ).rejects.toMatchObject({ status: 409 });
    expect(test.append).toHaveBeenCalledOnce();
  });

  it('rolls back every activation write when mandatory Audit fails', async () => {
    const test = fixture();
    test.append.mockRejectedValueOnce(new Error('Audit unavailable'));
    await expect(
      test.service.activate(test.flow, body, 'same-key', request()),
    ).rejects.toThrow('Audit unavailable');
    expect(test.inserted()).toEqual([]);
    expect(test.onboarding().state).toBe('OPEN');
    expect(test.factor().status).toBe('VERIFIED');
    expect(test.receipt()).toBeUndefined();
  });
});

describe('Staff TOTP session admission', () => {
  function fixture(released = true) {
    const userId = randomUUID(),
      factorId = randomUUID(),
      attemptId = randomUUID(),
      challengeId = randomUUID();
    const key = randomBytes(32);
    const envelopes = new StaffFactorEnvelopes({
      current: () => ({ version: 1, key }),
      find: () => key,
    });
    let factor = {
      id: factorId,
      factorGeneration: '1',
      lastAcceptedStep: '10',
      ...envelopes.encrypt(
        { owner: 'user', userId, factorGeneration: '1', factorId },
        Buffer.from('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'),
      ),
    };
    const staff = new StaffSessionRevalidator(providerConfig);
    vi.spyOn(staff, 'readEligibleAccount').mockImplementation(async () => ({
      account: {
        id: userId,
        auth0Id: 'auth0|fixture',
        role: { code: RoleCode.ADMIN },
      } as UserEntity,
      factor: factor as AuthMfaFactorEntity,
      security: {
        securityGeneration: '1',
        factorGeneration: '1',
      } as AuthAccountSecurityEntity,
    }));
    const flow = {
      state: {
        id: randomUUID(),
        expiresAt: now.getTime() + 6000,
        challenge: {
          id: challengeId,
          expiresAt: now.getTime() + 5000,
          failures: 0,
          purpose: 'ADMISSION',
        },
        proven: {
          subject: 'auth0|fixture',
          clientId: 'staff-client',
          connection: 'staff-db',
          authenticatedAt: Math.floor(now.getTime() / 1000) - 2,
          startedAt: now.getTime() - 3000,
          attemptId,
          account: { userId, securityGeneration: '1', factorGeneration: '1' },
        },
      },
    } as BoundStaffFlow;
    const flows = {
      change: vi.fn(),
      policy: () => ({ csrfKey: key }),
    } as unknown as StaffBrowserFlows;
    const totp = new StaffTotp();
    vi.spyOn(totp, 'matchingStep').mockResolvedValue('11');
    const audit = new AuditService();
    const append = vi.spyOn(audit, 'append').mockResolvedValue(undefined);
    let receipt:
      | {
          id: string;
          requestHash: unknown;
          userId: unknown;
          responseBody: null;
        }
      | undefined;
    let persisted: Partial<AuthSessionEntity> | undefined;
    const manager = {
      queryRunner: { isTransactionActive: true },
      query: vi.fn(async (sql: string, params?: unknown[]) => {
        if (sql.includes(' AS now')) return [{ now }];
        if (sql.includes(' AS current')) return [{ current: true }];
        if (sql.includes('INSERT INTO idempotency_keys')) {
          receipt = {
            id: randomUUID(),
            requestHash: params?.[3],
            userId,
            responseBody: null,
          };
          return [{ id: receipt.id }];
        }
        return [];
      }),
      findOneBy: vi.fn(async () => receipt),
      update: vi.fn(async (_entity, _selector, change) => {
        factor = { ...factor, ...change };
        return { affected: 1 };
      }),
      insert: vi.fn(async (_entity, data: Partial<AuthSessionEntity>) => {
        persisted = data;
      }),
    };
    const db = {
      transaction: async (
        _mode: string,
        run: (manager: unknown) => Promise<unknown>,
      ) => {
        const snapshot = { factor, receipt, persisted };
        try {
          return await run(manager);
        } catch (error) {
          ({ factor, receipt, persisted } = snapshot);
          throw error;
        }
      },
    } as unknown as DataSource;
    const service = new StaffSessions(
      db,
      flows,
      staff,
      new StaffSessionRecords(),
      new StaffFactorRecords(),
      envelopes,
      totp,
      new InternalStaffReceipts(),
      audit,
      released ? true : undefined,
    );
    return {
      service,
      flow,
      challengeId,
      append,
      persisted: () => persisted,
      factor: () => factor,
      receipt: () => receipt,
    };
  }

  it('persists the checkpoint and digest atomically, bounds deadlines and denies a lost-response replay', async () => {
    const test = fixture();
    const result = await test.service.verify(
      test.flow,
      test.challengeId,
      '123456',
      request(),
    );
    const { id, secret } = parseStaffCredential(result.credential);
    expect(test.persisted()).toMatchObject({
      id,
      tokenHash: staffSessionDigest(id, secret),
      lastActivityAt: now,
      expiresAt: new Date(now.getTime() + 8 * 60 * 60_000),
      assuranceExpiresAt: new Date(now.getTime() + 8 * 60 * 60_000),
    });
    expect(test.persisted()).not.toHaveProperty('credential');
    expect(test.factor().lastAcceptedStep).toBe('11');
    expect(test.receipt()?.responseBody).toBeNull();
    await expect(
      test.service.verify(test.flow, test.challengeId, '123456', request()),
    ).rejects.toMatchObject({ code: 'LOGIN_ATTEMPT_CONSUMED' });
    expect(test.append).toHaveBeenCalledOnce();
  });

  it('keeps the checkpoint, receipt and session unchanged when admission Audit fails', async () => {
    const test = fixture();
    test.append.mockRejectedValueOnce(
      new Error('required admission Audit failed'),
    );
    await expect(
      test.service.verify(test.flow, test.challengeId, '123456', request()),
    ).rejects.toThrow('required admission Audit failed');
    expect(test.persisted()).toBeUndefined();
    expect(test.receipt()).toBeUndefined();
    expect(test.factor().lastAcceptedStep).toBe('10');
  });

  it('keeps admission closed without a release provider even if the other ports exist', async () => {
    const test = fixture(false);
    await expect(
      test.service.verify(test.flow, test.challengeId, '123456', request()),
    ).rejects.toMatchObject({ status: 403 });
    expect(test.persisted()).toBeUndefined();
    expect(test.append).not.toHaveBeenCalled();
  });
});
