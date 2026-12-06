import { Controller, Get, Header, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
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
import {
  AvailabilityWindowView,
  AvailabilityWindowsQueryDto,
} from './availability-windows.dto.js';
import { AvailabilityService } from './availability.service.js';

@ApiTags('Customer - Demo Availability')
@ApiBearerAuth()
@Controller({ path: 'availability', version: '1' })
export class AvailabilityController {
  constructor(private readonly availability: AvailabilityService) {}

  @Get('windows')
  @RequirePermission(
    P.AVAILABILITY_WINDOWS_READ.code,
    [PermissionScope.ALL],
    AuthenticationIntent.CUSTOMER_PROTECTED,
  )
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'CUS-023: List candidate time windows (development demo only)',
    description:
      'Requires availability.windows.read ALL. Candidate fixtures, not a booking or a guarantee of actual resource availability. Save the chosen startAt/endAt using existing Orders PATCH windows. Only mounted with DEMO_CUSTOMER_FLOW=true in development/test.',
  })
  @ApiOkResponse({ type: AvailabilityWindowView, isArray: true })
  @ApiBadRequestResponse({ description: 'Invalid query' })
  @ApiUnauthorizedResponse({ description: 'Customer authentication required' })
  @ApiForbiddenResponse({ description: 'Missing permission' })
  @ApiNotFoundResponse({ description: 'Service or area not found' })
  @ApiConflictResponse({ description: 'Service inactive' })
  @ApiUnprocessableEntityResponse({
    description: 'Area not covered or phase not applicable',
  })
  @ApiServiceUnavailableResponse({ description: 'Development demo disabled' })
  listWindows(
    @Query() query: AvailabilityWindowsQueryDto,
  ): Promise<AvailabilityWindowView[]> {
    return this.availability.listWindows(query);
  }
}
