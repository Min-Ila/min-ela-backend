import {
  Body,
  Controller,
  Header,
  HttpCode,
  HttpStatus,
  Post,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import {
  AuthenticationIntent,
  RequirePermission,
} from '../../auth/access-policy.js';
import { PermissionRegistry as P } from '../../permissions/permission-registry.js';
import { PermissionScope } from '../../roles/permission-scope.enum.js';
import { OrderApiErrorResponseDto } from '../dto/order-api-error-response.dto.js';
import {
  BoxCalculatorEstimateDto,
  BoxCalculatorInputDto,
} from './box-calculator.dto.js';
import { BoxCalculatorService } from './box-calculator.service.js';

@ApiTags('Customer - Orders')
@ApiBearerAuth()
@Controller({ path: 'box-calculator', version: '1' })
export class BoxCalculatorController {
  constructor(private readonly calculator: BoxCalculatorService) {}

  @Post('estimate')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  @RequirePermission(
    P.CALCULATOR_ESTIMATE.code,
    [PermissionScope.ALL],
    AuthenticationIntent.CUSTOMER_PROTECTED,
  )
  @ApiOperation({
    summary: 'CUS-022: Estimate the number of rental boxes',
    description:
      'Optional estimate for active box rental and box rental + moving services. Supply propertyType (HOME or OFFICE), roomsCount and density. This does not select a quantity, mutate a draft, calculate a price or reserve boxes. Development coefficients only.',
  })
  @ApiOkResponse({ type: BoxCalculatorEstimateDto })
  @ApiBadRequestResponse({ type: OrderApiErrorResponseDto })
  @ApiUnauthorizedResponse({ type: OrderApiErrorResponseDto })
  @ApiForbiddenResponse({ type: OrderApiErrorResponseDto })
  @ApiNotFoundResponse({ type: OrderApiErrorResponseDto })
  @ApiConflictResponse({ type: OrderApiErrorResponseDto })
  @ApiUnprocessableEntityResponse({ type: OrderApiErrorResponseDto })
  @ApiServiceUnavailableResponse({ type: OrderApiErrorResponseDto })
  estimate(
    @Body() body: BoxCalculatorInputDto,
  ): Promise<BoxCalculatorEstimateDto> {
    return this.calculator.estimate(body);
  }
}
