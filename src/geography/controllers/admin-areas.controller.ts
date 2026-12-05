import { RequireAdminRelease } from '../../admin/admin-release.js';
import {
  Body,
  Controller,
  Get,
  Patch,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';

import {
  ApiTags,
  ApiOkResponse,
  ApiNotFoundResponse,
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiUnauthorizedResponse,
  ApiForbiddenResponse,
  ApiInternalServerErrorResponse,
} from '@nestjs/swagger';
import type { Response } from 'express';

import {
  AuthenticationIntent,
  RequirePermission,
} from '../../auth/access-policy.js';
import { AuditCorrelation } from '../../audit/audit-event.js';
import { PermissionScope } from '../../roles/permission-scope.enum.js';
import type { AuthRequest } from '../../auth/auth-request.interface.js';

import { PermissionRegistry as P } from '../../permissions/permission-registry.js';
import { GeographyAdminGuard } from './geography-admin.guard.js';

import { AreasService } from '../services/areas.service.js';

import { AdminAreaView } from '../dto/admin-area-view.dto.js';
import { AssignAreasToDeliveryZoneDto } from '../dto/assign-areas-to-delivery-zone.dto.js';

@ApiTags('Admin / Areas')
@ApiBearerAuth()
@ApiUnauthorizedResponse()
@ApiForbiddenResponse({
  description: 'Trusted Staff Admin session and the exact ALL grant required',
})
@UseGuards(GeographyAdminGuard)
@RequireAdminRelease('R4')
@Controller('admin/areas')
export class AdminAreasController {
  constructor(private readonly areasService: AreasService) {}

  @Get()
  @RequirePermission(
    P.AREAS_READ.code,
    [PermissionScope.ALL],
    AuthenticationIntent.STAFF_PROTECTED,
    { challengeWhenMissing: true },
  )
  @ApiOkResponse({
    type: AdminAreaView,
    isArray: true,
  })
  findAll(): Promise<AdminAreaView[]> {
    return this.areasService.findAllForAdmin();
  }

  @Patch('delivery-zone')
  @ApiInternalServerErrorResponse({
    description:
      'The assignments and their audit records could not be committed',
  })
  @RequirePermission(
    P.AREAS_UPDATE.code,
    [PermissionScope.ALL],
    AuthenticationIntent.STAFF_PROTECTED,
    { challengeWhenMissing: true },
  )
  @ApiOkResponse({
    type: AdminAreaView,
    isArray: true,
  })
  @ApiNotFoundResponse({
    description: 'AREAS_NOT_FOUND or DELIVERY_ZONE_NOT_FOUND',
  })
  @ApiBadRequestResponse()
  async assignDeliveryZone(
    @Req() { authentication }: AuthRequest,
    @Body() dto: AssignAreasToDeliveryZoneDto,
    @Res({ passthrough: true }) response: Response,
  ): Promise<AdminAreaView[]> {
    return this.areasService.assignDeliveryZone(dto, {
      authentication,
      request: AuditCorrelation.fromResponse(response),
    });
  }
}
