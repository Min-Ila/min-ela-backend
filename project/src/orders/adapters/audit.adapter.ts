import { Injectable } from '@nestjs/common';
import {
  AuditCorrelation,
  userAuditContext,
  assessmentSystemAuditContext,
  demoExecutionSystemAuditContext,
} from '../../audit/audit-event.js';
import type { EntityManager } from 'typeorm';
import { AuditService } from '../../audit/audit.service.js';
import { draftAuditReference } from '../services/order-audit.port.js';
import type {
  DraftAuditEvent,
  OrderAuditPort,
} from '../services/order-audit.port.js';

@Injectable()
export class OrdersAuditAdapter implements OrderAuditPort {
  constructor(private readonly audit: AuditService) {}

  async appendDraftAudit(
    event: DraftAuditEvent,
    manager: EntityManager,
  ): Promise<void> {
    if (event.action === 'ORDER_DEMO_EXECUTION_ADVANCED') {
      await this.audit.append(manager, {
        ...demoExecutionSystemAuditContext(event.operationId),
        eventCategory: 'BUSINESS',
        entityType: 'order',
        action: event.action,
        entityId: event.after.id,
        beforeValue: event.before,
        afterValue: event.after,
      });
      return;
    }
    if (event.action === 'ORDER_ASSESSMENT_QUOTE_ISSUED') {
      await this.audit.append(manager, {
        ...assessmentSystemAuditContext(event.operationId),
        eventCategory: 'BUSINESS',
        entityType: 'order',
        action: event.action,
        entityId: event.after.id,
        beforeValue: event.before,
        afterValue: event.after,
      });
      return;
    }
    const request = AuditCorrelation.fromTrustedRequestId(event.requestId);
    const context = {
      ...userAuditContext(event.actorId, request),
      eventCategory: 'BUSINESS',
      entityType: 'order',
    } as const;
    if (event.action === 'ORDER_QUOTE_ISSUED') {
      await this.audit.append(manager, {
        ...context,
        action: event.action,
        entityId: event.after.id,
        beforeValue: event.before,
        afterValue: event.after,
      });
      return;
    }
    if (event.action === 'ORDER_ASSESSMENT_REQUESTED') {
      await this.audit.append(manager, {
        ...context,
        action: event.action,
        entityId: event.after.id,
        beforeValue: event.before,
        afterValue: event.after,
      });
      return;
    }
    if (event.action === 'ORDER_RECOVERED_FOR_RESCHEDULING') {
      await this.audit.append(manager, {
        ...context,
        action: event.action,
        entityId: event.after.id,
        beforeValue: event.before,
        afterValue: event.after,
      });
      return;
    }
    if (event.action === 'ORDER_CONFIRMED') {
      await this.audit.append(manager, {
        ...context,
        action: event.action,
        entityId: event.after.id,
        beforeValue: event.before,
        afterValue: event.after,
      });
      return;
    }
    // Restart is one event, anchored to the discarded order, with the replacement in afterValue.
    const reference = event.before ?? event.after;
    await this.audit.append(manager, {
      ...context,
      action: event.action,
      entityId: reference.id,
      ...(event.before
        ? { beforeValue: draftAuditReference(event.before) }
        : {}),
      afterValue: event.after ? draftAuditReference(event.after) : null,
    });
  }
}
