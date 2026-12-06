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
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { Response } from 'express';

import {
  AuthenticationIntent,
  RequirePermission,
} from '../../../auth/access-policy.js';
import { CurrentIdentity } from '../../../auth/current-identity.decorator.js';
import type { JwtIdentity } from '../../../auth/jwt-identity.interface.js';
import { requireServerRequestId } from '../../../common/require-server-request-id.js';
import { DraftVersionDto } from '../../../orders/dto/draft-version.dto.js';
import { OrderApiErrorResponseDto } from '../../../orders/dto/order-api-error-response.dto.js';
import { OrderSummaryResponseDto } from '../../../orders/dto/order-summary-response.dto.js';
import { PermissionRegistry as P } from '../../../permissions/permission-registry.js';
import { PermissionScope } from '../../../roles/permission-scope.enum.js';
import { OrderRecoveryService } from '../services/order-recovery.service.js';

/** ORD-01 (DEC-01) customer recovery of a quoted order whose appointment passed. */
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
  description: 'Invalid request input or missing Idempotency-Key',
})
@Controller({ path: 'orders', version: '1' })
export class OrderRecoveryController {
  constructor(private readonly recovery: OrderRecoveryService) {}

  @Post(':orderId/recover-for-rescheduling')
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
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Return my quoted order to draft after its appointment passed',
    description:
      'ORD-01. Requires orders.update OWN and the current expectedVersion. Eligible only while the order is AWAITING_APPROVAL with no accepted quote and at least one saved appointment window is no longer bookable. The same order returns to DRAFT with the next version. Saved windows are cleared; the active quote becomes SUPERSEDED, or EXPIRED when past its own expiry, and can no longer be accepted. Earlier quotes, status history and Audit are kept. A development inspection result is cleared so the inspection is requested again. Choose new windows, then request a new quote.',
  })
  @ApiParam({ name: 'orderId', type: String, format: 'uuid' })
  @ApiOkResponse({
    type: OrderSummaryResponseDto,
    description: 'The same order, now DRAFT',
  })
  @ApiNotFoundResponse({
    type: OrderApiErrorResponseDto,
    description: 'Order not found or not owned',
  })
  @ApiConflictResponse({
    type: OrderApiErrorResponseDto,
    description:
      'ORDER_VERSION_CONFLICT, ORDER_RECOVERY_NOT_ELIGIBLE, ORDER_APPOINTMENT_NOT_EXPIRED, ORDER_RECOVERY_DRAFT_EXISTS or ORDER_RECOVERY_CONFLICT',
  })
  recover(
    @CurrentIdentity() identity: JwtIdentity,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Body() dto: DraftVersionDto,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<OrderSummaryResponseDto> {
    return this.recovery.recoverForRescheduling({
      identity,
      orderId,
      expectedVersion: dto.expectedVersion,
      idempotencyKey,
      requestId: requireServerRequestId(response),
    });
  }
}
