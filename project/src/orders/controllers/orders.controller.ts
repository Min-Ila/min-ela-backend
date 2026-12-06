import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiExtraModels,
  getSchemaPath,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { requireServerRequestId } from '../../common/require-server-request-id.js';

import { CurrentIdentity } from '../../auth/current-identity.decorator.js';
import {
  AuthenticationIntent,
  RequirePermission,
} from '../../auth/access-policy.js';
import { PermissionRegistry as P } from '../../permissions/permission-registry.js';
import { PermissionScope } from '../../roles/permission-scope.enum.js';
import type { JwtIdentity } from '../../auth/jwt-identity.interface.js';
import { CreateDraftOrderDto } from '../dto/create-draft-order.dto.js';
import { DeleteDraftOrderQueryDto } from '../dto/delete-draft-order-query.dto.js';
import { DraftDetailsResponseDto } from '../dto/draft-details-response.dto.js';
import { OrderDetailsResponseDto } from '../dto/order-details-response.dto.js';
import { CustomerTimelineEventDto } from '../dto/customer-timeline-response.dto.js';
import { DraftVersionDto } from '../dto/draft-version.dto.js';
import { OrderApiErrorResponseDto } from '../dto/order-api-error-response.dto.js';
import { OrderQueryDto } from '../dto/order-query.dto.js';
import { OrderSummaryResponseDto } from '../dto/order-summary-response.dto.js';
import { PaginatedOrdersResponseDto } from '../dto/paginated-orders-response.dto.js';
import { StartDraftResponseDto } from '../dto/start-draft-response.dto.js';
import { UpdateDraftOrderDto } from '../dto/update-draft-order.dto.js';
import { UpdateDraftResponseDto } from '../dto/update-draft-response.dto.js';
import { OrdersService } from '../services/orders.service.js';

/**
 * Customer orders HTTP boundary. All routes use the shared global AccessGuard.
 */
@ApiTags('Customer - Orders')
@ApiBearerAuth()
@ApiUnauthorizedResponse({
  type: OrderApiErrorResponseDto,
  description: 'Authentication required',
})
@ApiForbiddenResponse({
  type: OrderApiErrorResponseDto,
  description: 'Active CUSTOMER and required OWN permission',
})
@ApiBadRequestResponse({
  type: OrderApiErrorResponseDto,
  description: 'Invalid request input',
})
@Controller({ path: 'orders', version: '1' })
export class OrdersController {
  constructor(private readonly ordersService: OrdersService) {}

