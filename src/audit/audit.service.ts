import { Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';

import { AuditLogEntity } from './audit-log.entity.js';
import { type AuditEvent, projectAuditEvent } from './audit-projections.js';

@Injectable()
export class AuditService {
  async append(manager: EntityManager, event: AuditEvent): Promise<void> {
    if (!manager.queryRunner?.isTransactionActive)
      throw new Error('An active audit transaction is required');

    await manager.insert(AuditLogEntity, {
      ...projectAuditEvent(event),
      createdAt: () => 'clock_timestamp()',
    });
  }
}
