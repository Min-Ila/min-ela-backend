import { RequireAdminRelease } from '../../admin/admin-release.js';
import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Patch,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';

import {
  ApiTags,
  ApiHeader,
  ApiOkResponse,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiConflictResponse,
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

import { DeliveryZonesService } from '../services/delivery-zones.service.js';

import { CreateDeliveryZoneDto } from '../dto/create-delivery-zone.dto.js';
import { UpdateDeliveryZoneStatusDto } from '../dto/update-delivery-zone-status.dto.js';
import { DeliveryZoneIdParamDto } from '../dto/delivery-zone-id-param.dto.js';
import { RenameDeliveryZoneDto } from '../dto/rename-delivery-zone.dto.js';
import { AdminDeliveryZoneView } from '../dto/admin-delivery-zone-view.dto.js';

@ApiTags('Admin / Delivery Zones')
@ApiBearerAuth()
@ApiUnauthorizedResponse()
@ApiForbiddenResponse({
  description: 'Trusted Staff Admin session and the exact ALL grant required',
})
@UseGuards(GeographyAdminGuard)
@RequireAdminRelease('R4')
@Controller('admin/delivery-zones')
export class DeliveryZonesController {
  constructor(private readonly deliveryZonesService: DeliveryZonesService) {}

  @Get()
  @RequirePermission(
    P.DELIVERY_ZONES_READ.code,
    [PermissionScope.ALL],
    AuthenticationIntent.STAFF_PROTECTED,
    { challengeWhenMissing: true },
  )
  @ApiOkResponse({
    type: AdminDeliveryZoneView,
    isArray: true,
  })
  findAll(): Promise<AdminDeliveryZoneView[]> {
    return this.deliveryZonesService.findAll();
  }

  @Post()
  @ApiInternalServerErrorResponse({
    description: 'The zone and its audit record could not be committed',
  })
  @RequirePermission(
    P.DELIVERY_ZONES_CREATE.code,
    [PermissionScope.ALL],
    AuthenticationIntent.STAFF_PROTECTED,
    { challengeWhenMissing: true },
  )
  @ApiCreatedResponse({ type: AdminDeliveryZoneView })
  @ApiConflictResponse({
    description: 'DELIVERY_ZONE_NAME_ALREADY_EXISTS',
  })
  @ApiBadRequestResponse()
  async create(
    @Req() { authentication }: AuthRequest,
    @Body() dto: CreateDeliveryZoneDto,
    @Res({ passthrough: true }) response: Response,
  ): Promise<AdminDeliveryZoneView> {
    return this.deliveryZonesService.create(dto, {
      authentication,
      request: AuditCorrelation.fromResponse(response),
    });
  }

  @Patch(':id/status')
  @ApiInternalServerErrorResponse({
    description:
      'The status change and its audit record could not be committed',
  })
  @RequirePermission(
    P.DELIVERY_ZONES_UPDATE.code,
    [PermissionScope.ALL],
    AuthenticationIntent.STAFF_PROTECTED,
    { challengeWhenMissing: true },
  )
  @ApiOkResponse({ type: AdminDeliveryZoneView })
  @ApiNotFoundResponse({
    description: 'DELIVERY_ZONE_NOT_FOUND',
  })
  @ApiBadRequestResponse()
  async changeStatus(
    @Req() { authentication }: AuthRequest,
    @Param() params: DeliveryZoneIdParamDto,
    @Body() dto: UpdateDeliveryZoneStatusDto,
    @Res({ passthrough: true }) response: Response,
  ): Promise<AdminDeliveryZoneView> {
    return this.deliveryZonesService.changeStatus(params.id, dto, {
      authentication,
      request: AuditCorrelation.fromResponse(response),
    });
  }

  @Patch(':id/name')
  @RequirePermission(
    P.DELIVERY_ZONES_UPDATE.code,
    [PermissionScope.ALL],
    AuthenticationIntent.STAFF_PROTECTED,
    { challengeWhenMissing: true },
  )
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiOkResponse({ type: AdminDeliveryZoneView })
  @ApiNotFoundResponse({ description: 'DELIVERY_ZONE_NOT_FOUND' })
  @ApiConflictResponse({
    description:
      'DELIVERY_ZONE_NAME_ALREADY_EXISTS or IDEMPOTENCY_KEY_CONFLICT',
  })
  @ApiBadRequestResponse()
  async renameDeliveryZone(
    @Req() { authentication }: AuthRequest,
    @Param() params: DeliveryZoneIdParamDto,
    @Body() dto: RenameDeliveryZoneDto,
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<AdminDeliveryZoneView> {
    return this.deliveryZonesService.renameDeliveryZone(params.id, dto, key, {
      authentication,
      request: AuditCorrelation.fromResponse(response),
    });
  }
}
