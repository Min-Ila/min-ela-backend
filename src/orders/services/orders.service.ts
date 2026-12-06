import { HttpStatus, Inject, Injectable, Optional } from '@nestjs/common';
import {
  DataSource,
  IsNull,
  LessThanOrEqual,
  MoreThan,
  QueryFailedError,
  Raw,
} from 'typeorm';
import type { EntityManager, FindOptionsWhere, Repository } from 'typeorm';

import type { JwtIdentity } from '../../auth/jwt-identity.interface.js';
import { BusinessException } from '../../common/exceptions/business.exception.js';
import { PermissionRegistry } from '../../permissions/permission-registry.js';
import { PermissionScope } from '../../roles/permission-scope.enum.js';
import { RoleCode } from '../../roles/role-code.enum.js';
import { RolesService } from '../../roles/roles.service.js';
import { UserStatus } from '../../users/user-status.enum.js';
import { UsersService } from '../../users/users.service.js';
import { UserEntity } from '../../users/user.entity.js';
import type { UpdateDraftOrderDto } from '../dto/update-draft-order.dto.js';
import type { DeleteDraftOrderQueryDto } from '../dto/delete-draft-order-query.dto.js';
import type { DraftVersionDto } from '../dto/draft-version.dto.js';
import {
  ORDER_DRAFT_DELETE_PERMISSION,
  ORDER_DRAFT_DELETION_PORT,
} from './order-draft-deletion.port.js';
import type { OrderDraftDeletionPort } from './order-draft-deletion.port.js';
import { ORDER_AUDIT_PORT, draftAuditReference } from './order-audit.port.js';
import type { OrderAuditPort } from './order-audit.port.js';
import {
  assertDraftDiscardable,
  deleteDraftAggregate,
} from './draft-deletion.js';
import type { DraftStorageResponseDto } from '../dto/draft-storage.dto.js';
import type { EvaluatedDraftRequirements } from '../validators/draft-rules.types.js';
import { ORDER_GEOGRAPHY_PORT } from './order-geography.port.js';
import type { OrderGeographyPort } from './order-geography.port.js';
import { updateDraftAggregate, versionConflict } from './draft-update.js';
import type { DraftDetailsResponseDto } from '../dto/draft-details-response.dto.js';
import { readDraftDetails } from './draft-details.js';
import { projectStorageQuoteSelection } from './storage-quote-selection.js';
import { projectBoxQuoteFacts } from './box-quote-facts.js';
import { projectFullMovingQuoteFacts } from './full-moving-quote-facts.js';
import { readProgressedOrderDetails } from './order-details.js';
import { readCustomerTimeline } from './order-timeline.js';
import type { CustomerTimelineEventDto } from '../dto/customer-timeline-response.dto.js';
import type { OrderDetailsResponseDto } from '../dto/order-details-response.dto.js';
import {
  assertFurnitureMovingQuoteReadiness,
  toFurnitureMovingBaseFacts,
  toFurnitureMovingSingleTripFacts,
} from './furniture-moving-quote-facts.js';
import { DemoCustomerFlowPolicy } from '../../demo/demo-customer-flow.policy.js';
import { isFutureBookableWindow } from '../../common/time/bookable-window.js';
import { readDraftConfig } from './draft-request-config.js';
import {
  startDemoExecution,
  demoStorageMilestone,
  type DemoExecutionScope,
} from './demo-order-execution.js';
import {
  assessmentWindow,
  DEMO_ASSESSMENT_TRIP_COUNT,
  requireDemoAssessment,
} from './demo-assessment.js';
import { OrderTransportDetailsEntity } from '../entities/order-transport-details.entity.js';
import { TransportMode } from '../enums/transport-mode.enum.js';
import type { FurnitureMovingSingleTripFacts } from './furniture-moving-quote-facts.js';
import type { CreateDraftOrderDto } from '../dto/create-draft-order.dto.js';
import type { OrderQueryDto } from '../dto/order-query.dto.js';
import type { OrderSummaryResponseDto } from '../dto/order-summary-response.dto.js';
import type { PaginatedOrdersResponseDto } from '../dto/paginated-orders-response.dto.js';
import { OrderEntity } from '../entities/order.entity.js';
import { OrderStopEntity } from '../entities/order-stop.entity.js';
import { OrderStatusHistoryEntity } from '../entities/order-status-history.entity.js';
import { WorkflowActorType } from '../../audit/audit-log.entity.js';
import { OrderStopType } from '../enums/order-stop-type.enum.js';
import type {
  FurnitureQuoteOrderFacts,
  CustomerQuoteOrderFacts,
  DemoAssessmentJob,
  OwnedQuoteOrderReference,
  QuoteDecisionOrderReference,
  RecoverableQuoteOrderReference,
} from './order-quote-reader.types.js';
import { OrderStatus } from '../enums/order-status.enum.js';
import {
  IdempotencyService,
  ORDER_DRAFT_CREATE_SCOPE,
  ORDER_DRAFT_UPDATE_SCOPE,
  ORDER_DRAFT_DELETE_SCOPE,
  ORDER_DRAFT_RESTART_SCOPE,
} from '../../idempotency/idempotency.service.js';
import { runDraftCommand } from './draft-idempotency.js';
import { ORDER_CATALOG_PORT } from './order-catalog.port.js';
import type { OrderCatalogPort } from './order-catalog.port.js';

/** The partial unique index already declared on OrderEntity. */
const DRAFT_UNIQUE_INDEX = 'UQ_orders_customer_service_draft';
const MAX_INT = 2147483647;

function draftAlreadyExists() {
  return new BusinessException(
    'ORDER_RECOVERY_DRAFT_EXISTS',
    'Finish or discard your other draft for this service before rescheduling this order',
    HttpStatus.CONFLICT,
  );
}
const SUMMARY_SELECT = {
  id: true,
  orderNumber: true,
  serviceId: true,
  packageId: true,
  status: true,
  version: true,
  createdAt: true,
  updatedAt: true,
} as const;

/** Internal result; not a new HTTP response contract. */
export type StartDraftResult = {
  created: boolean;
  order: OrderSummaryResponseDto;
};

type CustomerOrderPermission =
  | typeof PermissionRegistry.ORDERS_CREATE.code
  | typeof PermissionRegistry.ORDERS_READ.code
  | typeof PermissionRegistry.ORDERS_UPDATE.code
  | typeof PermissionRegistry.QUOTES_REQUEST.code
  | typeof PermissionRegistry.QUOTES_READ.code
  | typeof PermissionRegistry.QUOTES_REJECT.code
  | typeof PermissionRegistry.ASSESSMENTS_REQUEST.code
  | typeof PermissionRegistry.QUOTES_ACCEPT.code
  | typeof ORDER_DRAFT_DELETE_PERMISSION;

