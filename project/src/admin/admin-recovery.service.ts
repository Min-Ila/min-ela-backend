import {
  ForbiddenException,
  Inject,
  Injectable,
  Optional,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import { DataSource } from 'typeorm';
import { z } from 'zod';
import { AuditCorrelation } from '../audit/audit-event.js';
import { WorkflowActorType } from '../audit/audit-log.entity.js';
import { AuditService } from '../audit/audit.service.js';
import { ProviderIntents } from '../auth/provider-operations/provider-operations.module.js';
import { UserStatus } from '../users/user-status.enum.js';
import { IdentityProviderOperationEntity } from '../auth/provider-operations/identity-provider-operation.entity.js';
import { lockAdminEligibility } from '../auth/staff-security/admin-eligibility-lock.js';
import { AuthAccountSecurityEntity } from '../auth/staff-security/auth-account-security.entity.js';
import { AuthMfaFactorEntity } from '../auth/staff-security/auth-mfa-factor.entity.js';
import { StaffAccountSecurity } from '../auth/staff-security/staff-account-security.service.js';
import { StaffSessionRecords } from '../auth/staff-security/staff-session-records.service.js';
import { StaffFactorRecords } from '../auth/staff-security/staff-security-records.module.js';
import {
  staffDatabaseTime,
  staffTransaction,
} from '../auth/staff-security/staff-transaction.js';
import { InternalStaffReceipts } from '../idempotency/internal-staff-receipts.js';
import { WarehouseReferences } from '../inventory/warehouse-references.service.js';
import { StaffProfileEntity } from '../staff-records/staff-profile.entity.js';

import { ADMIN_RECOVERY_RELEASE } from './admin-release.js';
import { lockRecoverableAdmin } from '../auth/staff-security/recoverable-admin.js';

const ref = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,150}$/);
export const recoveryApproval = z.strictObject({
  issuer: ref,
  authorizationId: ref,
  approver: ref,
  userId: z.uuid(),
  subject: z.string().regex(/^auth0\|staff-[0-9a-f-]{36}$/),
  securityGeneration: z.string().regex(/^[1-9]\d{0,18}$/),
  purpose: z.literal('ADMIN_RECOVERY'),
  restoreSuspended: z.boolean().default(false),
  reproofRef: ref,
  expiresAt: z.iso.datetime(),
  ceremonyExpiresAt: z.iso.datetime(),
});
export type RecoveryApproval = z.infer<typeof recoveryApproval>;

export const ADMIN_RECOVERY_AUTHORITY = Symbol('ADMIN_RECOVERY_AUTHORITY');

// The deployment supplies independently authenticated approval, executor and
// reproof authorities. Their successful assessment must establish the exact
// provider identity, current provider control and eligible bound contacts.
export interface AdminRecoveryAuthority {
  verifyApproval(protectedApproval: string): Promise<RecoveryApproval>;
  verifyExecutor(
    protectedExecutor: string,
    approvalFingerprint: string,
  ): Promise<{
    operator: string;
    expiresAt: Date;
  }>;
  verifyIdentityReproof(
    approval: RecoveryApproval,
    protectedReproof: string,
  ): Promise<Date>;
}

export const adminRecoveryInput = z.strictObject({
  approval: z.string().min(1).max(16384),
  executorCredential: z.string().min(1).max(16384),
  identityReproof: z.string().min(1).max(16384),
});

export function recoveryFingerprint(approval: RecoveryApproval) {
  return createHash('sha256')
    .update(
      JSON.stringify([
        'admin-recovery-approval.v1',
        approval.issuer,
        approval.authorizationId,
        approval.approver,
        approval.userId,
        approval.subject,
        approval.securityGeneration,
        approval.purpose,
        approval.restoreSuspended,
        approval.reproofRef,
        approval.expiresAt,
        approval.ceremonyExpiresAt,
      ]),
    )
    .digest('hex');
}

const denied = () =>
  new ForbiddenException('Emergency recovery authorization denied');

@Injectable()
export class AdminRecovery {
  constructor(
    private readonly db: DataSource,
    private readonly warehouses: WarehouseReferences,
    private readonly accountSecurity: StaffAccountSecurity,
    private readonly factors: StaffFactorRecords,
    private readonly sessions: StaffSessionRecords,
    private readonly receipts: InternalStaffReceipts,
    private readonly providerIntents: ProviderIntents,
    private readonly audit: AuditService,
    @Optional()
    @Inject(ADMIN_RECOVERY_RELEASE)
    private readonly released?: true,
    @Optional()
    @Inject(ADMIN_RECOVERY_AUTHORITY)
    private readonly authority?: AdminRecoveryAuthority,
  ) {}

