import { randomUUID } from 'node:crypto';
import type { EntityManager } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';
import {
  AdminAccounts,
  assignWarehouse,
  staffQuery,
  suspendCustomer,
} from '../../../project/src/admin/admin-accounts.service.js';
import {
  AdminRecovery,
  type RecoveryApproval,
} from '../../../project/src/admin/admin-recovery.service.js';
import { AuditCorrelation } from '../../../project/src/audit/audit-event.js';
import { AuthAccountSecurityEntity } from '../../../project/src/auth/staff-security/auth-account-security.entity.js';
import { AuthMfaFactorEntity } from '../../../project/src/auth/staff-security/auth-mfa-factor.entity.js';
import { StaffAccountSecurity } from '../../../project/src/auth/staff-security/staff-account-security.service.js';
import { RoleCode } from '../../../project/src/roles/role-code.enum.js';
import { StaffProfileEntity } from '../../../project/src/staff-records/staff-profile.entity.js';
import { UserStatus } from '../../../project/src/users/user-status.enum.js';
import { UserEntity } from '../../../project/src/users/user.entity.js';

const auditRequest = () =>
  AuditCorrelation.fromResponse({ getHeader: () => randomUUID() });
const activeStaff = {
  id: randomUUID(),
  roleId: 1,
  role: { code: RoleCode.ADMIN, id: 1 },
  status: UserStatus.ACTIVE,
  auth0Id: `auth0|staff-${randomUUID()}`,
} as UserEntity;
const auth = {
  kind: 'staff-session',
  sessionId: randomUUID(),
  account: activeStaff,
} as const;

function mockTransaction() {
  const events: string[] = [];
  const manager = {
    queryRunner: { isTransactionActive: true },
    query: vi.fn(),
    findOne: vi.fn(),
    findOneBy: vi.fn(),
    update: vi.fn(),
    find: vi.fn(),
    existsBy: vi.fn(),
  };
  const db = {
    manager,
    query: manager.query,
    transaction: vi.fn(
      async (_isolation, callback: (manager: unknown) => Promise<unknown>) => {
        try {
          const result = await callback(manager);
          events.push('commit');
          return result;
        } catch (error) {
          events.push('rollback');
          throw error;
        }
      },
    ),
  };

  return { db, manager, events };
}

function accountsFixture(role = RoleCode.OPERATIONS) {
  const { db, manager, events } = mockTransaction();
  const target = {
    id: randomUUID(),
    roleId: 2,
    role: { id: 2, code: role },
    auth0Id: `auth0|staff-${randomUUID()}`,
    status: UserStatus.ACTIVE,
  } as UserEntity;
  const profile = { userId: target.id, warehouseId: randomUUID() };
  const eligibility = {
    lock: vi
      .fn()
      .mockResolvedValue({ userId: target.id, securityGeneration: '9' }),
    advanceGenerations: vi.fn(async () => {
      events.push('fence');
    }),
    assertElectiveAdminLossAllowed: vi.fn(),
  };
  const permissions = {
    requireCurrentAdmin: vi.fn(async () => {
      events.push('authorize');
      return activeStaff.id;
    }),
  };
  const receipts = {
    identifyForUser: vi.fn(),
    begin: vi.fn(async () => {
      events.push('reserve');
      return { id: randomUUID() };
    }),
    assertMatchingRequest: vi.fn(),
    response: vi.fn(),
    complete: vi.fn(async () => {
      events.push('receipt');
    }),
  };
  const provider = {
    enqueueDirection: vi.fn(async () => {
      events.push('provider');
    }),
    enqueueReactivation: vi.fn(async () => {
      events.push('provider');
      return { operationId: randomUUID(), queued: true };
    }),
  };
  const warehouses = {
    lockAssignmentRows: vi.fn(async () => {
      events.push('warehouses');
    }),
    lockAssignableWarehouse: vi.fn(),
  };
  const sessions = {
    revoke: vi.fn(async () => {
      events.push('revoke');
      return 1;
    }),
  };
  const audit = {
    append: vi.fn(async () => {
      events.push('audit');
    }),
  };
  manager.query.mockImplementation(async (sql: string) => {
    if (sql.includes('pg_advisory')) events.push('advisory');
    else if (sql.includes('FOR UPDATE')) events.push('users');
    else if (sql.includes(' AS state')) return [{ state: 'QUEUED' }];
    else if (sql.includes('staff_profiles p'))
      return [
        {
          id: target.id,
          first_name: 'A',
          last_name: 'B',
          created_at: new Date(0),
          status: target.status,
          role,
          employee_no: '9007199254740993',
          warehouse_id: profile.warehouseId,
          provider_work: 'NONE',
        },
      ];
    return [];
  });
  manager.findOne.mockImplementation((entity) =>
    entity === UserEntity
      ? target
      : entity === StaffProfileEntity
        ? profile
        : entity === AuthMfaFactorEntity
          ? {
              secretEnvelope: Buffer.from('encrypted'),
              enrolledAt: new Date(),
              keyVersion: 1,
              lastAcceptedStep: '15',
            }
          : null,
  );
  manager.findOneBy.mockResolvedValue(profile);
  manager.update.mockImplementation(async () => {
    events.push('update');
    return { affected: 1 };
  });
  const accounts = new AdminAccounts(
    ...([
      db,
      permissions,
      receipts,
      warehouses,
      eligibility,
      sessions,
      provider,
      audit,
    ] as unknown as ConstructorParameters<typeof AdminAccounts>),
  );
  return {
    accounts,
    target,
    profile,
    manager,
    events,
    eligibility,
    permissions,
    receipts,
    provider,
    sessions,
    audit,
  };
}

