import { Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';

import { AuditLogEntity, WorkflowActorType } from './audit-log.entity.js';

export interface AuditContext {
  actorId: string;
  requestId: string;
}

interface AuditEvent extends AuditContext {
  action: string;
  entityType: string;
  entityId: string;
  beforeValue?: object;
  afterValue?: object;
}

@Injectable()
export class AuditService {
  async append(manager: EntityManager, event: AuditEvent): Promise<void> {
    if (!manager.queryRunner?.isTransactionActive)
      throw new Error('An active audit transaction is required');

    await manager.insert(AuditLogEntity, {
      actorId: event.actorId,
      actorType: WorkflowActorType.USER,
      action: event.action,
      entityType: event.entityType,
      entityId: event.entityId,
      requestId: event.requestId,
      beforeValue: event.beforeValue,
      afterValue: event.afterValue,
      createdAt: () => 'clock_timestamp()',
    });
  }
}
