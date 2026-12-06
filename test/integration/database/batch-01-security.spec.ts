import { randomBytes, randomUUID } from 'node:crypto';
import type { DataSource, EntityManager } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AuditCorrelation } from '../../../project/src/audit/audit-event.js';
import { AuditLogEntity } from '../../../project/src/audit/audit-log.entity.js';
import { AuditService } from '../../../project/src/audit/audit.service.js';
import { IdentityProviderOperationEntity } from '../../../project/src/auth/provider-operations/identity-provider-operation.entity.js';
import {
  ProviderIntents,
  ProviderOperationWorker,
  type StaffProviderPort,
} from '../../../project/src/auth/provider-operations/provider-operations.module.js';
import { lockAdminEligibility } from '../../../project/src/auth/staff-security/admin-eligibility-lock.js';
import { AuthAccountSecurityEntity } from '../../../project/src/auth/staff-security/auth-account-security.entity.js';
import { AuthMfaFactorEntity } from '../../../project/src/auth/staff-security/auth-mfa-factor.entity.js';
import { AuthSessionEntity } from '../../../project/src/auth/staff-security/auth-session.entity.js';
import { StaffAccountSecurity } from '../../../project/src/auth/staff-security/staff-account-security.service.js';
import { StaffSessionRecords } from '../../../project/src/auth/staff-security/staff-session-records.service.js';
import { StaffSessionRevalidator } from '../../../project/src/auth/staff-session-revalidator.js';
import { Area } from '../../../project/src/geography/entities/area.entity.js';
import { GeographyAccessService } from '../../../project/src/geography/services/geography-access.service.js';
import { IdempotencyService } from '../../../project/src/idempotency/idempotency.service.js';
import { InternalStaffReceipts } from '../../../project/src/idempotency/internal-staff-receipts.js';
import { WarehouseEntity } from '../../../project/src/inventory/entities/warehouse.entity.js';
import { WarehouseReferences } from '../../../project/src/inventory/warehouse-references.service.js';
import { FileEntity } from '../../../project/src/files/entities/file.entity.js';
import { FileStatus } from '../../../project/src/files/enums/file-status.enum.js';
import { RoleEntity } from '../../../project/src/roles/role.entity.js';
import { RoleCode } from '../../../project/src/roles/role-code.enum.js';
import { RolePermissionEntity } from '../../../project/src/roles/role-permission.entity.js';
import { RolesService } from '../../../project/src/roles/roles.service.js';
import { BootstrapService } from '../../../project/src/staff-onboarding/bootstrap.service.js';
import { StaffOnboardingEntity } from '../../../project/src/staff-onboarding/staff-onboarding.entity.js';
import { StaffProfileEntity } from '../../../project/src/staff-records/staff-profile.entity.js';
import { StaffRecords } from '../../../project/src/staff-records/staff-records.module.js';
import { UserEntity } from '../../../project/src/users/user.entity.js';
import { UserStatus } from '../../../project/src/users/user-status.enum.js';
import { UsersService } from '../../../project/src/users/users.service.js';
import { migrateTestDatabase } from '../../support/postgres.js';

const audit = new AuditService();
const intents = new ProviderIntents();
const correlation = () =>
  AuditCorrelation.fromResponse({ getHeader: () => randomUUID() });
const now = new Date('2026-02-01T00:00:00Z');

