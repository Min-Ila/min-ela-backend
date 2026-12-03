import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import type { Response } from 'express';

import { CurrentIdentity } from '../../auth/current-identity.decorator.js';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard.js';
import type { JwtIdentity } from '../../auth/jwt-identity.interface.js';
import { CreateDraftOrderDto } from '../dto/create-draft-order.dto.js';
import { DeleteDraftOrderQueryDto } from '../dto/delete-draft-order-query.dto.js';
import { DraftDetailsResponseDto } from '../dto/draft-details-response.dto.js';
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
 * Customer draft HTTP boundary. Intentionally NOT registered in OrdersModule.
 * Register only after the actual Catalog/Geography/protection/audit adapters,
 * migrations, RBAC grant, idempotency and API contract review are complete.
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
@UseGuards(JwtAuthGuard)
@Controller({ path: 'orders', version: '1' })
export class OrdersController {
  constructor(private readonly ordersService: OrdersService) {}

  @Post()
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
    @Res({ passthrough: true }) response: Response,
  ): Promise<StartDraftResponseDto> {
    const result = await this.ordersService.createDraft(identity, dto);
    response.status(result.created ? HttpStatus.CREATED : HttpStatus.OK);
    if (result.created) {
      response.setHeader('Location', `/v1/orders/${result.order.id}`);
    }
    return result;
  }

  @Get()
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
  @ApiOperation({
    summary: 'Resume my saved draft',
    description:
      'Requires orders.read OWN. This stage provides detail only for DRAFT; non-draft lifecycle detail is not implemented.',
  })
  @ApiParam({ name: 'orderId', type: String, format: 'uuid' })
  @ApiOkResponse({ type: DraftDetailsResponseDto })
  @ApiNotFoundResponse({
    type: OrderApiErrorResponseDto,
    description: 'Order not found or not owned',
  })
  @ApiConflictResponse({
    type: OrderApiErrorResponseDto,
    description: 'Order is no longer a draft',
  })
  async getDraftDetails(
    @CurrentIdentity() identity: JwtIdentity,
    @Param('orderId', ParseUUIDPipe) orderId: string,
  ): Promise<DraftDetailsResponseDto> {
    return this.ordersService.getDraftDetails(identity, orderId);
  }

  @Patch(':orderId')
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
  async updateDraft(
    @CurrentIdentity() identity: JwtIdentity,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Body() dto: UpdateDraftOrderDto,
  ): Promise<UpdateDraftResponseDto> {
    return this.ordersService.updateDraft(identity, orderId, dto);
  }

  @Delete(':orderId')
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
  ): Promise<void> {
    await this.ordersService.deleteDraft(identity, orderId, query);
  }

  @Post(':orderId/restart')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary:
      'Discard my unused draft and start a fresh draft of the same service',
    description:
      'Requires orders.draft.delete OWN and orders.create OWN. Atomic replacement; idempotency integration is a prerequisite for enabling this route.',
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
    @Res({ passthrough: true }) response: Response,
  ): Promise<OrderSummaryResponseDto> {
    const result = await this.ordersService.restartDraft(
      identity,
      orderId,
      dto,
    );
    response.setHeader('Location', `/v1/orders/${result.id}`);
    return result;
  }
}