@Injectable()
export class OrdersService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly usersService: UsersService,
    private readonly rolesService: RolesService,
    @Inject(ORDER_CATALOG_PORT)
    private readonly catalog: OrderCatalogPort,
    @Inject(ORDER_GEOGRAPHY_PORT)
    private readonly geography: OrderGeographyPort,
    @Inject(ORDER_DRAFT_DELETION_PORT)
    private readonly draftDeletion: OrderDraftDeletionPort,
    @Inject(ORDER_AUDIT_PORT)
    private readonly audit: OrderAuditPort,
    private readonly idempotency: IdempotencyService,
    @Optional() private readonly demo?: DemoCustomerFlowPolicy,
  ) {}

  /**
   * Call only after the customer explicitly starts a request.
   * If there is a draft already, return it without mutation. The UI can offer
   * resume/restart; this method NEVER deletes or replaces the old draft.
   */
  async createDraft(
    identity: JwtIdentity,
    dto: CreateDraftOrderDto,
    requestId: string,
    idempotencyKey: string | undefined,
  ): Promise<StartDraftResult> {
    const customerId = (
      await this.requireCustomer(
        identity,
        PermissionRegistry.ORDERS_CREATE.code,
      )
    ).id;
    this.assertServiceId(dto.serviceId);

    const context = {
      subject: identity.auth0Id,
      userId: customerId,
      scope: ORDER_DRAFT_CREATE_SCOPE,
      key: idempotencyKey,
      payload: { serviceId: dto.serviceId },
    };
    const statusOf = (body: StartDraftResult) =>
      body.created ? HttpStatus.CREATED : HttpStatus.OK;
    try {
      return await runDraftCommand(
        this.dataSource,
        this.idempotency,
        context,
        async (manager) => {
          const orders = manager.getRepository(OrderEntity);
          const existing = await this.findDraft(
            orders,
            customerId,
            dto.serviceId,
          );
          if (existing)
            return { created: false, order: this.toSummary(existing) };
          await this.catalog.assertServiceCanStartDraft(dto.serviceId, manager);
          const saved = await this.insertEmptyDraft(
            manager,
            customerId,
            dto.serviceId,
          );
          await this.audit.appendDraftAudit(
            {
              action: 'DRAFT_CREATED',
              actorId: customerId,
              requestId,
              before: null,
              after: draftAuditReference(saved),
            },
            manager,
          );
          return { created: true, order: this.toSummary(saved) };
        },
        statusOf,
      );
    } catch (error) {
      if (!this.isDraftConflict(error)) throw error;
      // The unique-index loser rolls back its original command. Persist the
      // winner's existing response in a fresh transaction under the same key.
      return runDraftCommand(
        this.dataSource,
        this.idempotency,
        context,
        async (manager) => {
          const existing = await this.findDraft(
            manager.getRepository(OrderEntity),
            customerId,
            dto.serviceId,
          );
          if (!existing)
            throw new BusinessException(
              'DRAFT_CONFLICT',
              'The draft changed concurrently. Refresh and try again.',
              HttpStatus.CONFLICT,
            );
          return { created: false, order: this.toSummary(existing) };
        },
        statusOf,
      );
    }
  }

  /** Read-only lookup before offering resume versus start over. */
  async findDraftForService(
    identity: JwtIdentity,
    serviceId: number,
  ): Promise<OrderSummaryResponseDto | null> {
    const customerId = (
      await this.requireCustomer(identity, PermissionRegistry.ORDERS_READ.code)
    ).id;
    this.assertServiceId(serviceId);
    const order = await this.findDraft(
      this.dataSource.getRepository(OrderEntity),
      customerId,
      serviceId,
    );
    return order ? this.toSummary(order) : null;
  }

  /** Common safe summary, not the full order-detail endpoint. */
  async getOrderSummary(
    identity: JwtIdentity,
    orderId: string,
  ): Promise<OrderSummaryResponseDto> {
    const customerId = (
      await this.requireCustomer(identity, PermissionRegistry.ORDERS_READ.code)
    ).id;
    if (!this.isUuid(orderId)) {
      throw new BusinessException(
        'INVALID_ORDER_ID',
        'Invalid order ID',
        HttpStatus.BAD_REQUEST,
      );
    }
    const order = await this.dataSource.getRepository(OrderEntity).findOne({
      where: { id: orderId, customerId },
      select: SUMMARY_SELECT,
    });
    // Do not reveal whether someone else's order exists.
    if (!order) {
      throw new BusinessException(
        'ORDER_NOT_FOUND',
        'Order was not found',
        HttpStatus.NOT_FOUND,
      );
    }
    return this.toSummary(order);
  }

  /** Resume a saved DRAFT with a consistent version and its saved details. */
  async getDraftDetails(
    identity: JwtIdentity,
    orderId: string,
  ): Promise<DraftDetailsResponseDto> {
    return this.readCustomerOrderDetails(identity, orderId, true);
  }

  /** CUS-015: keep the existing DRAFT response; read saved lifecycle details otherwise. */
  async getOrderDetails(
    identity: JwtIdentity,
    orderId: string,
  ): Promise<DraftDetailsResponseDto | OrderDetailsResponseDto> {
    return this.readCustomerOrderDetails(identity, orderId, false);
  }

  private readCustomerOrderDetails(
    identity: JwtIdentity,
    orderId: string,
    draftOnly: true,
  ): Promise<DraftDetailsResponseDto>;
  private readCustomerOrderDetails(
    identity: JwtIdentity,
    orderId: string,
    draftOnly: false,
  ): Promise<DraftDetailsResponseDto | OrderDetailsResponseDto>;
  private async readCustomerOrderDetails(
    identity: JwtIdentity,
    orderId: string,
    draftOnly: boolean,
  ): Promise<DraftDetailsResponseDto | OrderDetailsResponseDto> {
    const customer = await this.requireCustomer(
      identity,
      PermissionRegistry.ORDERS_READ.code,
    );
    if (!this.isUuid(orderId)) {
      throw new BusinessException(
        'INVALID_ORDER_ID',
        'Invalid order ID',
        HttpStatus.BAD_REQUEST,
      );
    }
    // Multiple aggregate queries must see the same committed snapshot.
    // No pessimistic write lock or update on this read-only code path.
    return this.dataSource.transaction('REPEATABLE READ', async (manager) => {
      const order = await manager.getRepository(OrderEntity).findOne({
        where: { id: orderId, customerId: customer.id },
        select: {
          ...SUMMARY_SELECT,
          customerNotes: true,
          requestConfig: true,
          ...(!draftOnly
            ? {
                confirmedAt: true,
                completedAt: true,
                closedAt: true,
                cancelledAt: true,
                storageCompletedAt: true,
                ...(this.demo?.isEnabled() ? { acceptedQuoteId: true } : {}),
              }
            : {}),
        },
      });
      if (!order)
        throw new BusinessException(
          'ORDER_NOT_FOUND',
          'Order was not found',
          HttpStatus.NOT_FOUND,
        );
      if (order.status !== OrderStatus.DRAFT) {
        if (draftOnly) {
          throw new BusinessException(
            'ORDER_NOT_DRAFT',
            'Only a draft can be resumed',
            HttpStatus.CONFLICT,
          );
        }
        const details = await readProgressedOrderDetails(
          manager,
          order,
          this.geography,
          this.demo?.isEnabled() === true,
        );
        return { ...this.toSummary(order), ...details };
      }
      const details = await readDraftDetails(
        manager,
        order,
        this.catalog,
        this.geography,
        new Date(),
      );
      return Object.assign({}, this.toSummary(order), details);
    });
  }

  /** CUS-026: a customer-safe chronological view, never raw status history. */
  async getOrderTimeline(
    identity: JwtIdentity,
    orderId: string,
  ): Promise<CustomerTimelineEventDto[]> {
    const customer = await this.requireCustomer(
      identity,
      PermissionRegistry.ORDERS_READ.code,
    );
    if (!this.isUuid(orderId)) {
      throw new BusinessException(
        'INVALID_ORDER_ID',
        'Invalid order ID',
        HttpStatus.BAD_REQUEST,
      );
    }
    return this.dataSource.transaction('REPEATABLE READ', async (manager) => {
      const order = await manager.getRepository(OrderEntity).findOne({
        where: { id: orderId, customerId: customer.id },
        select: {
          id: true,
          createdAt: true,
          storageCompletedAt: true,
          ...(this.demo?.isEnabled()
            ? {
                status: true,
                version: true,
                acceptedQuoteId: true,
                completedAt: true,
                closedAt: true,
                requestConfig: true,
              }
            : {}),
        },
      });
      if (!order) {
        throw new BusinessException(
          'ORDER_NOT_FOUND',
          'Order was not found',
          HttpStatus.NOT_FOUND,
        );
      }
      const simulatedStorage =
        this.demo?.isEnabled() &&
        (order.status === OrderStatus.COMPLETED ||
          order.status === OrderStatus.CLOSED)
          ? demoStorageMilestone(
              order,
              readDraftConfig(order.requestConfig).demoExecution,
              true,
            )
          : undefined;
      return readCustomerTimeline(manager, order, simulatedStorage);
    });
  }

  /** My Orders: only customer-owned orders, including DRAFT by default. */
  async listOrders(
    identity: JwtIdentity,
    query: OrderQueryDto,
  ): Promise<PaginatedOrdersResponseDto> {
    const customerId = (
      await this.requireCustomer(identity, PermissionRegistry.ORDERS_READ.code)
    ).id;
    const { page, limit } = query;
    const skip = (page - 1) * limit;
    if (
      !Number.isSafeInteger(page) ||
      page < 1 ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > 100 ||
      !Number.isSafeInteger(skip)
    ) {
      throw new BusinessException(
        'INVALID_PAGINATION',
        'Invalid pagination',
        HttpStatus.BAD_REQUEST,
      );
    }

    const where: FindOptionsWhere<OrderEntity> = { customerId };
    if (query.status != null) {
      if (!Object.values(OrderStatus).includes(query.status)) {
        throw new BusinessException(
          'INVALID_ORDER_STATUS',
          'Invalid order status',
          HttpStatus.BAD_REQUEST,
        );
      }
      where.status = query.status;
    }
    if (query.serviceId != null) {
      this.assertServiceId(query.serviceId);
      where.serviceId = query.serviceId;
    }

    const [orders, total] = await this.dataSource
      .getRepository(OrderEntity)
      .findAndCount({
        where,
        select: SUMMARY_SELECT,
        order: { createdAt: 'DESC', id: 'DESC' },
        skip,
        take: limit,
      });

    return {
      items: orders.map((order) => this.toSummary(order)),
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  /**
   * Internal operation, not a public HTTP route yet. Local requirements are
   * not permission to quote/book; external policies remain to be integrated.
   */
  async updateDraft(
    identity: JwtIdentity,
    orderId: string,
    patch: UpdateDraftOrderDto,
    requestId: string,
    idempotencyKey: string | undefined,
  ): Promise<{
    changed: boolean;
    order: OrderSummaryResponseDto;
    requirements: EvaluatedDraftRequirements;
    temporaryStorage: DraftStorageResponseDto;
  }> {
    const customer = await this.requireCustomer(
      identity,
      PermissionRegistry.ORDERS_UPDATE.code,
    );
    this.assertMutationInput(orderId, patch.expectedVersion);
    if (patch.boxCalculator != null) {
      if (!this.demo?.isEnabled()) {
        throw new BusinessException(
          'BOX_CALCULATOR_UNAVAILABLE',
          'The box calculator is unavailable.',
          HttpStatus.SERVICE_UNAVAILABLE,
        );
      }
      const scope = await this.rolesService.getPermissionScope(
        customer.roleId,
        PermissionRegistry.CALCULATOR_ESTIMATE.code,
      );
      if (scope !== PermissionScope.ALL) {
        throw new BusinessException(
          'ORDER_ACCESS_DENIED',
          'Calculator permission is required.',
          HttpStatus.FORBIDDEN,
        );
      }
    }
    return runDraftCommand(
      this.dataSource,
      this.idempotency,
      {
        subject: identity.auth0Id,
        userId: customer.id,
        scope: ORDER_DRAFT_UPDATE_SCOPE,
        key: idempotencyKey,
        payload: { orderId: orderId.toLowerCase(), patch },
      },
      async (manager) => {
        const order = await this.lockOwnedDraft(
          manager,
          customer.id,
          orderId,
          patch.expectedVersion,
        );
        const before = draftAuditReference(order);
        const contactName =
          [customer.firstName, customer.lastName]
            .filter(Boolean)
            .join(' ')
            .trim() || null;
        const result = await updateDraftAggregate(
          manager,
          order,
          {
            id: customer.id,
            contactName:
              contactName && contactName.length <= 200 ? contactName : null,
            contactPhone: customer.phone || null,
          },
          patch,
          this.catalog,
          this.geography,
          new Date(),
          this.demo?.isEnabled() === true,
        );
        if (result.changed) {
          await this.audit.appendDraftAudit(
            {
              action: 'DRAFT_UPDATED',
              actorId: customer.id,
              requestId,
              before,
              after: draftAuditReference(result.order),
            },
            manager,
          );
        }
        return {
          changed: result.changed,
          order: this.toSummary(result.order),
          requirements: result.requirements,
          temporaryStorage: result.temporaryStorage,
        };
      },
      () => HttpStatus.OK,
    );
  }

  /** Explicitly discard an unused owned draft. No service activation check. */
  async deleteDraft(
    identity: JwtIdentity,
    orderId: string,
    query: DeleteDraftOrderQueryDto,
    requestId: string,
    idempotencyKey: string | undefined,
  ): Promise<void> {
    const customer = await this.requireCustomer(
      identity,
      ORDER_DRAFT_DELETE_PERMISSION,
    );
    this.assertMutationInput(orderId, query.expectedVersion);
    await runDraftCommand(
      this.dataSource,
      this.idempotency,
      {
        subject: identity.auth0Id,
        userId: customer.id,
        scope: ORDER_DRAFT_DELETE_SCOPE,
        key: idempotencyKey,
        payload: {
          orderId: orderId.toLowerCase(),
          expectedVersion: query.expectedVersion,
        },
      },
      async (manager) => {
        const draft = await this.lockOwnedDraft(
          manager,
          customer.id,
          orderId,
          query.expectedVersion,
        );
        await assertDraftDiscardable(manager, draft, this.draftDeletion);
        const before = draftAuditReference(draft);
        await deleteDraftAggregate(manager, draft, query.expectedVersion);
        await this.audit.appendDraftAudit(
          {
            action: 'DRAFT_DELETED',
            actorId: customer.id,
            requestId,
            before,
            after: null,
          },
          manager,
        );
        // Shared idempotency storage requires an object; HTTP DELETE still returns 204 without a body.
        return {};
      },
      () => HttpStatus.NO_CONTENT,
    );
  }

  /** Restart is explicitly requested, never triggered automatically by create. */
  async restartDraft(
    identity: JwtIdentity,
    orderId: string,
    body: DraftVersionDto,
    requestId: string,
    idempotencyKey: string | undefined,
  ): Promise<OrderSummaryResponseDto> {
    const customer = await this.requireCustomer(
      identity,
      ORDER_DRAFT_DELETE_PERMISSION,
    );
    await this.assertCustomerPermission(
      customer.roleId,
      PermissionRegistry.ORDERS_CREATE.code,
    );
    this.assertMutationInput(orderId, body.expectedVersion);
    try {
      return await runDraftCommand(
        this.dataSource,
        this.idempotency,
        {
          subject: identity.auth0Id,
          userId: customer.id,
          scope: ORDER_DRAFT_RESTART_SCOPE,
          key: idempotencyKey,
          payload: {
            orderId: orderId.toLowerCase(),
            expectedVersion: body.expectedVersion,
          },
        },
        async (manager) => {
          const draft = await this.lockOwnedDraft(
            manager,
            customer.id,
            orderId,
            body.expectedVersion,
          );
          await assertDraftDiscardable(manager, draft, this.draftDeletion);

          // A deactivated service can still be discarded, but not restarted.
          // Check before deleting even though everything is in one transaction.
          await this.catalog.assertServiceCanStartDraft(
            draft.serviceId,
            manager,
          );
          const before = draftAuditReference(draft);
          await deleteDraftAggregate(manager, draft, body.expectedVersion);
          const replacement = await this.insertEmptyDraft(
            manager,
            customer.id,
            draft.serviceId,
          );
          await this.audit.appendDraftAudit(
            {
              action: 'DRAFT_RESTARTED',
              actorId: customer.id,
              requestId,
              before,
              after: draftAuditReference(replacement),
            },
            manager,
          );
          return this.toSummary(replacement);
        },
        () => HttpStatus.CREATED,
      );
    } catch (error) {
      // Do not recover restart by returning an unrelated draft. A failed
      // restart rolls back the complete deletion and insertion.
      if (this.isDraftConflict(error)) {
        throw new BusinessException(
          'DRAFT_CONFLICT',
          'The draft changed concurrently. Refresh and try again.',
          HttpStatus.CONFLICT,
        );
      }
      throw error;
    }
  }

  /** Authorize quote requests independently of the order's editable state. */
  async getOwnedQuoteOrderReference(
    identity: JwtIdentity,
    orderId: string,
    permission: CustomerOrderPermission = PermissionRegistry.QUOTES_REQUEST
      .code,
    manager?: EntityManager,
  ): Promise<OwnedQuoteOrderReference> {
    const customer = await this.requireCustomer(identity, permission, manager);
    if (!this.isUuid(orderId)) {
      throw new BusinessException(
        'INVALID_ORDER_ID',
        'Invalid order ID',
        HttpStatus.BAD_REQUEST,
      );
    }
    const order = await (manager ?? this.dataSource)
      .getRepository(OrderEntity)
      .findOne({
        where: { id: orderId.toLowerCase(), customerId: customer.id },
        select: { id: true, customerId: true },
      });
    if (!order) {
      throw new BusinessException(
        'ORDER_NOT_FOUND',
        'Order was not found',
        HttpStatus.NOT_FOUND,
      );
    }
    return { orderId: order.id, customerId: order.customerId };
  }

  /**
   * Quotes-owned rejection boundary. Lock the owning order first so quote
   * status changes cannot race acceptance or a replacement quote.
   */
  async lockOwnedQuoteOrderForReject(
    identity: JwtIdentity,
    orderId: string,
    expectedVersion: number,
    manager: EntityManager,
  ): Promise<QuoteDecisionOrderReference> {
    if (!manager.queryRunner?.isTransactionActive) {
      throw new Error('An active transaction is required');
    }
    const customer = await this.requireCustomer(
      identity,
      PermissionRegistry.QUOTES_REJECT.code,
      manager,
    );
    this.assertMutationInput(orderId, expectedVersion);
    const order = await this.lockOwnedQuoteCandidate(
      manager,
      customer.id,
      orderId,
      expectedVersion,
    );
    if (order.status !== OrderStatus.AWAITING_APPROVAL) {
      throw new BusinessException(
        'QUOTE_ORDER_NOT_AWAITING_APPROVAL',
        'The order is not awaiting a quote decision',
        HttpStatus.CONFLICT,
      );
    }
    return {
      orderId: order.id,
      customerId: order.customerId,
      version: order.version,
      status: OrderStatus.AWAITING_APPROVAL,
    };
  }

  /** Internal quote preparation; current checks alone do not authorize issuance. */
  async inspectFurnitureMovingDraftForQuote(
    identity: JwtIdentity,
    orderId: string,
    expectedVersion: number,
    manager: EntityManager,
  ): Promise<DraftDetailsResponseDto> {
    const { details } = await this.prepareFurnitureMovingDraftForQuote(
      identity,
      orderId,
      expectedVersion,
      manager,
    );
    return details;
  }

  /**
   * CUS-024: customer requests an inspection. This development implementation
   * records intent but never creates a staff assignment or claims a real report.
   */
  async requestFurnitureAssessment(
    identity: JwtIdentity,
    orderId: string,
    expectedVersion: number,
    preferredWindow: { startAt: string; endAt: string } | undefined,
    requestId: string,
  ): Promise<OrderDetailsResponseDto> {
    if (!this.demo?.isEnabled()) {
      throw new BusinessException(
        'ASSESSMENT_UNAVAILABLE',
        'Inspection requests are unavailable.',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
    this.assertMutationInput(orderId, expectedVersion);
    return this.dataSource.transaction('REPEATABLE READ', async (manager) => {
      const customer = await this.requireCustomer(
        identity,
        PermissionRegistry.ASSESSMENTS_REQUEST.code,
        manager,
      );
      const orders = manager.getRepository(OrderEntity);
      const order = await orders.findOne({
        where: { id: orderId, customerId: customer.id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!order)
        throw new BusinessException(
          'ORDER_NOT_FOUND',
          'Order was not found',
          HttpStatus.NOT_FOUND,
        );
      const config = readDraftConfig(order.requestConfig);
      if (order.status === OrderStatus.AWAITING_INSPECTION) {
        const assessment = requireDemoAssessment(order, true);
        const normalized = preferredWindow
          ? {
              startAt: new Date(preferredWindow.startAt).toISOString(),
              endAt: new Date(preferredWindow.endAt).toISOString(),
            }
          : undefined;
        if (
          (expectedVersion !== order.version &&
            expectedVersion !== order.version - 1) ||
          normalized?.startAt !== assessment.preferredWindow?.startAt ||
          normalized?.endAt !== assessment.preferredWindow?.endAt
        )
          throw versionConflict();
        return Object.assign(
          {},
          this.toSummary(order),
          await readProgressedOrderDetails(manager, order, this.geography),
        );
      }
      if (order.status !== OrderStatus.DRAFT) {
        throw new BusinessException(
          'ORDER_NOT_DRAFT',
          'Only a draft may request an inspection.',
          HttpStatus.CONFLICT,
        );
      }
      if (order.version !== expectedVersion) throw versionConflict();
      if (order.version >= MAX_INT)
        throw new BusinessException(
          'ORDER_VERSION_EXHAUSTED',
          'Order version is exhausted',
          HttpStatus.CONFLICT,
        );
      const policy = await this.catalog.resolveDraftPolicy(
        order.serviceId,
        order.packageId,
        manager,
        'write',
      );
      if (
        policy.kind !== 'FURNITURE_MOVING' ||
        config.inspectionRequested !== true ||
        config.demoAssessment
      ) {
        throw new BusinessException(
          'ASSESSMENT_NOT_APPLICABLE',
          'Select the inspection option for Furniture Moving first.',
          HttpStatus.UNPROCESSABLE_ENTITY,
        );
      }
      const now = new Date();
      const details = Object.assign(
        {},
        this.toSummary(order),
        await readDraftDetails(
          manager,
          order,
          this.catalog,
          this.geography,
          now,
          policy,
          customer.id,
        ),
      );
      assertFurnitureMovingQuoteReadiness(details);
      toFurnitureMovingBaseFacts(
        details,
        null,
        this.demo?.isEnabled() === true,
      );
      if (details.extraComponentCodes.length || order.packageId !== null) {
        throw new BusinessException(
          'QUOTE_FLOW_UNSUPPORTED',
          'Only Furniture Moving without add-ons is supported.',
          HttpStatus.UNPROCESSABLE_ENTITY,
        );
      }
      const window = assessmentWindow(
        preferredWindow,
        details.windows.moving,
        now,
      );
      const nextVersion = order.version + 1;
      const updated = await orders.update(
        {
          id: order.id,
          customerId: customer.id,
          status: OrderStatus.DRAFT,
          version: order.version,
        },
        {
          status: OrderStatus.AWAITING_INSPECTION,
          version: nextVersion,
          requestConfig: {
            ...config,
            demoAssessment: {
              status: 'REQUESTED',
              source: 'DEVELOPMENT_SIMULATED',
              requestVersion: nextVersion,
              ...(window ? { preferredWindow: window } : {}),
            },
          },
        },
      );
      if (updated.affected !== 1) throw versionConflict();
      await manager.getRepository(OrderStatusHistoryEntity).insert({
        orderId: order.id,
        fromStatus: OrderStatus.DRAFT,
        toStatus: OrderStatus.AWAITING_INSPECTION,
        orderVersion: nextVersion,
        actorType: WorkflowActorType.USER,
        changedBy: customer.id,
        actionCode: 'ASSESSMENT_REQUESTED',
        reason: null,
      });
      const next = await orders.findOneByOrFail({
        id: order.id,
        customerId: customer.id,
      });
      await this.audit.appendDraftAudit(
        {
          action: 'ORDER_ASSESSMENT_REQUESTED',
          actorId: customer.id,
          requestId,
          before: { ...draftAuditReference(order), status: OrderStatus.DRAFT },
          after: {
            ...draftAuditReference(next),
            status: OrderStatus.AWAITING_INSPECTION,
          },
        },
        manager,
      );
      return Object.assign(
        {},
        this.toSummary(next),
        await readProgressedOrderDetails(manager, next, this.geography),
      );
    });
  }

  private async prepareFurnitureMovingDraftForQuote(
    identity: JwtIdentity,
    orderId: string,
    expectedVersion: number,
    manager: EntityManager,
    allowAwaitingApproval = false,
    permission:
      | typeof PermissionRegistry.QUOTES_REQUEST.code
      | typeof PermissionRegistry.QUOTES_ACCEPT.code = PermissionRegistry
      .QUOTES_REQUEST.code,
  ): Promise<{ order: OrderEntity; details: DraftDetailsResponseDto }> {
    if (!manager.queryRunner?.isTransactionActive) {
      throw new Error('An active transaction is required');
    }

    const customer = await this.requireCustomer(identity, permission, manager);

    this.assertMutationInput(orderId, expectedVersion);

    const order = allowAwaitingApproval
      ? await this.lockOwnedQuoteCandidate(
          manager,
          customer.id,
          orderId,
          expectedVersion,
        )
      : await this.lockOwnedDraft(
          manager,
          customer.id,
          orderId,
          expectedVersion,
        );

    return this.prepareLockedFurnitureOrder(manager, order);
  }

  private async prepareLockedFurnitureOrder(
    manager: EntityManager,
    order: OrderEntity,
    resolvedPolicy?: import('./order-catalog.port.js').OrderDraftPolicy,
  ) {
    const policy =
      resolvedPolicy ??
      (await this.catalog.resolveDraftPolicy(
        order.serviceId,
        order.packageId,
        manager,
        'write',
      ));

    if (policy.kind !== 'FURNITURE_MOVING') {
      throw new BusinessException(
        'SERVICE_NOT_SUPPORTED',
        'This operation supports Furniture Moving only.',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    const config = readDraftConfig(order.requestConfig);
    const assessment =
      config.inspectionRequested === true && order.status !== OrderStatus.DRAFT
        ? requireDemoAssessment(order, this.demo?.isEnabled() === true)
        : undefined;
    const details = await readDraftDetails(
      manager,
      order,
      this.catalog,
      this.geography,
      new Date(),
      policy,
      order.customerId,
      assessment?.status === 'APPROVED'
        ? assessment.approvedTripCount
        : undefined,
    );

    return {
      order,
      details: { ...this.toSummary(order), ...details },
    };
  }

  /**
   * Quote orchestration can collect these facts in a short transaction, call
   * external routing after commit, then revalidate the order/version and
   * compare the facts in its issuance transaction before using that route.
   * Availability, tax policy, and quote issuance are not owned by Orders.
   */
  async getFurnitureMovingSingleTripFacts(
    identity: JwtIdentity,
    orderId: string,
    expectedVersion: number,
    manager: EntityManager,
  ): Promise<FurnitureMovingSingleTripFacts> {
    const draft = await this.inspectFurnitureMovingDraftForQuote(
      identity,
      orderId,
      expectedVersion,
      manager,
    );
    return toFurnitureMovingSingleTripFacts(draft);
  }

  /** Complete Orders-owned facts for the Single Trip quote contract. */
  async getFurnitureMovingQuoteOrderFacts(
    identity: JwtIdentity,
    orderId: string,
    expectedVersion: number,
    manager: EntityManager,
    permission:
      | typeof PermissionRegistry.QUOTES_REQUEST.code
      | typeof PermissionRegistry.QUOTES_ACCEPT.code = PermissionRegistry
      .QUOTES_REQUEST.code,
  ): Promise<FurnitureQuoteOrderFacts> {
    const { order, details } = await this.prepareFurnitureMovingDraftForQuote(
      identity,
      orderId,
      expectedVersion,
      manager,
      true,
      permission,
    );
    return this.projectFurnitureQuoteFacts(manager, order, details);
  }

  /** Shared customer quote dispatch. Existing Furniture Moving and assessment
   * paths remain unchanged; box flows require the non-production opt-in. */
  async getCustomerQuoteOrderFacts(
    identity: JwtIdentity,
    orderId: string,
    expectedVersion: number,
    manager: EntityManager,
    permission:
      | typeof PermissionRegistry.QUOTES_REQUEST.code
      | typeof PermissionRegistry.QUOTES_ACCEPT.code = PermissionRegistry
      .QUOTES_REQUEST.code,
  ): Promise<CustomerQuoteOrderFacts> {
    if (!manager.queryRunner?.isTransactionActive)
      throw new Error('An active transaction is required');
    this.assertMutationInput(orderId, expectedVersion);
    const customer = await this.requireCustomer(identity, permission, manager);
    const order = await this.lockOwnedQuoteCandidate(
      manager,
      customer.id,
      orderId,
      expectedVersion,
    );
    const policy = await this.catalog.resolveDraftPolicy(
      order.serviceId,
      order.packageId,
      manager,
      'write',
    );
    if (policy.kind === 'FURNITURE_MOVING') {
      const { details } = await this.prepareLockedFurnitureOrder(
        manager,
        order,
        policy,
      );
      return this.projectFurnitureQuoteFacts(manager, order, details);
    }
    if (
      (policy.kind !== 'BOX_RENTAL' &&
        policy.kind !== 'BOX_RENTAL_MOVING' &&
        policy.kind !== 'FULL_MOVING') ||
      !this.demo?.isEnabled()
    ) {
      throw new BusinessException(
        'SERVICE_NOT_SUPPORTED',
        'Automatic quote issuance is not available for this service.',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }
    const details = await readDraftDetails(
      manager,
      order,
      this.catalog,
      this.geography,
      new Date(),
      policy,
      order.customerId,
    );
    const stops = await manager.getRepository(OrderStopEntity).find({
      where: { orderId: order.id },
      select: { id: true, stopType: true },
      order: { sequenceNo: 'ASC', id: 'ASC' },
    });
    if (policy.kind === 'FULL_MOVING')
      return projectFullMovingQuoteFacts(
        order,
        Object.assign({}, this.toSummary(order), details),
        policy,
        stops,
      );
    return projectBoxQuoteFacts(
      order,
      Object.assign({}, this.toSummary(order), details),
      policy.kind,
      stops,
      true,
    );
  }

  private async projectFurnitureQuoteFacts(
    manager: EntityManager,
    order: OrderEntity,
    details: DraftDetailsResponseDto,
  ): Promise<FurnitureQuoteOrderFacts> {
    const assessment =
      details.inspectionRequested === true && order.status !== OrderStatus.DRAFT
        ? requireDemoAssessment(order, this.demo?.isEnabled() === true)
        : undefined;
    const approvedTripCount =
      assessment?.status === 'APPROVED'
        ? assessment.approvedTripCount
        : DEMO_ASSESSMENT_TRIP_COUNT;
    if (assessment) assertFurnitureMovingQuoteReadiness(details);
    const allowDemoStorage = this.demo?.isEnabled() === true;
    const facts = assessment
      ? toFurnitureMovingBaseFacts(
          details,
          {
            flow: 'CONSULTATION' as const,
            approvedCount: approvedTripCount,
          },
          allowDemoStorage,
        )
      : toFurnitureMovingSingleTripFacts(details, allowDemoStorage);
    const storage = projectStorageQuoteSelection(
      details.temporaryStorage,
      allowDemoStorage,
    );
    if (details.extraComponentCodes.length !== 0 || order.packageId !== null) {
      throw new BusinessException(
        'QUOTE_FLOW_UNSUPPORTED',
        'Only Furniture Moving without add-ons is supported.',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }
    const movingWindow = details.windows.moving;
    if (!movingWindow) throw new Error('Expected a validated moving window');

    // Read the actual stop IDs, not the address-book IDs. The parent is
    // already locked and the snapshot is checked in the same transaction.
    const stops = await manager.getRepository(OrderStopEntity).find({
      where: { orderId: order.id },
      select: { id: true, stopType: true },
      order: { sequenceNo: 'ASC', id: 'ASC' },
    });
    const pickup = stops.find((stop) => stop.stopType === OrderStopType.PICKUP);
    const dropoff = stops.find(
      (stop) => stop.stopType === OrderStopType.DROPOFF,
    );
    if (
      stops.length !== 2 ||
      !pickup ||
      !dropoff ||
      !this.isUuid(pickup.id) ||
      !this.isUuid(dropoff.id) ||
      pickup.id === dropoff.id
    ) {
      throw new Error('Expected two distinct persisted Furniture Moving stops');
    }
    return {
      orderId: order.id,
      customerId: order.customerId,
      version: facts.orderVersion,
      status:
        order.status === OrderStatus.DRAFT
          ? OrderStatus.DRAFT
          : order.status === OrderStatus.AWAITING_INSPECTION
            ? OrderStatus.AWAITING_INSPECTION
            : OrderStatus.AWAITING_APPROVAL,
      serviceId: facts.serviceId,
      serviceSlug: facts.serviceSlug,
      submissionReady: true,
      tripFlow: assessment ? 'CONSULTATION' : 'SINGLE_TRIP',
      ...(assessment
        ? {
            approvedTripCount,
            assessmentRequestVersion: assessment.requestVersion,
          }
        : {}),
      hasAdditionalServices: false,
      ...(storage ? { storage } : {}),
      origin: { ...facts.origin, stopId: pickup.id },
      destination: { ...facts.destination, stopId: dropoff.id },
      movingWindow: { ...movingWindow },
    };
  }

  /**
   * Quotes calls only after inserting the FINAL quote and its lines.
   * All writes use the caller's transaction; any error rolls back issuance.
   */
  async markFurnitureQuoteIssued(
    identity: JwtIdentity,
    orderId: string,
    expectedVersion: number,
    requestId: string,
    manager: EntityManager,
  ): Promise<number> {
    if (!manager.queryRunner?.isTransactionActive) {
      throw new Error('An active transaction is required');
    }
    const customer = await this.requireCustomer(
      identity,
      PermissionRegistry.QUOTES_REQUEST.code,
      manager,
    );
    this.assertMutationInput(orderId, expectedVersion);
    const order = await this.lockOwnedQuoteCandidate(
      manager,
      customer.id,
      orderId,
      expectedVersion,
    );
    // A replacement quote for the unchanged pending request is not a new
    // status transition and must not produce duplicate history or versions.
    if (order.status === OrderStatus.AWAITING_APPROVAL) return order.version;
    if (order.version >= MAX_INT) {
      throw new BusinessException(
        'ORDER_VERSION_EXHAUSTED',
        'Order version is exhausted',
        HttpStatus.CONFLICT,
      );
    }
    const next = {
      ...order,
      status: OrderStatus.AWAITING_APPROVAL,
      version: order.version + 1,
    };
    const updated = await manager.getRepository(OrderEntity).update(
      {
        id: order.id,
        customerId: customer.id,
        status: OrderStatus.DRAFT,
        version: order.version,
      },
      { status: next.status, version: next.version },
    );
    if (updated.affected !== 1) throw versionConflict();
    await manager.getRepository(OrderStatusHistoryEntity).insert({
      orderId: order.id,
      fromStatus: OrderStatus.DRAFT,
      toStatus: next.status,
      orderVersion: next.version,
      actorType: WorkflowActorType.USER,
      changedBy: customer.id,
      actionCode: 'QUOTE_ISSUED',
      reason: null,
    });
    await this.audit.appendDraftAudit(
      {
        action: 'ORDER_QUOTE_ISSUED',
        actorId: customer.id,
        requestId,
        before: { ...draftAuditReference(order), status: OrderStatus.DRAFT },
        after: {
          ...draftAuditReference(next),
          status: OrderStatus.AWAITING_APPROVAL,
        },
      },
      manager,
    );
    return next.version;
  }

  /**
   * Persistent, versioned queue of already requested inspections. Only the
   * development worker may consume it; no customer action completes a report.
   * The keyset cursor prevents a failed job from starving the remaining orders.
   */
  async listDemoAssessmentJobs(
    afterOrderId?: string,
  ): Promise<DemoAssessmentJob[]> {
    if (!this.demo?.isEnabled()) return [];
    const rows = await this.dataSource.getRepository(OrderEntity).find({
      where: {
        status: OrderStatus.AWAITING_INSPECTION,
        acceptedQuoteId: IsNull(),
        updatedAt: LessThanOrEqual(new Date(Date.now() - 10_000)),
        requestConfig: Raw(
          (alias) =>
            `${alias} -> 'demoAssessment' ->> 'status' = 'REQUESTED' AND ${alias} -> 'demoAssessment' ->> 'source' = 'DEVELOPMENT_SIMULATED'`,
        ),
        ...(afterOrderId ? { id: MoreThan(afterOrderId) } : {}),
      },
      select: { id: true, customerId: true, version: true },
      order: { id: 'ASC' },
      take: 20,
    });
    return rows.map(({ id, customerId, version }) => ({
      orderId: id,
      customerId,
      expectedVersion: version,
    }));
  }

  private async lockDemoAssessmentJob(
    manager: EntityManager,
    job: DemoAssessmentJob,
  ): Promise<OrderEntity> {
    if (!manager.queryRunner?.isTransactionActive)
      throw new Error('An active transaction is required');
    if (!this.demo?.isEnabled())
      throw new BusinessException(
        'ASSESSMENT_UNAVAILABLE',
        'Inspection requests are unavailable.',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    this.assertMutationInput(job.orderId, job.expectedVersion);
    // Lock account before order (same locking order as customer commands).
    const account = await manager
      .createQueryBuilder(UserEntity, 'account')
      .innerJoinAndSelect('account.role', 'role')
      .where({ id: job.customerId })
      .setLock('pessimistic_read', undefined, ['account'])
      .getOne();
    if (
      !account ||
      account.status !== UserStatus.ACTIVE ||
      account.role?.code !== RoleCode.CUSTOMER
    ) {
      throw new BusinessException(
        'ORDER_ACCESS_DENIED',
        'An active customer account is required',
        HttpStatus.FORBIDDEN,
      );
    }
    await this.assertCustomerPermission(
      account.roleId,
      PermissionRegistry.ASSESSMENTS_REQUEST.code,
      manager,
    );
    const order = await this.lockOwnedQuoteCandidate(
      manager,
      account.id,
      job.orderId,
      job.expectedVersion,
      true,
    );
    if (
      order.status !== OrderStatus.AWAITING_INSPECTION ||
      order.updatedAt.getTime() > Date.now() - 10_000
    ) {
      throw new BusinessException(
        'ASSESSMENT_NOT_PENDING',
        'No pending inspection is ready.',
        HttpStatus.CONFLICT,
      );
    }
    requireDemoAssessment(order, true);
    return order;
  }

  async lockDemoAssessmentQuoteFacts(
    manager: EntityManager,
    job: DemoAssessmentJob,
  ): Promise<FurnitureQuoteOrderFacts> {
    const order = await this.lockDemoAssessmentJob(manager, job);
    const prepared = await this.prepareLockedFurnitureOrder(manager, order);
    return this.projectFurnitureQuoteFacts(manager, order, prepared.details);
  }

  /** Atomically persist the simulated result only after successful final pricing. */
  async markDemoAssessmentQuoteIssued(
    manager: EntityManager,
    job: DemoAssessmentJob,
    operationId: string,
  ): Promise<number> {
    const order = await this.lockDemoAssessmentJob(manager, job);
    const assessment = requireDemoAssessment(order, true);
    if (order.version >= MAX_INT)
      throw new BusinessException(
        'ORDER_VERSION_EXHAUSTED',
        'Order version is exhausted',
        HttpStatus.CONFLICT,
      );
    const next = {
      ...draftAuditReference(order),
      status: OrderStatus.AWAITING_APPROVAL as const,
      version: order.version + 1,
    };
    const transport = await manager
      .getRepository(OrderTransportDetailsEntity)
      .update(
        {
          orderId: order.id,
          transportMode: TransportMode.TRIP_BASED,
          tripCount: IsNull(),
        },
        { tripCount: DEMO_ASSESSMENT_TRIP_COUNT },
      );
    if (transport.affected !== 1) throw versionConflict();
    const updated = await manager.getRepository(OrderEntity).update(
      {
        id: order.id,
        customerId: order.customerId,
        status: OrderStatus.AWAITING_INSPECTION,
        version: order.version,
      },
      {
        status: next.status,
        version: next.version,
        requestConfig: {
          ...readDraftConfig(order.requestConfig),
          demoAssessment: {
            ...assessment,
            status: 'APPROVED',
            approvedTripCount: DEMO_ASSESSMENT_TRIP_COUNT,
          },
        },
      },
    );
    if (updated.affected !== 1) throw versionConflict();
    await manager.getRepository(OrderStatusHistoryEntity).insert({
      orderId: order.id,
      fromStatus: OrderStatus.AWAITING_INSPECTION,
      toStatus: next.status,
      orderVersion: next.version,
      actorType: WorkflowActorType.SYSTEM,
      changedBy: null,
      actionCode: 'ASSESSMENT_RESULT_QUOTE_ISSUED',
      reason: null,
    });
    await this.audit.appendDraftAudit(
      {
        action: 'ORDER_ASSESSMENT_QUOTE_ISSUED',
        operationId,
        before: {
          ...draftAuditReference(order),
          status: OrderStatus.AWAITING_INSPECTION,
        },
        after: {
          ...next,
          approvedTripCount: DEMO_ASSESSMENT_TRIP_COUNT,
          assessmentSource: 'DEVELOPMENT_SIMULATED',
        },
      },
      manager,
    );
    return next.version;
  }

  /** Booking owns orchestration; Orders owns the versioned status/history mutation. */
  async markQuoteConfirmed(
    identity: JwtIdentity,
    orderId: string,
    expectedVersion: number,
    quoteId: string,
    confirmedAt: Date,
    requestId: string,
    manager: EntityManager,
    demoScope?: DemoExecutionScope,
  ) {
    if (!manager.queryRunner?.isTransactionActive) {
      throw new Error('An active transaction is required');
    }
    const customer = await this.requireCustomer(
      identity,
      PermissionRegistry.QUOTES_ACCEPT.code,
      manager,
    );
    this.assertMutationInput(orderId, expectedVersion);
    const order = await this.lockOwnedQuoteCandidate(
      manager,
      customer.id,
      orderId,
      expectedVersion,
    );
    if (
      order.status !== OrderStatus.AWAITING_APPROVAL ||
      order.version >= MAX_INT
    ) {
      throw new BusinessException(
        'ORDER_CONFIRMATION_CONFLICT',
        'The order cannot be confirmed in its current state',
        HttpStatus.CONFLICT,
      );
    }
    if (demoScope) this.demo?.assertEnabled();
    if (demoScope && !this.demo?.isEnabled())
      throw new Error('Demo execution unavailable');
    const next = {
      ...draftAuditReference(order),
      version: order.version + 1,
      status: OrderStatus.CONFIRMED as const,
      acceptedQuoteId: quoteId,
      confirmedAt,
    };
    const updated = await manager.getRepository(OrderEntity).update(
      {
        id: order.id,
        customerId: customer.id,
        version: order.version,
        status: OrderStatus.AWAITING_APPROVAL,
      },
      {
        status: next.status,
        version: next.version,
        acceptedQuoteId: quoteId,
        confirmedAt,
        ...(demoScope
          ? {
              requestConfig: {
                ...readDraftConfig(order.requestConfig),
                demoExecution: startDemoExecution(
                  demoScope,
                  quoteId,
                  next.version,
                  confirmedAt,
                ),
              },
            }
          : {}),
      },
    );
    if (updated.affected !== 1) throw versionConflict();
    await manager.getRepository(OrderStatusHistoryEntity).insert({
      orderId: order.id,
      fromStatus: OrderStatus.AWAITING_APPROVAL,
      toStatus: OrderStatus.CONFIRMED,
      orderVersion: next.version,
      actorType: WorkflowActorType.USER,
      changedBy: customer.id,
      actionCode: 'QUOTE_ACCEPTED',
      reason: null,
    });
    await this.audit.appendDraftAudit(
      {
        action: 'ORDER_CONFIRMED',
        actorId: customer.id,
        requestId,
        before: {
          ...draftAuditReference(order),
          status: OrderStatus.AWAITING_APPROVAL,
        },
        after: { ...draftAuditReference(next), status: OrderStatus.CONFIRMED },
      },
      manager,
    );
    return {
      orderId: order.id,
      orderNumber: order.orderNumber,
      status: next.status,
      version: next.version,
      acceptedQuoteId: quoteId,
    };
  }

  /**
   * ORD-01. Quotes orchestrates recovery and Orders owns eligibility. Lock the
   * order before any quote row so recovery serializes with acceptance,
   * rejection and issuance. Eligibility is the complement of the Booking
   * window rule: at least one persisted appointment is no longer bookable.
   */
  async lockQuotedOrderForRecovery(
    identity: JwtIdentity,
    orderId: string,
    expectedVersion: number,
    manager: EntityManager,
    now = new Date(),
  ): Promise<RecoverableQuoteOrderReference> {
    if (!manager.queryRunner?.isTransactionActive) {
      throw new Error('An active transaction is required');
    }
    const customer = await this.requireCustomer(
      identity,
      PermissionRegistry.ORDERS_UPDATE.code,
      manager,
    );
    this.assertMutationInput(orderId, expectedVersion);
    const orders = manager.getRepository(OrderEntity);
    const order = await orders.findOne({
      where: { id: orderId.toLowerCase(), customerId: customer.id },
      lock: { mode: 'pessimistic_write' },
    });
    if (!order) {
      throw new BusinessException(
        'ORDER_NOT_FOUND',
        'Order was not found',
        HttpStatus.NOT_FOUND,
      );
    }
    if (
      order.status !== OrderStatus.AWAITING_APPROVAL ||
      order.acceptedQuoteId != null
    ) {
      throw new BusinessException(
        'ORDER_RECOVERY_NOT_ELIGIBLE',
        'Only an unconfirmed quoted order can be recovered for rescheduling',
        HttpStatus.CONFLICT,
      );
    }
    if (order.version !== expectedVersion) throw versionConflict();
    if (order.version >= MAX_INT) {
      throw new BusinessException(
        'ORDER_VERSION_EXHAUSTED',
        'Order version is exhausted',
        HttpStatus.CONFLICT,
      );
    }
    const stops = await manager.getRepository(OrderStopEntity).find({
      where: { orderId: order.id },
      select: { id: true, windowStartAt: true, windowEndAt: true },
    });
    const windows = stops.flatMap(({ windowStartAt, windowEndAt }) =>
      windowStartAt && windowEndAt
        ? [
            {
              startAt: windowStartAt.toISOString(),
              endAt: windowEndAt.toISOString(),
            },
          ]
        : [],
    );
    if (windows.every((window) => isFutureBookableWindow(window, now))) {
      throw new BusinessException(
        'ORDER_APPOINTMENT_NOT_EXPIRED',
        'The scheduled appointment is still available. Accept or reject the current quote instead.',
        HttpStatus.CONFLICT,
      );
    }
    if (await this.findDraft(orders, customer.id, order.serviceId)) {
      throw draftAlreadyExists();
    }
    return {
      orderId: order.id,
      customerId: customer.id,
      version: order.version,
      status: OrderStatus.AWAITING_APPROVAL,
    };
  }

  /**
   * ORD-01. Return the same order to DRAFT and invalidate the obsolete
   * appointment. Quote history, status history and Audit stay append-only.
   * The approved development assessment is tied to the old schedule, so the
   * customer requests it again under the existing draft rules.
   */
  async markRecoveredForRescheduling(
    reference: RecoverableQuoteOrderReference,
    requestId: string,
    manager: EntityManager,
  ): Promise<OrderSummaryResponseDto> {
    if (!manager.queryRunner?.isTransactionActive) {
      throw new Error('An active transaction is required');
    }
    const orders = manager.getRepository(OrderEntity);
    const order = await orders.findOne({
      where: { id: reference.orderId, customerId: reference.customerId },
      lock: { mode: 'pessimistic_write' },
    });
    if (
      !order ||
      order.status !== OrderStatus.AWAITING_APPROVAL ||
      order.acceptedQuoteId != null ||
      order.version !== reference.version
    ) {
      throw versionConflict();
    }
    const config = readDraftConfig(order.requestConfig);
    const approvedTripCount =
      config.demoAssessment?.status === 'APPROVED'
        ? config.demoAssessment.approvedTripCount
        : undefined;
    const retained = { ...config };
    delete retained.demoAssessment;
    delete retained.pendingWindows;
    const nextVersion = order.version + 1;
    let updated;
    try {
      updated = await orders.update(
        {
          id: order.id,
          customerId: reference.customerId,
          status: OrderStatus.AWAITING_APPROVAL,
          version: order.version,
          acceptedQuoteId: IsNull(),
        },
        {
          status: OrderStatus.DRAFT,
          version: nextVersion,
          requestConfig: retained,
        },
      );
    } catch (error) {
      if (this.isDraftConflict(error)) throw draftAlreadyExists();
      throw error;
    }
    if (updated.affected !== 1) throw versionConflict();
    await manager
      .getRepository(OrderStopEntity)
      .update(
        { orderId: order.id },
        { windowStartAt: null, windowEndAt: null },
      );
    if (approvedTripCount !== undefined) {
      await manager.getRepository(OrderTransportDetailsEntity).update(
        {
          orderId: order.id,
          transportMode: TransportMode.TRIP_BASED,
          tripCount: approvedTripCount,
        },
        { tripCount: null },
      );
    }
    await manager.getRepository(OrderStatusHistoryEntity).insert({
      orderId: order.id,
      fromStatus: OrderStatus.AWAITING_APPROVAL,
      toStatus: OrderStatus.DRAFT,
      orderVersion: nextVersion,
      actorType: WorkflowActorType.USER,
      changedBy: reference.customerId,
      actionCode: 'APPOINTMENT_EXPIRED_RECOVERY',
      reason: null,
    });
    const next = await orders.findOneOrFail({
      where: { id: order.id, customerId: reference.customerId },
      select: SUMMARY_SELECT,
    });
    await this.audit.appendDraftAudit(
      {
        action: 'ORDER_RECOVERED_FOR_RESCHEDULING',
        actorId: reference.customerId,
        requestId,
        before: {
          ...draftAuditReference(order),
          status: OrderStatus.AWAITING_APPROVAL,
        },
        after: { ...draftAuditReference(next), status: OrderStatus.DRAFT },
      },
      manager,
    );
    return this.toSummary(next);
  }

  private async lockOwnedQuoteCandidate(
    manager: EntityManager,
    customerId: string,
    orderId: string,
    version: number,
    allowInspection = false,
  ): Promise<OrderEntity> {
    const order = await manager.getRepository(OrderEntity).findOne({
      where: { id: orderId, customerId },
      lock: { mode: 'pessimistic_write' },
    });
    if (!order) {
      throw new BusinessException(
        'ORDER_NOT_FOUND',
        'Order was not found',
        HttpStatus.NOT_FOUND,
      );
    }
    if (order.status === OrderStatus.AWAITING_INSPECTION && !allowInspection) {
      throw new BusinessException(
        'ASSESSMENT_REQUIRED',
        'An approved inspection report is required before final pricing.',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }
    if (
      (order.status !== OrderStatus.DRAFT &&
        order.status !== OrderStatus.AWAITING_APPROVAL &&
        !(
          allowInspection && order.status === OrderStatus.AWAITING_INSPECTION
        )) ||
      order.acceptedQuoteId != null
    ) {
      throw new BusinessException(
        'ORDER_NOT_QUOTABLE',
        'The order is not in an issuable state',
        HttpStatus.CONFLICT,
      );
    }
    if (order.version !== version) throw versionConflict();
    return order;
  }

  private assertMutationInput(orderId: string, version: number): void {
    if (!this.isUuid(orderId)) {
      throw new BusinessException(
        'INVALID_ORDER_ID',
        'Invalid order ID',
        HttpStatus.BAD_REQUEST,
      );
    }
    if (!Number.isInteger(version) || version < 1 || version > MAX_INT) {
      throw new BusinessException(
        'INVALID_ORDER_VERSION',
        'Invalid expected version',
        HttpStatus.BAD_REQUEST,
      );
    }
  }

  private async lockOwnedDraft(
    manager: EntityManager,
    customerId: string,
    orderId: string,
    version: number,
  ): Promise<OrderEntity> {
    const order = await manager.getRepository(OrderEntity).findOne({
      where: { id: orderId, customerId },
      lock: { mode: 'pessimistic_write' },
    });
    if (!order)
      throw new BusinessException(
        'ORDER_NOT_FOUND',
        'Order was not found',
        HttpStatus.NOT_FOUND,
      );
    if (order.status !== OrderStatus.DRAFT) {
      throw new BusinessException(
        'ORDER_NOT_DRAFT',
        'Only a draft can be changed',
        HttpStatus.CONFLICT,
      );
    }
    if (order.version !== version) throw versionConflict();
    return order;
  }

  /** Call after the Catalog check using the caller's transaction only. */
  private async insertEmptyDraft(
    manager: EntityManager,
    customerId: string,
    serviceId: number,
  ): Promise<OrderEntity> {
    const orders = manager.getRepository(OrderEntity);
    const rows: unknown = await manager.query(
      "SELECT nextval('orders_order_number_seq'::regclass)::text AS value",
    );
    const orderNumber = this.formatOrderNumber(rows);
    const inserted = await orders.insert({
      orderNumber,
      customerId,
      createdBy: customerId,
      serviceId,
      status: OrderStatus.DRAFT,
      packageId: null,
      version: 1,
      requestConfig: { schema_version: 1 },
    });
    const id: unknown = inserted.identifiers[0]?.id;
    if (!this.isUuid(id))
      throw new Error('Inserted order did not return a valid UUID');
    const saved = await orders.findOne({
      where: { id, customerId },
      select: SUMMARY_SELECT,
    });
    if (!saved) throw new Error('Inserted order could not be loaded');
    return saved;
  }

  private async requireCustomer(
    identity: JwtIdentity,
    permission: CustomerOrderPermission,
    manager?: EntityManager,
  ): Promise<UserEntity> {
    // The controller will receive this identity ONLY from JwtAuthGuard /
    // CurrentIdentity. Never construct it from body or query parameters.
    if (!identity?.auth0Id) {
      throw new BusinessException(
        'AUTHENTICATION_REQUIRED',
        'Authentication is required',
        HttpStatus.UNAUTHORIZED,
      );
    }

    const user = manager
      ? await this.usersService.findByAuth0Id(
          identity.auth0Id,
          manager,
          'pessimistic_read',
        )
      : await this.usersService.findByAuth0Id(identity.auth0Id);
    if (
      !user ||
      user.status !== UserStatus.ACTIVE ||
      user.role?.code !== RoleCode.CUSTOMER ||
      !this.isUuid(user.id)
    ) {
      throw new BusinessException(
        'ORDER_ACCESS_DENIED',
        'An active customer account is required',
        HttpStatus.FORBIDDEN,
      );
    }

    await this.assertCustomerPermission(user.roleId, permission, manager);
    return user;
  }

  private async assertCustomerPermission(
    roleId: number,
    permission: CustomerOrderPermission,
    manager?: EntityManager,
  ): Promise<void> {
    const scope = manager
      ? await this.rolesService.lockPermissionScope(manager, roleId, permission)
      : await this.rolesService.getPermissionScope(roleId, permission);
    if (scope !== PermissionScope.OWN) {
      throw new BusinessException(
        'ORDER_ACCESS_DENIED',
        'Order permission is required',
        HttpStatus.FORBIDDEN,
      );
    }
  }

  private findDraft(
    orders: Repository<OrderEntity>,
    customerId: string,
    serviceId: number,
  ): Promise<OrderEntity | null> {
    return orders.findOne({
      where: { customerId, serviceId, status: OrderStatus.DRAFT },
      select: SUMMARY_SELECT,
    });
  }

  private toSummary(order: OrderEntity): OrderSummaryResponseDto {
    return {
      id: order.id,
      orderNumber: order.orderNumber,
      serviceId: order.serviceId,
      packageId: order.packageId,
      status: order.status,
      version: order.version,
      createdAt: order.createdAt.toISOString(),
      updatedAt: order.updatedAt.toISOString(),
    };
  }

  private assertServiceId(value: number): void {
    if (!Number.isInteger(value) || value < 1 || value > MAX_INT) {
      throw new BusinessException(
        'INVALID_SERVICE_ID',
        'Invalid service ID',
        HttpStatus.BAD_REQUEST,
      );
    }
  }

  private isUuid(value: unknown): value is string {
    return (
      typeof value === 'string' &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        value,
      )
    );
  }

  private formatOrderNumber(rows: unknown): string {
    const value: unknown = Array.isArray(rows) ? rows[0]?.value : undefined;
    if (typeof value !== 'string' || !/^[1-9][0-9]{0,18}$/.test(value)) {
      throw new Error('Order-number sequence returned an invalid value');
    }
    return 'ORD-' + value.padStart(6, '0');
  }

  private isDraftConflict(error: unknown): boolean {
    if (!(error instanceof QueryFailedError)) return false;
    const driver: unknown = error.driverError;
    return (
      typeof driver === 'object' &&
      driver !== null &&
      'code' in driver &&
      driver.code === '23505' &&
      'constraint' in driver &&
      driver.constraint === DRAFT_UNIQUE_INDEX
    );
  }
}
