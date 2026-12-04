import { Injectable } from '@nestjs/common';
import { AuditCorrelation, userAuditContext } from '../../audit/audit-event.js';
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
    const request = AuditCorrelation.fromTrustedRequestId(event.requestId);
    // Restart is one event, anchored to the discarded order, with the replacement in afterValue.
    const reference = event.before ?? event.after;
    await this.audit.append(manager, {
      ...userAuditContext(event.actorId, request),
      eventCategory: 'BUSINESS',
      action: event.action,
      entityType: 'order',
      entityId: reference.id,
      ...(event.before
        ? { beforeValue: draftAuditReference(event.before) }
        : {}),
      afterValue: event.after ? draftAuditReference(event.after) : null,
    });
  }
}
