import {
  Body,
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Res,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBadRequestResponse,
  ApiConflictResponse,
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
import {
  AuthenticationIntent,
  RequirePermission,
} from '../../auth/access-policy.js';
import { CurrentIdentity } from '../../auth/current-identity.decorator.js';
import type { JwtIdentity } from '../../auth/jwt-identity.interface.js';
import { requireServerRequestId } from '../../common/require-server-request-id.js';
import { OrderApiErrorResponseDto } from '../../orders/dto/order-api-error-response.dto.js';
import { PermissionRegistry as P } from '../../permissions/permission-registry.js';
import { PermissionScope } from '../../roles/permission-scope.enum.js';
import { BookingService } from './booking.service.js';
import { OrderConfirmationDto } from './order-confirmation.dto.js';
import { QuoteAcceptDto } from './quote-accept.dto.js';

@ApiTags('Customer - Quotes')
@ApiBearerAuth()
@Controller({ path: 'orders/:orderId/quotes', version: '1' })
export class BookingController {
  constructor(private readonly booking: BookingService) {}

  @Post(':quoteId/accept')
  @HttpCode(HttpStatus.OK)
  @RequirePermission(
    P.QUOTES_ACCEPT.code,
    [PermissionScope.OWN],
    AuthenticationIntent.CUSTOMER_PROTECTED,
  )
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiParam({ name: 'orderId', type: String, format: 'uuid' })
  @ApiParam({ name: 'quoteId', type: String, format: 'uuid' })
  @ApiOperation({
    summary: 'Accept my final quote and confirm the order',
    description:
      'CUS-019. Requires explicit consent, current order version and requestHash. Only enabled in the development/test customer demo; resource reservation is simulated.',
  })
  @ApiOkResponse({ type: OrderConfirmationDto })
  @ApiBadRequestResponse({ type: OrderApiErrorResponseDto })
  @ApiUnauthorizedResponse({ type: OrderApiErrorResponseDto })
  @ApiForbiddenResponse({ type: OrderApiErrorResponseDto })
  @ApiNotFoundResponse({ type: OrderApiErrorResponseDto })
  @ApiConflictResponse({
    type: OrderApiErrorResponseDto,
    description: 'Order, quote, price or time window changed',
  })
  @ApiUnprocessableEntityResponse({ type: OrderApiErrorResponseDto })
  @ApiServiceUnavailableResponse({
    type: OrderApiErrorResponseDto,
    description: 'ROUTING_UNAVAILABLE or QUOTE_POLICY_NOT_CONFIGURED',
  })
  accept(
    @CurrentIdentity() identity: JwtIdentity,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Param('quoteId', ParseUUIDPipe) quoteId: string,
    @Body() input: QuoteAcceptDto,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<OrderConfirmationDto> {
    return this.booking.accept({
      identity,
      orderId,
      quoteId,
      expectedVersion: input.expectedVersion,
      requestHash: input.requestHash,
      consent: input.consent,
      idempotencyKey,
      requestId: requireServerRequestId(response),
    });
  }
}