  async execute(input: unknown) {
    if (this.released !== true || !this.authority) throw denied();
    const parsed = adminRecoveryInput.safeParse(input);
    if (!parsed.success) throw denied();
    const authority = this.authority;
    const { approval, fingerprint, executor, executorExpiry } =
      await (async () => {
        try {
          const approval = recoveryApproval.parse(
            await authority.verifyApproval(parsed.data.approval),
          );
          const fingerprint = recoveryFingerprint(approval);
          const identity = await authority.verifyExecutor(
            parsed.data.executorCredential,
            fingerprint,
          );
          const executor = ref.parse(identity.operator);
          const executorExpiry = identity.expiresAt.getTime();
          if (
            executor === approval.approver ||
            !Number.isFinite(executorExpiry)
          )
            throw denied();
          const proofExpiry = (
            await authority.verifyIdentityReproof(
              approval,
              parsed.data.identityReproof,
            )
          ).getTime();
          if (!Number.isFinite(proofExpiry)) throw denied();
          return {
            approval,
            fingerprint,
            executor,
            executorExpiry: Math.min(executorExpiry, proofExpiry),
          };
        } catch {
          throw denied();
        }
      })();

    const receipt = {
      kind: 'recovery',
      issuer: approval.issuer,
      authorizationId: approval.authorizationId,
      userId: approval.userId,
      fingerprint,
    } as const;
    return staffTransaction(this.db, async (manager) => {
      await lockAdminEligibility(manager);
      const observed = await manager.findOneBy(StaffProfileEntity, {
        userId: approval.userId,
      });
      if (observed?.warehouseId)
        await this.warehouses.lockAssignableWarehouse(
          manager,
          observed.warehouseId,
        );
      const { user, security, profile } = await lockRecoverableAdmin(
        manager,
        approval.userId,
        approval.restoreSuspended,
      );
      const restoring = user.status === UserStatus.SUSPENDED;
      if (
        user.auth0Id !== approval.subject ||
        profile.warehouseId !== observed?.warehouseId
      )
        throw denied();
      const now = await staffDatabaseTime(manager);
      const expiresAt = new Date(approval.ceremonyExpiresAt);
      if (
        now.getTime() >=
        Math.min(
          Date.parse(approval.expiresAt),
          expiresAt.getTime(),
          executorExpiry,
        )
      )
        throw denied();
      const committed = await this.receipts.readCommitted(manager, receipt);
      if (committed)
        return {
          state: 'ALREADY_CONSUMED',
          operationId: committed.id,
        } as const;
      if (
        security.securityGeneration !== approval.securityGeneration ||
        recoveryFingerprint(approval) !== fingerprint
      )
        throw denied();

      const factors = await manager.find(AuthMfaFactorEntity, {
        where: { userId: user.id },
        order: { id: 'ASC' },
      });
      for (const factor of factors)
        if (factor.status !== 'REVOKED')
          await this.factors.revoke(manager, factor.id);
      const revokedCount = await this.sessions.revoke(
        manager,
        user.id,
        'EMERGENCY_RECOVERY',
      );
      const marker = await this.receipts.consume(manager, receipt);
      if (
        await manager.existsBy(IdentityProviderOperationEntity, [
          { userId: user.id, status: 'PENDING' },
          { userId: user.id, status: 'RUNNING' },
          { userId: user.id, status: 'REVIEW' },
        ])
      )
        throw denied();

      const decisionTime = await staffDatabaseTime(manager);
      if (
        decisionTime.getTime() >=
        Math.min(
          Date.parse(approval.expiresAt),
          expiresAt.getTime(),
          executorExpiry,
        )
      )
        throw denied();
      await this.accountSecurity.advanceGenerations(manager, security, true);
      await manager.update(AuthAccountSecurityEntity, user.id, {
        recoveryMarkerId: marker,
        recoveryStartedAt: decisionTime,
        recoveryExpiresAt: expiresAt,
        providerState: restoring ? 'UNCONFIRMED' : 'ELIGIBLE',
        providerCheckedAt: decisionTime,
        updatedAt: () =>
          "greatest(clock_timestamp(), updated_at + interval '1 microsecond')",
      });

      if (restoring) {
        const generation = (
          BigInt(security.securityGeneration) + 1n
        ).toString();
        await this.providerIntents.enqueueReactivation(
          manager,
          user,
          generation,
          marker,
        );
      }

      const common = {
        operation: AuditCorrelation.fromOperation(marker),
        eventVersion: 1,
        eventCategory: 'SECURITY',
        entityType: 'user',
        entityId: user.id,
        reasonCode: 'EMERGENCY_RECOVERY',
      } as const;
      await this.audit.append(manager, {
        ...common,
        action: 'ADMIN_RECOVERY_APPROVED',
        principal: {
          type: WorkflowActorType.SYSTEM,
          actorRef: `recovery-approver:${approval.approver}`,
        },
        afterValue: { recoveryMarkerId: marker, outcome: 'APPROVED' },
      });
      await this.audit.append(manager, {
        ...common,
        action: 'ADMIN_RECOVERY_EXECUTED',
        principal: {
          type: WorkflowActorType.SYSTEM,
          actorRef: `recovery-executor:${executor}`,
        },
        afterValue: { recoveryMarkerId: marker, outcome: 'HOLD', revokedCount },
      });
      return { state: 'HOLD', operationId: marker } as const;
    });
  }
}