describe('administrative account commands', () => {
  it('commits Customer suspension with local denial before either provider operation can run', async () => {
    const fixture = accountsFixture(RoleCode.CUSTOMER);
    await expect(
      fixture.accounts.mutate(
        fixture.target.id,
        { kind: 'suspendCustomer', reason: 'POLICY' },
        'one',
        auth,
        auditRequest(),
      ),
    ).resolves.toEqual({
      id: fixture.target.id,
      status: 'SUSPENDED',
      providerOperation: 'QUEUED',
    });
    expect(fixture.events).toEqual([
      'advisory',
      'reserve',
      'warehouses',
      'users',
      'authorize',
      'update',
      'provider',
      'audit',
      'receipt',
      'commit',
    ]);
    expect(fixture.permissions.requireCurrentAdmin).toHaveBeenCalledWith(
      fixture.manager,
      auth,
      'users.status.update',
    );
    expect(fixture.eligibility.lock).not.toHaveBeenCalled();
    expect(fixture.sessions.revoke).not.toHaveBeenCalled();
    expect(
      suspendCustomer.safeParse({
        reason: 'POLICY',
        acknowledgeNoReactivation: false,
      }).success,
    ).toBe(false);
  });

  it('requires current permission even for a completed idempotency receipt', async () => {
    const fixture = accountsFixture();
    fixture.receipts.response.mockReturnValue({
      body: { opaque: 'previously-authorized-response' },
    });
    fixture.permissions.requireCurrentAdmin.mockRejectedValue(
      new Error('revoked grant'),
    );
    await expect(
      fixture.accounts.mutate(
        fixture.target.id,
        { kind: 'suspendStaff', reason: 'SECURITY' },
        'one',
        auth,
        auditRequest(),
      ),
    ).rejects.toThrow('revoked grant');
    expect(fixture.receipts.response).not.toHaveBeenCalled();
    expect(fixture.events.at(-1)).toBe('rollback');
  });

  it('binds Staff authority, advances the fence, revokes sessions and rolls back on missing Audit', async () => {
    const fixture = accountsFixture();
    fixture.audit.append.mockRejectedValue(new Error('Audit unavailable'));
    await expect(
      fixture.accounts.mutate(
        fixture.target.id,
        { kind: 'deactivateStaff', reason: 'EMPLOYMENT' },
        'one',
        auth,
        auditRequest(),
      ),
    ).rejects.toThrow('Audit unavailable');
    expect(fixture.events).toEqual([
      'advisory',
      'reserve',
      'warehouses',
      'users',
      'authorize',
      'update',
      'fence',
      'revoke',
      'provider',
      'rollback',
    ]);
    expect(fixture.receipts.complete).not.toHaveBeenCalled();
  });

  it('denies Customer targets through the Staff namespace before any effects', async () => {
    const fixture = accountsFixture(RoleCode.CUSTOMER);
    await expect(
      fixture.accounts.mutate(
        fixture.target.id,
        { kind: 'suspendStaff', reason: 'POLICY' },
        'one',
        auth,
        auditRequest(),
      ),
    ).rejects.toMatchObject({ status: 404 });
    expect(fixture.manager.update).not.toHaveBeenCalled();
    expect(fixture.provider.enqueueDirection).not.toHaveBeenCalled();
  });

  it('returns a string bigint and completes a same-assignment request without mutation or Audit', async () => {
    const fixture = accountsFixture();
    const command = {
      kind: 'warehouse',
      warehouseId: fixture.profile.warehouseId,
      reason: 'OPERATIONS',
    } as const;
    await expect(
      fixture.accounts.mutate(
        fixture.target.id,
        command,
        'one',
        auth,
        auditRequest(),
      ),
    ).resolves.toMatchObject({
      employeeNumber: '9007199254740993',
      warehouseId: command.warehouseId,
    });
    expect(fixture.manager.update).not.toHaveBeenCalled();
    expect(fixture.audit.append).not.toHaveBeenCalled();
    expect(fixture.receipts.complete).toHaveBeenCalledTimes(1);
    expect(
      assignWarehouse.safeParse({ warehouseId: null, reason: 'OPERATIONS' })
        .success,
    ).toBe(true);
    expect(staffQuery.safeParse({ role: 'CUSTOMER' }).success).toBe(false);
  });

  it('keeps a reactivation suspended and correlates the queued operation', async () => {
    const fixture = accountsFixture();
    fixture.target.status = UserStatus.SUSPENDED;
    const operationId = randomUUID();
    fixture.eligibility.lock.mockResolvedValue({
      userId: fixture.target.id,
      securityGeneration: '9',
      factorGeneration: '2',
      emailVerifiedAt: new Date(0),
      phoneVerifiedAt: new Date(0),
      recoveryMarkerId: null,
    });
    fixture.provider.enqueueReactivation.mockResolvedValue({
      operationId,
      queued: true,
    });
    await expect(
      fixture.accounts.mutate(
        fixture.target.id,
        { kind: 'reactivateStaff', reason: 'POLICY' },
        'one',
        auth,
        auditRequest(),
      ),
    ).resolves.toMatchObject({
      status: UserStatus.SUSPENDED,
      providerOperation: 'QUEUED',
    });
    expect(fixture.provider.enqueueReactivation).toHaveBeenCalledWith(
      fixture.manager,
      fixture.target,
      '9',
    );
    expect(fixture.manager.update).not.toHaveBeenCalled();
    expect(fixture.audit.append).toHaveBeenCalledWith(
      fixture.manager,
      expect.objectContaining({
        action: 'STAFF_REACTIVATION_REQUESTED',
        operation: expect.objectContaining({ id: operationId }),
      }),
    );
  });

  it('rejects elective loss of the last current Admin, including warehouse eligibility in the predicate', async () => {
    const { manager } = mockTransaction();
    manager.query.mockResolvedValue([{ last: true }]);
    const security = new StaffAccountSecurity();
    await expect(
      security.assertElectiveAdminLossAllowed(
        manager as unknown as EntityManager,
        activeStaff.id,
      ),
    ).rejects.toMatchObject({ code: 'LAST_ELIGIBLE_ADMIN' });
    expect(manager.query).toHaveBeenCalledWith(
      expect.stringContaining('w.is_staff_assignment_eligible'),
      [activeStaff.id],
    );
    expect(manager.query).toHaveBeenCalledWith(
      expect.stringContaining('s.recovery_marker_id IS NULL'),
      [activeStaff.id],
    );
  });
});

