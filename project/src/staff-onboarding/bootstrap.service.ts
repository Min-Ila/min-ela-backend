import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Module,
  Optional,
} from '@nestjs/common';
import { DataSource } from 'typeorm';
import { z } from 'zod';
import { AuditCorrelation } from '../audit/audit-event.js';
import { WorkflowActorType } from '../audit/audit-log.entity.js';
import { AuditModule } from '../audit/audit.module.js';
import { AuditService } from '../audit/audit.service.js';
import {
  ProviderIntents,
  ProviderOperationsModule,
} from '../auth/provider-operations/provider-operations.module.js';
import { lockAdminEligibility } from '../auth/staff-security/admin-eligibility-lock.js';
import { normalizePhoneNumber } from '../common/utils/phone-number.js';
import { RoleCode } from '../roles/role-code.enum.js';
import { StaffOnboardingEntity } from './staff-onboarding.entity.js';

export interface BootstrapApprovalAuthority {
  verify(protectedApproval: unknown): Promise<{
    operatorRef: string;
    operationId: string;
    email: string;
    phone: string;
    verifierDigest: Buffer;
    keyVersion: number;
    expiresAt: Date;
  } | null>;
}

export const BOOTSTRAP_APPROVAL_AUTHORITY = Symbol(
  'BOOTSTRAP_APPROVAL_AUTHORITY',
);

@Injectable()
export class BootstrapService {
  constructor(
    private readonly db: DataSource,
    private readonly provider: ProviderIntents,
    private readonly audit: AuditService,
    @Optional()
    @Inject(BOOTSTRAP_APPROVAL_AUTHORITY)
    private readonly authority?: BootstrapApprovalAuthority,
  ) {}

  async reserve(protectedApproval: unknown) {
    const approval = await this.authority?.verify(protectedApproval);
    if (
      !approval ||
      !/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$/.test(approval.operatorRef) ||
      approval.verifierDigest.length !== 32 ||
      !Number.isInteger(approval.keyVersion) ||
      approval.keyVersion < 1 ||
      approval.keyVersion > 32767 ||
      !Number.isFinite(approval.expiresAt.getTime())
    )
      throw new ForbiddenException();
    const operation = AuditCorrelation.fromOperation(approval.operationId);
    const email = z.email().max(254).parse(approval.email.trim().toLowerCase());
    const phone = normalizePhoneNumber(approval.phone);

    return this.db.transaction('READ COMMITTED', async (manager) => {
      await lockAdminEligibility(manager);
      const existing = await manager.findOne(StaffOnboardingEntity, {
        where: { kind: 'BOOTSTRAP' },
        lock: { mode: 'pessimistic_write' },
      });
      const [sample]: { now: Date }[] = await manager.query(
        'SELECT clock_timestamp() AS now',
      );
      if (approval.expiresAt <= sample.now) throw new ForbiddenException();
      const [staff]: { exists: boolean }[] = await manager.query(
        `SELECT EXISTS (SELECT 1 FROM users u JOIN roles r ON r.id = u.role_id WHERE r.code <> 'CUSTOMER') AS exists`,
      );
      if (staff.exists)
        throw new ConflictException('Existing Staff requires operator review');
      if (existing) {
        if (
          existing.state !== 'OPEN' ||
          existing.expiresAt <= sample.now ||
          existing.targetEmail !== email ||
          existing.targetPhone !== phone ||
          existing.bootstrapOperatorRef !== approval.operatorRef
        )
          throw new ConflictException(
            'Bootstrap reservation requires operator review',
          );
        return { id: existing.id, generation: existing.generation };
      }
      const [conflict]: { exists: boolean }[] = await manager.query(
        `SELECT EXISTS (SELECT 1 FROM users WHERE lower(email) = $1 OR phone = $2)
           OR EXISTS (SELECT 1 FROM staff_onboardings
             WHERE state = 'OPEN' AND (target_email = $1 OR target_phone = $2)) AS exists`,
        [email, phone],
      );
      if (conflict.exists)
        throw new ConflictException('Bootstrap candidate is unavailable');
      const [role]: { id: number }[] = await manager.query(
        'SELECT id FROM roles WHERE code = $1 FOR SHARE',
        [RoleCode.ADMIN],
      );
      if (!role) throw new ConflictException('Bootstrap role is unavailable');
      const expiresAt = new Date(sample.now.getTime() + 24 * 60 * 60 * 1000);
      const row = await manager.save(StaffOnboardingEntity, {
        kind: 'BOOTSTRAP',
        state: 'OPEN',
        generation: '1',
        intendedRoleId: role.id,
        warehouseId: null,
        bootstrapOperatorRef: approval.operatorRef,
        targetEmail: email,
        targetPhone: phone,
        verifierDigest: approval.verifierDigest,
        verifierKeyVersion: approval.keyVersion,
        createdAt: sample.now,
        updatedAt: sample.now,
        issuedAt: sample.now,
        expiresAt,
      });
      await this.provider.enqueueOnboarding(manager, row, 'PROVISION_STAFF');
      await this.audit.append(manager, {
        principal: {
          type: WorkflowActorType.BOOTSTRAP,
          actorRef: approval.operatorRef,
        },
        operation,
        eventVersion: 1,
        eventCategory: 'SECURITY',
        action: 'BOOTSTRAP_OPENED',
        entityType: 'staff_onboarding',
        entityId: row.id,
        afterValue: {
          intendedRole: RoleCode.ADMIN,
          warehouseId: null,
          status: 'OPEN',
        },
      });
      return { id: row.id, generation: row.generation };
    });
  }
}

@Module({
  imports: [AuditModule, ProviderOperationsModule],
  providers: [BootstrapService],
})
export class StaffOnboardingModule {}