describe.skipIf(process.env.POSTGRES_TEST_PORT === undefined)(
  'Batch 01 latest isolated schema',
  () => {
    let db: DataSource;
    let role: RoleEntity;
    let admin: UserEntity;
    let area: Area;
    let warehouse: WarehouseEntity;
    let bootstrapId: string;
    const sessionId = randomUUID();
    const sessions = new StaffSessionRevalidator();
    const receiptService = new InternalStaffReceipts();
    const idempotency = new IdempotencyService();
    const roleServices = () =>
      new RolesService(
        db.getRepository(RoleEntity),
        db.getRepository(RolePermissionEntity),
      );
    const references = () =>
      new WarehouseReferences(
        db.getRepository(WarehouseEntity),
        idempotency,
        new GeographyAccessService(
          new UsersService(db.getRepository(UserEntity), audit),
          roleServices(),
          sessions,
        ),
        audit,
        new StaffRecords(),
      );

    beforeAll(async () => {
      const migrated = await migrateTestDatabase(
        'min_ela_batch01_security_test',
      );
      db = migrated.db;
      expect(migrated.applied).toHaveLength(37);
      role = await db.manager.findOneByOrFail(RoleEntity, {
        code: RoleCode.ADMIN,
      });
      [area] = await db.manager.find(Area, { order: { id: 'ASC' }, take: 1 });
      vi.spyOn(sessions, 'assertCurrent').mockResolvedValue(undefined);
    });
    afterAll(async () => {
      vi.restoreAllMocks();
      if (db?.isInitialized) await db.destroy();
    });

    it('serializes bootstrap reservations and commits one provisioning intent and one Audit fact', async () => {
      const approval = {
        operatorRef: 'fixture:operator',
        operationId: randomUUID(),
        email: 'candidate@example.test',
        phone: '+963941234567',
        verifierDigest: randomBytes(32),
        keyVersion: 1,
        expiresAt: new Date(Date.now() + 60_000),
      };
      const bootstrap = new BootstrapService(db, intents, audit, {
        verify: async () => approval,
      });
      const [a, b] = await Promise.all([
        bootstrap.reserve(null),
        bootstrap.reserve(null),
      ]);
      expect(a).toEqual(b);
      bootstrapId = a.id;
      expect(
        await db.manager.countBy(StaffOnboardingEntity, { kind: 'BOOTSTRAP' }),
      ).toBe(1);
      expect(
        await db.manager.countBy(IdentityProviderOperationEntity, {
          onboardingId: bootstrapId,
          kind: 'PROVISION_STAFF',
        }),
      ).toBe(1);
      expect(
        await db.manager.countBy(AuditLogEntity, {
          action: 'BOOTSTRAP_OPENED',
          entityId: bootstrapId,
        }),
      ).toBe(1);
      await expect(
        db.manager.update(StaffOnboardingEntity, bootstrapId, {
          generation: '3',
        }),
      ).rejects.toMatchObject({ driverError: { code: '23514' } });
      await expect(
        db.manager.update(StaffOnboardingEntity, bootstrapId, {
          state: 'REVOKED',
          revokedAt: new Date(),
        }),
      ).rejects.toMatchObject({ driverError: { code: '23514' } });
      await db.query(
        `UPDATE staff_onboardings SET state = 'REVOKED', revoked_at = clock_timestamp(), updated_at = clock_timestamp(),
      target_email = NULL, target_phone = NULL, verifier_digest = NULL, verifier_key_version = NULL WHERE id = $1`,
        [bootstrapId],
      );
      await expect(
        db.manager.delete(StaffOnboardingEntity, bootstrapId),
      ).rejects.toMatchObject({ driverError: { code: '23514' } });
    });

    it('creates inactive references, enforces eligibility coordinates and detects an assignment racing withdrawal', async () => {
      const adminId = randomUUID();
      await db.manager.insert(UserEntity, {
        id: adminId,
        roleId: role.id,
        auth0Id: 'auth0|batch01-admin',
        email: 'batch-admin@example.test',
        phone: '+963941234568',
        firstName: 'Batch',
        lastName: 'Fixture',
      });
      admin = await db.manager.findOneOrFail(UserEntity, {
        where: { id: adminId },
        relations: { role: true },
      });
      const authentication = {
        kind: 'staff-session',
        sessionId,
        account: admin,
      } as const;
      const api = references();
      const view = await api.create(
        {
          code: 'BATCH_WH',
          name: 'Batch warehouse',
          addressLine: 'Address',
          areaId: area.id,
          latitude: 33,
          longitude: 36,
        },
        'warehouse-create',
        authentication,
        correlation(),
      );
      expect(view).toMatchObject({
        isActive: false,
        isStaffAssignmentEligible: false,
      });
      warehouse = await db.manager.findOneByOrFail(WarehouseEntity, {
        id: view.id,
      });
      await expect(
        db.manager.insert(WarehouseEntity, {
          code: 'INVALID_ELIGIBLE',
          name: 'Missing coordinates',
          areaId: area.id,
          addressLine: 'Address',
          isStaffAssignmentEligible: true,
        }),
      ).rejects.toMatchObject({
        driverError: {
          code: '23514',
          constraint: 'CHK_warehouses_eligibility_coordinates',
        },
      });
      await api.setEligibility(
        warehouse.id,
        { isStaffAssignmentEligible: true, reason: 'OPERATIONS' },
        'enable',
        authentication,
        correlation(),
      );

      const assignment = db.createQueryRunner();
      await assignment.startTransaction('READ COMMITTED');
      let withdrawal: Promise<unknown> | undefined;
      try {
        await lockAdminEligibility(assignment.manager);
        await api.lockAssignableWarehouse(assignment.manager, warehouse.id);
        withdrawal = api.setEligibility(
          warehouse.id,
          { isStaffAssignmentEligible: false, reason: 'OPERATIONS' },
          'withdraw',
          authentication,
          correlation(),
        );
        void withdrawal.catch(() => undefined);
        await assignment.manager.insert(StaffProfileEntity, {
          userId: admin.id,
          warehouseId: warehouse.id,
        });
        await assignment.commitTransaction();
      } finally {
        if (assignment.isTransactionActive)
          await assignment.rollbackTransaction();
        await assignment.release();
      }
      await expect(withdrawal).rejects.toMatchObject({ status: 409 });
      const profile = await db.manager.findOneByOrFail(StaffProfileEntity, {
        userId: admin.id,
      });
      expect(profile.employeeNo).toMatch(/^[1-9]\d*$/);
      await expect(
        db.query(
          'UPDATE staff_profiles SET employee_no = employee_no + 1 WHERE user_id = $1',
          [admin.id],
        ),
      ).rejects.toMatchObject({ driverError: { code: '428C9' } });
      await expect(
        db.query(
          "UPDATE staff_profiles SET created_at = created_at - interval '1 second' WHERE user_id = $1",
          [admin.id],
        ),
      ).rejects.toMatchObject({ driverError: { code: '23514' } });
      await expect(
        db.manager.insert(StaffProfileEntity, {
          userId: randomUUID(),
          warehouseId: warehouse.id,
        }),
      ).rejects.toMatchObject({ driverError: { code: '23503' } });
      expect(
        await db.manager.findOneByOrFail(WarehouseEntity, { id: warehouse.id }),
      ).toMatchObject({ isActive: false, isStaffAssignmentEligible: true });
    });

    it('requires strict evidence and keeps malformed, unaudited File writes out of the latest schema', async () => {
      await expect(
        db.manager.insert(FileEntity, {
          storageKey: 'catalog/legacy-' + randomUUID(),
          mimeType: 'image/png',
          checksum: 'a'.repeat(64),
          sizeBytes: '10',
          purpose: 'SERVICE_COVER',
          status: FileStatus.READY,
        }),
      ).rejects.toMatchObject({
        driverError: {
          code: '23514',
          constraint: 'chk_files_provider_evidence',
        },
      });
    });

    it('checks factor ownership, generation, immutable session deadlines and permanent receipts', async () => {
      await db.manager.insert(AuthAccountSecurityEntity, {
        userId: admin.id,
        emailVerifiedAt: now,
        phoneVerifiedAt: now,
        mfaEnrolledAt: now,
        providerState: 'ELIGIBLE',
        providerCheckedAt: now,
      });
      const factor = {
        userId: admin.id,
        factorGeneration: '1',
        status: 'ACTIVE',
        enrolledAt: now,
        createdAt: now,
        lastAcceptedStep: '9007199254740993',
        secretEnvelope: randomBytes(48),
        keyVersion: 1,
      };
      await expect(
        db.manager.insert(AuthMfaFactorEntity, {
          ...factor,
          onboardingId: bootstrapId,
          onboardingGeneration: '1',
        }),
      ).rejects.toMatchObject({ driverError: { code: '23514' } });
      await db.manager.insert(AuthMfaFactorEntity, factor);
      await expect(
        db.manager.insert(AuthMfaFactorEntity, {
          ...factor,
          factorGeneration: '2',
        }),
      ).rejects.toMatchObject({ driverError: { code: '23505' } });
      expect(
        await db.transaction('READ COMMITTED', async (manager) => {
          await lockAdminEligibility(manager);
          return new StaffAccountSecurity().countEligibleAdmins(manager);
        }),
      ).toBe(1);
      const admittedAt = now;
      const deadline = new Date(now.getTime() + 8 * 60 * 60 * 1000);
      await db.transaction((manager) =>
        new StaffSessionRecords().persist(
          manager,
          {
            id: sessionId,
            userId: admin.id,
            providerClientId: 'client',
            providerConnection: 'connection',
            securityGeneration: '1',
            factorGeneration: '1',
            admittedAt,
            assuredAt: now,
            assuranceExpiresAt: deadline,
            expiresAt: deadline,
          },
          randomBytes(32),
        ),
      );
      await expect(
        db.manager.update(AuthSessionEntity, sessionId, {
          expiresAt: new Date(deadline.getTime() - 1_000),
        }),
      ).rejects.toMatchObject({ driverError: { code: '23514' } });
      await expect(
        db.manager.update(AuthSessionEntity, sessionId, {
          lastActivityAt: new Date(now.getTime() + 30 * 60_000),
        }),
      ).rejects.toMatchObject({ driverError: { code: '23514' } });

      const intent = {
        kind: 'recovery',
        issuer: 'test-authority',
        authorizationId: randomUUID(),
        userId: admin.id,
        fingerprint: 'd'.repeat(64),
      } as const;
      const receiptId = await db.transaction((manager) =>
        receiptService.consume(manager, intent),
      );
      await expect(
        db.transaction((manager) => receiptService.consume(manager, intent)),
      ).rejects.toMatchObject({ status: 409 });
      await idempotency.cleanupExpiredRequests(db.manager);
      expect(await receiptService.readCommitted(db.manager, intent)).toEqual({
        id: receiptId,
      });
      await expect(
        receiptService.readCommitted(db.manager, {
          ...intent,
          fingerprint: 'e'.repeat(64),
        }),
      ).rejects.toMatchObject({ status: 409 });
    });

    it('moves an expired provider lease to review without invoking its operation', async () => {
      const expired = randomUUID();
      await db.manager.insert(IdentityProviderOperationEntity, {
        id: expired,
        onboardingId: bootstrapId,
        generation: '1',
        kind: 'RECONCILE_CANCELLATION',
        status: 'RUNNING',
        attemptCount: 1,
        leaseToken: randomUUID(),
        leaseExpiresAt: new Date(Date.now() - 1000),
      });
      const execute = vi.fn<StaffProviderPort['execute']>();
      const worker = new ProviderOperationWorker(
        db,
        audit,
        { execute, acceptsStaffBinding: () => false },
        true,
      );
      await worker.runBatch(5);
      expect(execute).not.toHaveBeenCalled();
      expect(
        await db.manager.findOneByOrFail(IdentityProviderOperationEntity, {
          id: expired,
        }),
      ).toMatchObject({
        status: 'REVIEW',
        outcomeCode: 'LEASE_EXPIRED',
        leaseToken: null,
      });
      expect(
        await db.manager.countBy(AuditLogEntity, {
          action: 'PROVIDER_OPERATION_OUTCOME',
          operationId: expired,
        }),
      ).toBe(1);
    });

    it('records a late opposing provider result as ambiguous and keeps the local account suspended', async () => {
      async function direction(
        manager: EntityManager,
        desired: 'BLOCK_ACCOUNT' | 'UNBLOCK_STAFF',
      ) {
        await lockAdminEligibility(manager);
        const user = await manager.findOneOrFail(UserEntity, {
          where: { id: admin.id },
          lock: { mode: 'pessimistic_write' },
        });
        if (desired === 'BLOCK_ACCOUNT')
          await manager.update(UserEntity, user.id, {
            status: UserStatus.SUSPENDED,
          });
        return intents.enqueueDirection(manager, user, desired);
      }
      await db.transaction((manager) => direction(manager, 'BLOCK_ACCOUNT'));
      const port: StaffProviderPort = {
        acceptsStaffBinding: () => false,
        execute: vi.fn<StaffProviderPort['execute']>(async (operation) => {
          if (operation.kind === 'BLOCK_ACCOUNT')
            await db.transaction((manager) =>
              direction(manager, 'UNBLOCK_STAFF'),
            );
          return { kind: 'confirmed' };
        }),
      };
      const worker = new ProviderOperationWorker(db, audit, port, true);
      for (let n = 0; n < 8; n++) if (!(await worker.runBatch(5))) break;
      expect(
        await db.manager.findOneByOrFail(IdentityProviderOperationEntity, {
          userId: admin.id,
          kind: 'BLOCK_ACCOUNT',
        }),
      ).toMatchObject({
        status: 'REVIEW',
        outcomeCode: 'AMBIGUOUS',
        leaseToken: null,
      });
      expect(
        await db.manager.findOneByOrFail(IdentityProviderOperationEntity, {
          userId: admin.id,
          kind: 'UNBLOCK_STAFF',
        }),
      ).toMatchObject({
        status: 'REVIEW',
        outcomeCode: 'UNSAFE_PREDECESSOR',
        leaseToken: null,
      });
      expect(
        await db.manager.findOneByOrFail(UserEntity, { id: admin.id }),
      ).toMatchObject({ status: UserStatus.SUSPENDED });
    });
  },
);
