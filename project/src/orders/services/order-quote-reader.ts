import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { EntityManager } from 'typeorm';

import type { JwtIdentity } from '../../auth/jwt-identity.interface.js';
import type {
  FurnitureQuoteOrderFacts,
  CustomerQuoteOrderFacts,
  DemoAssessmentJob,
  OwnedQuoteOrderReference,
  QuoteDecisionOrderReference,
  QuoteOwnerPermission,
  ReadFurnitureQuoteCommand,
  RecoverableQuoteOrderReference,
} from './order-quote-reader.types.js';
import type { OrderSummaryResponseDto } from '../dto/order-summary-response.dto.js';
import { PermissionRegistry } from '../../permissions/permission-registry.js';
import { OrdersService } from './orders.service.js';

/**
 * Orders public internal read boundary for Quotes. Authorize before replay,
 * validate current request facts only on a new issuance attempt, then repeat
 * under the caller's issuance lock. Never call external routing here.
 */
@Injectable()
export class OrderQuoteReader {
  constructor(
    private readonly orders: OrdersService,
    private readonly dataSource: DataSource,
  ) {}

  readOwned(
    orderId: string,
    identity: JwtIdentity,
    manager: EntityManager,
  ): Promise<OwnedQuoteOrderReference> {
    return this.orders.getOwnedQuoteOrderReference(
      identity,
      orderId,
      undefined,
      manager,
    );
  }

  readOwnedForPermission(
    orderId: string,
    identity: JwtIdentity,
    permission: QuoteOwnerPermission,
  ): Promise<OwnedQuoteOrderReference> {
    return this.orders.getOwnedQuoteOrderReference(
      identity,
      orderId,
      permission,
    );
  }

  lockForReject(
    orderId: string,
    identity: JwtIdentity,
    expectedVersion: number,
    manager: EntityManager,
  ): Promise<QuoteDecisionOrderReference> {
    return this.orders.lockOwnedQuoteOrderForReject(
      identity,
      orderId,
      expectedVersion,
      manager,
    );
  }

  /** ORD-01. Authorize the owner before an idempotent replay. */
  readOwnedForRecovery(
    orderId: string,
    identity: JwtIdentity,
    manager: EntityManager,
  ): Promise<OwnedQuoteOrderReference> {
    return this.orders.getOwnedQuoteOrderReference(
      identity,
      orderId,
      PermissionRegistry.ORDERS_UPDATE.code,
      manager,
    );
  }

  lockForRecovery(
    orderId: string,
    identity: JwtIdentity,
    expectedVersion: number,
    manager: EntityManager,
  ): Promise<RecoverableQuoteOrderReference> {
    return this.orders.lockQuotedOrderForRecovery(
      identity,
      orderId,
      expectedVersion,
      manager,
    );
  }

  markRecovered(
    reference: RecoverableQuoteOrderReference,
    requestId: string,
    manager: EntityManager,
  ): Promise<OrderSummaryResponseDto> {
    return this.orders.markRecoveredForRescheduling(
      reference,
      requestId,
      manager,
    );
  }

  readIssuable(
    command: ReadFurnitureQuoteCommand,
  ): Promise<CustomerQuoteOrderFacts> {
    return this.dataSource.transaction('REPEATABLE READ', (manager) =>
      this.lockIssuable(command, manager),
    );
  }

  lockIssuable(
    command: ReadFurnitureQuoteCommand,
    manager: EntityManager,
  ): Promise<CustomerQuoteOrderFacts> {
    return this.orders.getCustomerQuoteOrderFacts(
      command.identity,
      command.orderId,
      command.expectedVersion,
      manager,
    );
  }

  markIssued(
    command: ReadFurnitureQuoteCommand & { readonly requestId: string },
    manager: EntityManager,
  ): Promise<number> {
    return this.orders.markFurnitureQuoteIssued(
      command.identity,
      command.orderId,
      command.expectedVersion,
      command.requestId,
      manager,
    );
  }

  readDemoAssessment(
    job: DemoAssessmentJob,
  ): Promise<FurnitureQuoteOrderFacts> {
    return this.dataSource.transaction('REPEATABLE READ', (manager) =>
      this.lockDemoAssessment(job, manager),
    );
  }

  lockDemoAssessment(
    job: DemoAssessmentJob,
    manager: EntityManager,
  ): Promise<FurnitureQuoteOrderFacts> {
    return this.orders.lockDemoAssessmentQuoteFacts(manager, job);
  }

  markDemoAssessmentIssued(
    job: DemoAssessmentJob,
    operationId: string,
    manager: EntityManager,
  ): Promise<number> {
    return this.orders.markDemoAssessmentQuoteIssued(manager, job, operationId);
  }
}
