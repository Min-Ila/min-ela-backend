import {
  Body,
  Controller,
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
import { OrderDetailsResponseDto } from '../../orders/dto/order-details-response.dto.js';
import { OrdersService } from '../../orders/services/orders.service.js';
import { PermissionRegistry as P } from '../../permissions/permission-registry.js';
import { PermissionScope } from '../../roles/permission-scope.enum.js';
import { AssessmentRequestDto } from './assessment-request.dto.js';

@ApiTags('Customer - Orders')
@ApiBearerAuth()
@Controller({ path: 'orders/:orderId/assessment-request', version: '1' })
export class AssessmentsController {
  constructor(private readonly orders: OrdersService) {}

  @Post()
  @HttpCode(HttpStatus.OK)
  @RequirePermission(
    P.ASSESSMENTS_REQUEST.code,
    [PermissionScope.OWN],
    AuthenticationIntent.CUSTOMER_PROTECTED,
  )
  @ApiParam({ name: 'orderId', type: String, format: 'uuid' })
  @ApiOperation({
    summary: 'Request an inspection for my Furniture Moving order',
    description:
      'CUS-024. Records the inspection request and returns AWAITING_INSPECTION. The development server processes the assessment asynchronously; refresh order details and quote history to obtain the final quote.',
  })
  @ApiOkResponse({ type: OrderDetailsResponseDto })
  @ApiBadRequestResponse({ type: OrderApiErrorResponseDto })
  @ApiUnauthorizedResponse({ type: OrderApiErrorResponseDto })
  @ApiForbiddenResponse({ type: OrderApiErrorResponseDto })
  @ApiNotFoundResponse({ type: OrderApiErrorResponseDto })
  @ApiConflictResponse({ type: OrderApiErrorResponseDto })
  @ApiUnprocessableEntityResponse({ type: OrderApiErrorResponseDto })
  @ApiServiceUnavailableResponse({
    type: OrderApiErrorResponseDto,
    description: 'ASSESSMENT_UNAVAILABLE or AREA_BOUNDARY_UNAVAILABLE',
  })
  request(
    @CurrentIdentity() identity: JwtIdentity,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Body() input: AssessmentRequestDto,
    @Res({ passthrough: true }) response: Response,
  ): Promise<OrderDetailsResponseDto> {
    return this.orders.requestFurnitureAssessment(
      identity,
      orderId,
      input.expectedVersion,
      input.preferredWindow,
      requireServerRequestId(response),
    );
  }
}
