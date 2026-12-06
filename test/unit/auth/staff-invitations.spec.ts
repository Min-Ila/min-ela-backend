import { randomBytes, randomUUID } from 'node:crypto';
import type { DataSource } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';
import { AuditCorrelation } from '../../../project/src/audit/audit-event.js';
import type { AuditService } from '../../../project/src/audit/audit.service.js';
import type { AuthenticationContext } from '../../../project/src/auth/auth-request.interface.js';
import type { ProviderIntents } from '../../../project/src/auth/provider-operations/provider-operations.module.js';
import type { StaffFactorRecords } from '../../../project/src/auth/staff-security/staff-security-records.module.js';
import type { GeographyAccessService } from '../../../project/src/geography/services/geography-access.service.js';
import {
  IdempotencyStatus,
  type IdempotencyKeyEntity,
} from '../../../project/src/idempotency/idempotency-key.entity.js';
import { IdempotencyService } from '../../../project/src/idempotency/idempotency.service.js';
import { RoleCode } from '../../../project/src/roles/role-code.enum.js';
import { AdminInvitations } from '../../../project/src/staff-onboarding/admin-invitations.service.js';
import { InvitationCredentials } from '../../../project/src/staff-onboarding/invitation-credentials.js';
import { StaffOnboardingEntity } from '../../../project/src/staff-onboarding/staff-onboarding.entity.js';
import type { UserEntity } from '../../../project/src/users/user.entity.js';
import { UserStatus } from '../../../project/src/users/user-status.enum.js';

const actor = randomUUID(),
  request = AuditCorrelation.fromResponse({ getHeader: () => randomUUID() });
const authentication: AuthenticationContext = {
  kind: 'staff-session',
  sessionId: randomUUID(),
  account: {
    id: actor,
    status: UserStatus.ACTIVE,
    roleId: 1,
    role: { id: 1, code: RoleCode.ADMIN },
  } as UserEntity,
};
const input = {
  email: 'candidate@example.test',
  phone: '0941234567',
  role: RoleCode.ADMIN,
} as const;

function fixture() {
  let now = new Date(1_800_000_000_000);
  const keys = [randomBytes(32), randomBytes(32), randomBytes(32)];
  const credentials = new InvitationCredentials({
    audience: 'https://staff.example.test',
    currentVersion: () => 1,
    delivery: () => keys[0],
    verifier: () => keys[1],
    intent: () => keys[2],
  });
  let row: StaffOnboardingEntity | null = null;
  const receipts = new Map<string, IdempotencyKeyEntity>();
  const jobs: { kind: string; generation: string; status: string }[] = [];
  const access = vi.fn().mockResolvedValue(actor);
  const audit = vi.fn<AuditService['append']>();
  const intents = vi.fn(
    async (_manager, invitation: StaffOnboardingEntity, kind: string) => {
      jobs.push({ kind, generation: invitation.generation, status: 'PENDING' });
    },
  );
  const idempotency = new IdempotencyService();
  vi.spyOn(idempotency, 'begin').mockImplementation(
    async (_manager, intent) => {
      const prior = receipts.get(intent.requestKey);
      if (prior) return prior;
      const record = {
        ...intent,
        id: randomUUID(),
        status: IdempotencyStatus.IN_PROGRESS,
      } as IdempotencyKeyEntity;
      receipts.set(intent.requestKey, record);
      return record;
    },
  );
  vi.spyOn(idempotency, 'complete').mockImplementation(
    async (_manager, id, userId, responseStatus, responseBody) => {
      const match = [...receipts.values()].find((record) => record.id === id)!;
      Object.assign(match, {
        userId,
        status: IdempotencyStatus.COMPLETED,
        responseStatus,
        responseBody,
      });
    },
  );
  const manager = {
    queryRunner: { isTransactionActive: true },
    query: vi.fn(async (sql: string) =>
      sql.includes('AS conflict') ? [{ conflict: false }] : [{ now }],
    ),
    save: vi.fn(async (_entity, data) => {
      row = Object.assign(new StaffOnboardingEntity(), row, data);
      return row;
    }),
    findOne: vi.fn(async (entity) =>
      entity === StaffOnboardingEntity ? row : null,
    ),
    findOneBy: vi.fn(async (entity) =>
      entity === StaffOnboardingEntity ? row : { id: 1, code: RoleCode.ADMIN },
    ),
    findBy: vi.fn(async () => jobs),
  };
  const db = {
    transaction: async (
      _mode: string,
      run: (manager: unknown) => Promise<unknown>,
    ) => {
      const original = row;
      const prior = new Map(
        [...receipts].map(([id, content]) => [id, { ...content }]),
      );
      const priorJobs = jobs.length;
      try {
        return await run(manager);
      } catch (error) {
        row = original;
        receipts.clear();
        for (const [id, record] of prior) receipts.set(id, record);
        jobs.length = priorJobs;
        throw error;
      }
    },
  } as unknown as DataSource;
  return {
    service: new AdminInvitations(
      db,
      { requireCurrentAdmin: access } as unknown as GeographyAccessService,
      idempotency,
      credentials,
      { enqueueOnboarding: intents } as unknown as ProviderIntents,
      { revoke: vi.fn() } as unknown as StaffFactorRecords,
      { append: audit },
    ),
    audit,
    access,
    jobs,
    credentials,
    row: () => row,
    receipts,
    advance: (ms: number) => {
      now = new Date(now.getTime() + ms);
    },
  };
}

