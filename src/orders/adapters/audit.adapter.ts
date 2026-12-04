import { Injectable } from '@nestjs/common';
import { isUUID } from 'class-validator';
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
    if (!isUUID(event.requestId, '4'))
      throw new Error('Invalid server request ID for order audit');
    // Restart is one event, anchored to the discarded order, with the replacement in afterValue.
    const reference = event.before ?? event.after;
    await this.audit.append(manager, {
      actorId: event.actorId,
      requestId: event.requestId,
      action: event.action,
      entityType: 'order',
      entityId: reference.id,
      ...(event.before
        ? { beforeValue: draftAuditReference(event.before) }
        : {}),
      ...(event.after ? { afterValue: draftAuditReference(event.after) } : {}),
    });
  }
}