describe('emergency recovery authorization and state', () => {
  const now = new Date('2026-12-04T15:00:00.000Z');
  const approval: RecoveryApproval = {
    issuer: 'authority.example.test',
    authorizationId: randomUUID(),
    approver: 'approval-subject',
    userId: activeStaff.id,
    subject: activeStaff.auth0Id,
    securityGeneration: '9',
    purpose: 'ADMIN_RECOVERY',
    restoreSuspended: false,
    reproofRef: randomUUID(),
    expiresAt: new Date(now.getTime() + 60_000).toISOString(),
    ceremonyExpiresAt: new Date(now.getTime() + 120_000).toISOString(),
  };
  const input = {
    approval: 'opaque',
    executorCredential: 'opaque',
    identityReproof: 'opaque',
  };

  function recoveryFixture(released: true | undefined = true) {
    const { db, manager, events } = mockTransaction();
    const marker = randomUUID();
    const profile = { userId: activeStaff.id, warehouseId: null };
    const security = {
      userId: activeStaff.id,
      securityGeneration: '9',
      emailVerifiedAt: now,
      phoneVerifiedAt: now,
    };
    manager.query.mockImplementation(async (sql: string) =>
      sql.includes("code = 'ADMIN'")
        ? [{ admin: true }]
        : sql.includes('clock_timestamp')
          ? [{ now }]
          : [],
    );
    manager.findOne.mockImplementation((entity) =>
      entity === UserEntity
        ? activeStaff
        : entity === StaffProfileEntity
          ? profile
          : entity === AuthAccountSecurityEntity
            ? security
            : null,
    );
    manager.findOneBy.mockResolvedValue(profile);
    manager.find.mockResolvedValue([{ id: randomUUID(), status: 'ACTIVE' }]);
    const authority = {
      verifyApproval: vi.fn().mockResolvedValue(approval),
      verifyExecutor: vi.fn().mockResolvedValue({
        operator: 'executor-subject',
        expiresAt: new Date(now.getTime() + 60_000),
      }),
      verifyIdentityReproof: vi
        .fn()
        .mockResolvedValue(new Date(now.getTime() + 60_000)),
    };
    const receipts = {
      consume: vi.fn().mockResolvedValue(marker),
      readCommitted: vi.fn().mockResolvedValue(null),
    };
    const audit = { append: vi.fn() };
    const revokeFactors = vi.fn();
    const revokeSessions = vi.fn().mockResolvedValue(4);
    const advance = vi.fn();
    const service = new AdminRecovery(
      ...([
        db,
        {},
        { advanceGenerations: advance },
        { revoke: revokeFactors },
        { revoke: revokeSessions },
        receipts,
        {},
        audit,
        released,
        authority,
      ] as unknown as ConstructorParameters<typeof AdminRecovery>),
    );
    return {
      service,
      db,
      manager,
      events,
      authority,
      receipts,
      audit,
      revokeFactors,
      revokeSessions,
      advance,
      marker,
    };
  }

  it('denies matching approver and executor before any database action', async () => {
    const fixture = recoveryFixture();
    fixture.authority.verifyExecutor.mockResolvedValue({
      operator: approval.approver,
      expiresAt: new Date(now.getTime() + 1),
    });
    await expect(fixture.service.execute(input)).rejects.toMatchObject({
      status: 403,
    });
    expect(fixture.db.transaction).not.toHaveBeenCalled();
  });

  it('consumes permanent evidence exactly once and keeps a receipt-bound hold with separate Audit attribution', async () => {
    const fixture = recoveryFixture();
    await expect(fixture.service.execute(input)).resolves.toEqual({
      state: 'HOLD',
      operationId: fixture.marker,
    });
    expect(fixture.receipts.consume).toHaveBeenCalledWith(
      fixture.manager,
      expect.objectContaining({
        kind: 'recovery',
        userId: approval.userId,
        authorizationId: approval.authorizationId,
        fingerprint: expect.stringMatching(/^[a-f0-9]{64}$/),
      }),
    );
    expect(fixture.advance).toHaveBeenCalledWith(
      fixture.manager,
      expect.anything(),
      true,
    );
    expect(fixture.revokeFactors).toHaveBeenCalledTimes(1);
    expect(fixture.revokeSessions).toHaveBeenCalledWith(
      fixture.manager,
      approval.userId,
      'EMERGENCY_RECOVERY',
    );
    expect(fixture.manager.update).toHaveBeenCalledWith(
      AuthAccountSecurityEntity,
      approval.userId,
      expect.objectContaining({
        recoveryMarkerId: fixture.marker,
        recoveryExpiresAt: new Date(approval.ceremonyExpiresAt),
      }),
    );
    expect(
      fixture.audit.append.mock.calls.map(([, event]) => [
        event.action,
        event.principal.actorRef,
        event.operation.id,
      ]),
    ).toEqual([
      [
        'ADMIN_RECOVERY_APPROVED',
        'recovery-approver:approval-subject',
        fixture.marker,
      ],
      [
        'ADMIN_RECOVERY_EXECUTED',
        'recovery-executor:executor-subject',
        fixture.marker,
      ],
    ]);
    fixture.receipts.readCommitted.mockResolvedValue({ id: fixture.marker });
    await expect(fixture.service.execute(input)).resolves.toMatchObject({
      state: 'ALREADY_CONSUMED',
    });
    expect(fixture.receipts.consume).toHaveBeenCalledTimes(1);
  });
});
