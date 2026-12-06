import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiHeader,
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

import { CurrentIdentity } from '../../../auth/current-identity.decorator.js';
import {
  AuthenticationIntent,
  RequirePermission,
} from '../../../auth/access-policy.js';
import type { JwtIdentity } from '../../../auth/jwt-identity.interface.js';
import { requireServerRequestId } from '../../../common/require-server-request-id.js';
import { OrderApiErrorResponseDto } from '../../../orders/dto/order-api-error-response.dto.js';
import { PermissionRegistry as P } from '../../../permissions/permission-registry.js';
import { PermissionScope } from '../../../roles/permission-scope.enum.js';
import { QuoteHistoryQueryDto } from '../dto/quote-history-query.dto.js';
import { QuoteRejectDto } from '../dto/quote-reject.dto.js';
import { QuoteRequestDto } from '../dto/quote-request.dto.js';
import { QuoteViewDto } from '../dto/quote-view.dto.js';
import { QuotesService } from '../services/quotes.service.js';

/** Customer-owned HTTP boundary for the approved CUS-016/017/018/020 operations. */
@ApiTags('Customer - Quotes')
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
@Controller({ path: 'orders/:orderId/quotes', version: '1' })
export class QuotesController {
  constructor(private readonly quotes: QuotesService) {}

  @Post()
  @RequirePermission(
    P.QUOTES_REQUEST.code,
    [PermissionScope.OWN],
    AuthenticationIntent.CUSTOMER_PROTECTED,
  )
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description:
      'Reuse the same key only when retrying the same quote request.',
  })
  @ApiOperation({
    summary: 'Request a server-calculated quote for my order',
    description:
      'CUS-016. Requires quotes.request OWN. The client supplies only expectedVersion. The development policy supports Furniture Moving Single Trip without add-ons. Customer Demo also supports Box Rental, Box Rental + Moving, and Full Moving packages. Furniture consultation starts with assessment. Production issuance requires an approved policy.',
  })
  @ApiParam({ name: 'orderId', type: String, format: 'uuid' })
  @ApiCreatedResponse({ type: QuoteViewDto })
  @ApiNotFoundResponse({
    type: OrderApiErrorResponseDto,
    description: 'Order was not found or is not owned by the customer',
  })
  @ApiConflictResponse({
    type: OrderApiErrorResponseDto,
    description: 'Order version or quote issuance changed concurrently',
  })
  @ApiUnprocessableEntityResponse({
    type: OrderApiErrorResponseDto,
    description:
      'Order is not ready, the service flow is unsupported, or calculation inputs are invalid',
  })
  @ApiServiceUnavailableResponse({
    type: OrderApiErrorResponseDto,
    description: 'QUOTE_POLICY_NOT_CONFIGURED or ROUTING_UNAVAILABLE',
  })
  async issue(
    @CurrentIdentity() identity: JwtIdentity,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Body() input: QuoteRequestDto,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<QuoteViewDto> {
    return this.quotes.issue({
      identity,
      orderId,
      expectedVersion: input.expectedVersion,
      idempotencyKey,
      requestId: requireServerRequestId(response),
    });
  }

  @Get()
  @RequirePermission(
    P.QUOTES_READ.code,
    [PermissionScope.OWN],
    AuthenticationIntent.CUSTOMER_PROTECTED,
  )
  @ApiOperation({
    summary: 'List my order quotes',
    description:
      'CUS-017. Returns the requested page as QuoteView[] ordered newest first. Internal request, component and calculation snapshots are never exposed.',
  })
  @ApiParam({ name: 'orderId', type: String, format: 'uuid' })
  @ApiOkResponse({ type: [QuoteViewDto] })
  @ApiNotFoundResponse({
    type: OrderApiErrorResponseDto,
    description: 'Order was not found or is not owned by the customer',
  })
  async list(
    @CurrentIdentity() identity: JwtIdentity,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Query() query: QuoteHistoryQueryDto,
  ): Promise<QuoteViewDto[]> {
    return this.quotes.list(identity, orderId, query);
  }

  @Get(':quoteId')
  @RequirePermission(
    P.QUOTES_READ.code,
    [PermissionScope.OWN],
    AuthenticationIntent.CUSTOMER_PROTECTED,
  )
  @ApiOperation({
    summary: 'Read one quote belonging to my order',
    description: 'CUS-018. The quote must belong to the supplied order.',
  })
  @ApiParam({ name: 'orderId', type: String, format: 'uuid' })
  @ApiParam({ name: 'quoteId', type: String, format: 'uuid' })
  @ApiOkResponse({ type: QuoteViewDto })
  @ApiNotFoundResponse({
    type: OrderApiErrorResponseDto,
    description: 'Order or quote was not found',
  })
  async get(
    @CurrentIdentity() identity: JwtIdentity,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Param('quoteId', ParseUUIDPipe) quoteId: string,
  ): Promise<QuoteViewDto> {
    return this.quotes.get(identity, orderId, quoteId);
  }

  @Post(':quoteId/reject')
  @RequirePermission(
    P.QUOTES_REJECT.code,
    [PermissionScope.OWN],
    AuthenticationIntent.CUSTOMER_PROTECTED,
  )
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Reject my active quote',
    description:
      'CUS-020. Requires the current order version. Rejecting changes only quote status and audit history; it does not cancel the order or alter an accepted agreement.',
  })
  @ApiParam({ name: 'orderId', type: String, format: 'uuid' })
  @ApiParam({ name: 'quoteId', type: String, format: 'uuid' })
  @ApiOkResponse({ type: QuoteViewDto })
  @ApiNotFoundResponse({
    type: OrderApiErrorResponseDto,
    description: 'Order or quote was not found',
  })
  @ApiConflictResponse({
    type: OrderApiErrorResponseDto,
    description: 'Stale order version, expired quote or quote is not active',
  })
  async reject(
    @CurrentIdentity() identity: JwtIdentity,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Param('quoteId', ParseUUIDPipe) quoteId: string,
    @Body() input: QuoteRejectDto,
    @Res({ passthrough: true }) response: Response,
  ): Promise<QuoteViewDto> {
    return this.quotes.reject(
      identity,
      orderId,
      quoteId,
      input,
      requireServerRequestId(response),
    );
  }
}
