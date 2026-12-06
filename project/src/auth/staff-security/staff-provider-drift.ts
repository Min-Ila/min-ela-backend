import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import {
  AuditCorrelation,
  type AuditRequest,
} from '../../audit/audit-event.js';
import { WorkflowActorType } from '../../audit/audit-log.entity.js';
import { AuditService } from '../../audit/audit.service.js';
import { StaffProfileEntity } from '../../staff-records/staff-profile.entity.js';
import { UserEntity } from '../../users/user.entity.js';
import { ProviderIntents } from '../provider-operations/provider-operations.module.js';
import { lockAdminEligibility } from './admin-eligibility-lock.js';
import { AuthAccountSecurityEntity } from './auth-account-security.entity.js';
import { StaffAccountSecurity } from './staff-account-security.service.js';
import { StaffSessionRecords } from './staff-session-records.service.js';
import { staffDatabaseTime, staffTransaction } from './staff-transaction.js';

@Injectable()
export class StaffProviderDrift {
  constructor(
    private readonly db: DataSource,
    private readonly security: StaffAccountSecurity,
    private readonly sessions: StaffSessionRecords,
    private readonly provider: ProviderIntents,
    private readonly audit: AuditService,
  ) {}

  async recordBlocked(
    subject: string,
    attemptId: string,
    sampledAt: number,
    request: AuditRequest,
  ) {
    await staffTransaction(this.db, async (manager) => {
      await lockAdminEligibility(manager);
      const user = await manager.findOne(UserEntity, {
        where: { auth0Id: subject },
        lock: { mode: 'pessimistic_write' },
      });
      if (
        !user ||
        !(await manager.findOne(StaffProfileEntity, {
          where: { userId: user.id },
          lock: { mode: 'pessimistic_read' },
        }))
      )
        return;
      const security = await this.security.lock(manager, user.id);
      if (
        !security ||
        security.providerState === 'BLOCKED' ||
        security.updatedAt.getTime() >= sampledAt
      )
        return;
      await this.security.advanceGenerations(manager, security, false);
      const now = await staffDatabaseTime(manager);
      await manager.update(AuthAccountSecurityEntity, user.id, {
        providerState: 'BLOCKED',
        providerCheckedAt: now,
        updatedAt: () =>
          "greatest(clock_timestamp(), updated_at + interval '1 microsecond')",
      });
      const revokedCount = await this.sessions.revoke(
        manager,
        user.id,
        'PROVIDER_DRIFT',
      );
      await this.provider.enqueueDirection(manager, user, 'BLOCK_ACCOUNT');
      await this.audit.append(manager, {
        principal: {
          type: WorkflowActorType.SYSTEM,
          actorRef: 'staff-authentication',
        },
        operation: AuditCorrelation.fromOperation(attemptId),
        request,
        eventVersion: 1,
        eventCategory: 'SECURITY',
        entityType: 'user',
        entityId: user.id,
        reasonCode: 'PROVIDER_DRIFT',
        action: 'ACCOUNT_ELIGIBILITY_LOST',
        afterValue: { outcome: 'BLOCKED', revokedCount },
      });
    });
  }
}