describe('Staff Admin invitation commands', () => {
  const context = { authentication, request };
  it('binds exact grant and key, reserves both jobs, rotates the credential and keeps authorized closed-ID reads', async () => {
    const test = fixture();
    const issued = await test.service.issue(input, 'issue', context);
    expect(test.access).toHaveBeenCalledWith(
      expect.anything(),
      authentication,
      'staff.create',
    );
    expect(issued).toMatchObject({
      state: 'OPEN',
      delivery: 'QUEUED',
      provisioning: 'QUEUED',
      emailMasked: 'c***@example.test',
      phoneMasked: '+963******4567',
      warehouseId: null,
    });
    expect(test.jobs.map(({ kind }) => kind)).toEqual([
      'PROVISION_STAFF',
      'SEND_INVITATION',
    ]);
    const row = test.row()!;
    const binding = { id: issued.id, generation: row.generation };
    const old = test.credentials.recover(
      binding,
      row.verifierKeyVersion!,
      row.verifierDigest!,
    );
    await expect(test.service.issue(input, 'issue', context)).resolves.toEqual(
      issued,
    );
    await expect(
      test.service.issue(
        { ...input, email: 'other@example.test' },
        'issue',
        context,
      ),
    ).rejects.toMatchObject({ status: 409 });
    test.advance(24 * 60 * 60_000);
    await expect(test.service.get(issued.id, context)).resolves.toMatchObject({
      state: 'EXPIRED',
    });
    await expect(
      test.service.reissue(
        issued.id,
        { reason: 'OPERATIONS' },
        'reissue',
        context,
      ),
    ).resolves.toMatchObject({ state: 'OPEN' });
    const next = test.row()!;
    expect(next.generation).toBe('2');
    expect(
      test.credentials.verify(
        { ...binding, generation: '2' },
        next.verifierKeyVersion!,
        next.verifierDigest!,
        old,
      ),
    ).toBe(false);
    await expect(
      test.service.revoke(issued.id, { reason: 'SECURITY' }, 'revoke', context),
    ).resolves.toMatchObject({ state: 'REVOKED' });
    await expect(test.service.get(issued.id, context)).resolves.toMatchObject({
      state: 'REVOKED',
      emailMasked: '',
      phoneMasked: '',
    });
    expect(test.row()).toMatchObject({
      targetEmail: null,
      targetPhone: null,
      verifierDigest: null,
      providerSubject: null,
    });
    expect(test.audit.mock.calls.map(([, event]) => event.action)).toEqual([
      'STAFF_INVITATION_ISSUED',
      'STAFF_INVITATION_REISSUED',
      'STAFF_INVITATION_REVOKED',
    ]);
  });

  it('rolls back reservation, both jobs and idempotency when mandatory Audit fails', async () => {
    const test = fixture();
    test.audit.mockRejectedValueOnce(new Error('Audit unavailable'));
    await expect(test.service.issue(input, 'issue', context)).rejects.toThrow(
      'Audit unavailable',
    );
    expect(test.jobs).toEqual([]);
    expect(test.row()).toBeNull();
    expect(test.receipts.size).toBe(0);
  });
});