  @Post()
  @RequirePermission(
    P.ORDERS_CREATE.code,
    [PermissionScope.OWN],
    AuthenticationIntent.CUSTOMER_PROTECTED,
  )
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description:
      'Reuse the same key only for a retry of the same command (24 hours).',
  })
  @ApiOperation({
    summary: 'Start a draft or retrieve the existing draft for the service',
    description:
      'Requires orders.create OWN. An existing draft is returned unchanged. Never discards an existing draft.',
  })
  @ApiCreatedResponse({
    type: StartDraftResponseDto,
    description: 'New draft created; Location identifies the order',
    headers: {
      Location: {
        schema: { type: 'string' },
        description: 'URI of the new order',
      },
    },
  })
  @ApiOkResponse({
    type: StartDraftResponseDto,
    description: 'Existing draft returned unchanged',
  })
  @ApiNotFoundResponse({
    type: OrderApiErrorResponseDto,
    description: 'Service not found',
  })
  @ApiConflictResponse({
    type: OrderApiErrorResponseDto,
    description: 'Inactive service or concurrent draft conflict',
  })
  async createDraft(
    @CurrentIdentity() identity: JwtIdentity,
    @Body() dto: CreateDraftOrderDto,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StartDraftResponseDto> {
    const result = await this.ordersService.createDraft(
      identity,
      dto,
      requireServerRequestId(response),
      idempotencyKey,
    );
    response.status(result.created ? HttpStatus.CREATED : HttpStatus.OK);
    if (result.created) {
      response.setHeader('Location', `/v1/orders/${result.order.id}`);
    }
    return result;
  }

  @Get()
  @RequirePermission(
    P.ORDERS_READ.code,
    [PermissionScope.OWN],
    AuthenticationIntent.CUSTOMER_PROTECTED,
  )
  @ApiOperation({
    summary: 'List my orders',
    description:
      'Requires orders.read OWN. Filter by serviceId and status=DRAFT to look up an existing draft without creating one.',
  })
  @ApiOkResponse({ type: PaginatedOrdersResponseDto })
  async listOrders(
    @CurrentIdentity() identity: JwtIdentity,
    @Query() query: OrderQueryDto,
  ): Promise<PaginatedOrdersResponseDto> {
    return this.ordersService.listOrders(identity, query);
  }

  @Get(':orderId')
  @RequirePermission(
    P.ORDERS_READ.code,
    [PermissionScope.OWN],
    AuthenticationIntent.CUSTOMER_PROTECTED,
  )
  @ApiOperation({
    summary: 'Get my order details',
    description:
      'Requires orders.read OWN. DRAFT keeps its existing editable projection. Other statuses return saved request details and recorded milestones. Financial summaries and available lifecycle actions await their owning module integrations.',
  })
  @ApiParam({ name: 'orderId', type: String, format: 'uuid' })
  @ApiExtraModels(DraftDetailsResponseDto, OrderDetailsResponseDto)
  @ApiOkResponse({
    schema: {
      oneOf: [
        { $ref: getSchemaPath(DraftDetailsResponseDto) },
        { $ref: getSchemaPath(OrderDetailsResponseDto) },
      ],
    },
  })
  @ApiNotFoundResponse({
    type: OrderApiErrorResponseDto,
    description: 'Order not found or not owned',
  })
  async getOrderDetails(
    @CurrentIdentity() identity: JwtIdentity,
    @Param('orderId', ParseUUIDPipe) orderId: string,
  ): Promise<DraftDetailsResponseDto | OrderDetailsResponseDto> {
    return this.ordersService.getOrderDetails(identity, orderId);
  }

  @Get(':orderId/timeline')
  @RequirePermission(
    P.ORDERS_READ.code,
    [PermissionScope.OWN],
    AuthenticationIntent.CUSTOMER_PROTECTED,
  )
  @ApiOperation({
    summary: 'Get my order timeline',
    description:
      'Requires orders.read OWN. Chronological order creation, recorded status transitions and actual storage completion, without internal reasons, actors or audit data.',
  })
  @ApiParam({ name: 'orderId', type: String, format: 'uuid' })
  @ApiOkResponse({ type: [CustomerTimelineEventDto] })
  @ApiNotFoundResponse({
    type: OrderApiErrorResponseDto,
    description: 'Order not found or not owned',
  })
  async getOrderTimeline(
    @CurrentIdentity() identity: JwtIdentity,
    @Param('orderId', ParseUUIDPipe) orderId: string,
  ): Promise<CustomerTimelineEventDto[]> {
    return this.ordersService.getOrderTimeline(identity, orderId);
  }

  @Patch(':orderId')
  @RequirePermission(
    P.ORDERS_UPDATE.code,
    [PermissionScope.OWN],
    AuthenticationIntent.CUSTOMER_PROTECTED,
  )
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description:
      'Reuse the same key only for a retry of the same command (24 hours).',
  })
  @ApiOperation({
    summary: 'Save a partial draft update',
    description:
      'Requires orders.update OWN. Send expectedVersion and changed fields only. Missing fields are not an error while saving an incomplete draft.',
  })
  @ApiParam({ name: 'orderId', type: String, format: 'uuid' })
  @ApiOkResponse({ type: UpdateDraftResponseDto })
  @ApiNotFoundResponse({
    type: OrderApiErrorResponseDto,
    description: 'Order not found or not owned',
  })
  @ApiConflictResponse({
    type: OrderApiErrorResponseDto,
    description: 'Stale version, non-DRAFT or domain conflict',
  })
  @ApiUnprocessableEntityResponse({
    type: OrderApiErrorResponseDto,
    description:
      'Draft input violates a business rule; the saved draft is unchanged',
  })
  @ApiServiceUnavailableResponse({
    type: OrderApiErrorResponseDto,
    description: 'BOX_CALCULATOR_UNAVAILABLE or AREA_BOUNDARY_UNAVAILABLE',
  })
  async updateDraft(
    @CurrentIdentity() identity: JwtIdentity,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Body() dto: UpdateDraftOrderDto,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<UpdateDraftResponseDto> {
    return this.ordersService.updateDraft(
      identity,
      orderId,
      dto,
      requireServerRequestId(response),
      idempotencyKey,
    );
  }

  @Delete(':orderId')
  @RequirePermission(
    P.ORDERS_DRAFT_DELETE.code,
    [PermissionScope.OWN],
    AuthenticationIntent.CUSTOMER_PROTECTED,
  )
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description:
      'Reuse the same key only for a retry of the same command (24 hours).',
  })
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Explicitly discard my unused draft',
    description:
      'Requires orders.draft.delete OWN, expectedVersion and no protected references. No response body on success.',
  })
  @ApiParam({ name: 'orderId', type: String, format: 'uuid' })
  @ApiNoContentResponse({ description: 'Draft discarded' })
  @ApiNotFoundResponse({
    type: OrderApiErrorResponseDto,
    description: 'Order not found or not owned',
  })
  @ApiConflictResponse({
    type: OrderApiErrorResponseDto,
    description: 'Stale version, non-DRAFT or protected references',
  })
  async deleteDraft(
    @CurrentIdentity() identity: JwtIdentity,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Query() query: DeleteDraftOrderQueryDto,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    await this.ordersService.deleteDraft(
      identity,
      orderId,
      query,
      requireServerRequestId(response),
      idempotencyKey,
    );
  }

  @Post(':orderId/restart')
  @RequirePermission(
    P.ORDERS_DRAFT_DELETE.code,
    [PermissionScope.OWN],
    AuthenticationIntent.CUSTOMER_PROTECTED,
  )
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description:
      'Reuse the same key only for a retry of the same command (24 hours).',
  })
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary:
      'Discard my unused draft and start a fresh draft of the same service',
    description:
      'Requires orders.draft.delete OWN and orders.create OWN. Atomic replacement; repeat the same Idempotency-Key to recover the original result.',
  })
  @ApiParam({ name: 'orderId', type: String, format: 'uuid' })
  @ApiCreatedResponse({
    type: OrderSummaryResponseDto,
    description: 'New draft created; Location identifies the replacement',
    headers: {
      Location: {
        schema: { type: 'string' },
        description: 'URI of the replacement order',
      },
    },
  })
  @ApiNotFoundResponse({
    type: OrderApiErrorResponseDto,
    description: 'Order not found or not owned',
  })
  @ApiConflictResponse({
    type: OrderApiErrorResponseDto,
    description:
      'Stale version, inactive service, non-DRAFT or protected references',
  })
  async restartDraft(
    @CurrentIdentity() identity: JwtIdentity,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Body() dto: DraftVersionDto,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<OrderSummaryResponseDto> {
    const result = await this.ordersService.restartDraft(
      identity,
      orderId,
      dto,
      requireServerRequestId(response),
      idempotencyKey,
    );
    response.setHeader('Location', `/v1/orders/${result.id}`);
    return result;
  }
}
