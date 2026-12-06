import { RequireAdminRelease } from '../../admin/admin-release.js';
import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';

import {
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
  ApiBearerAuth,
  ApiUnauthorizedResponse,
  ApiForbiddenResponse,
  ApiBadRequestResponse,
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

import { AdminGovernorateView } from '../dto/admin-governorate-view.dto.js';
import { GovernorateIdParamDto } from '../dto/governorate-id-param.dto.js';
import { UpdateGovernorateStatusDto } from '../dto/update-governorate-status.dto.js';

import { GovernoratesService } from '../services/governorates.service.js';

@ApiTags('Admin / Governorates')
@ApiBearerAuth()
@ApiUnauthorizedResponse()
@ApiForbiddenResponse({
  description: 'Trusted Staff Admin session and the exact ALL grant required',
})
@UseGuards(GeographyAdminGuard)
@RequireAdminRelease('R4')
@Controller('admin/governorates')
export class AdminGovernoratesController {
  constructor(private readonly governoratesService: GovernoratesService) {}

  @Get()
  @RequirePermission(
    P.GOVERNORATES_READ.code,
    [PermissionScope.ALL],
    AuthenticationIntent.STAFF_PROTECTED,
    { challengeWhenMissing: true },
  )
  @ApiOkResponse({
    type: AdminGovernorateView,
    isArray: true,
  })
  findAll(): Promise<AdminGovernorateView[]> {
    return this.governoratesService.findAllForAdmin();
  }

  @Patch(':id/status')
  @ApiInternalServerErrorResponse({
    description:
      'The status change and its audit record could not be committed',
  })
  @RequirePermission(
    P.GOVERNORATES_UPDATE.code,
    [PermissionScope.ALL],
    AuthenticationIntent.STAFF_PROTECTED,
    { challengeWhenMissing: true },
  )
  @ApiOkResponse({ type: AdminGovernorateView })
  @ApiNotFoundResponse({
    description: 'GOVERNORATE_NOT_FOUND',
  })
  @ApiBadRequestResponse()
  async changeStatus(
    @Req() { authentication }: AuthRequest,
    @Param() params: GovernorateIdParamDto,
    @Body() dto: UpdateGovernorateStatusDto,
    @Res({ passthrough: true }) response: Response,
  ): Promise<AdminGovernorateView> {
    return this.governoratesService.changeStatus(params.id, dto, {
      authentication,
      request: AuditCorrelation.fromResponse(response),
    });
  }
}
