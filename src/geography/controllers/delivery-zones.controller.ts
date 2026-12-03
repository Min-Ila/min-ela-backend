import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Res,
  UseGuards,
} from "@nestjs/common";

import {
  ApiTags,
  ApiOkResponse,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiConflictResponse,
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiUnauthorizedResponse,
  ApiForbiddenResponse,
  ApiInternalServerErrorResponse,
} from "@nestjs/swagger";
import type { Response } from "express";

import { RequirePermission } from "../../auth/access-policy.js";
import { requireServerRequestId } from "../../common/require-server-request-id.js";
import { PermissionScope } from "../../roles/permission-scope.enum.js";
import { CurrentIdentity } from "../../auth/current-identity.decorator.js";
import type { JwtIdentity } from "../../auth/jwt-identity.interface.js";

import { PermissionRegistry as P } from "../../permissions/permission-registry.js";
import { GeographyAdminGuard } from "./geography-admin.guard.js";

import { DeliveryZonesService } from "../services/delivery-zones.service.js";
import { GeographyAccessService } from "../services/geography-access.service.js";

import { CreateDeliveryZoneDto } from "../dto/create-delivery-zone.dto.js";
import { UpdateDeliveryZoneStatusDto } from "../dto/update-delivery-zone-status.dto.js";
import { DeliveryZoneIdParamDto } from "../dto/delivery-zone-id-param.dto.js";
import { AdminDeliveryZoneView } from "../dto/admin-delivery-zone-view.dto.js";

@ApiTags("Admin / Delivery Zones")
@ApiBearerAuth()
@ApiUnauthorizedResponse()
@ApiForbiddenResponse({
  description: "Eligible ADMIN with the ALL grant and verified MFA required",
})
@UseGuards(GeographyAdminGuard)
@Controller("admin/delivery-zones")
export class DeliveryZonesController {
  constructor(
    private readonly deliveryZonesService: DeliveryZonesService,
    private readonly geographyAccessService: GeographyAccessService,
  ) {}

  @Get()
  @RequirePermission(P.DELIVERY_ZONES_READ.code, [PermissionScope.ALL])
  @ApiOkResponse({
    type: AdminDeliveryZoneView,
    isArray: true,
  })
  async findAll(
    @CurrentIdentity() identity: JwtIdentity,
  ): Promise<AdminDeliveryZoneView[]> {
    await this.geographyAccessService.requireAdmin(
      identity,
      P.DELIVERY_ZONES_READ.code,
    );

    return this.deliveryZonesService.findAll();
  }

  @Post()
  @ApiInternalServerErrorResponse({
    description: "The zone and its audit record could not be committed",
  })
  @RequirePermission(P.DELIVERY_ZONES_CREATE.code, [PermissionScope.ALL])
  @ApiCreatedResponse({ type: AdminDeliveryZoneView })
  @ApiConflictResponse({
    description: "DELIVERY_ZONE_NAME_ALREADY_EXISTS",
  })
  @ApiBadRequestResponse()
  async create(
    @CurrentIdentity() identity: JwtIdentity,
    @Body() dto: CreateDeliveryZoneDto,
    @Res({ passthrough: true }) response: Response,
  ): Promise<AdminDeliveryZoneView> {
    const actorId = await this.geographyAccessService.requireAdmin(
      identity,
      P.DELIVERY_ZONES_CREATE.code,
    );

    return this.deliveryZonesService.create(dto, {
      actorId,
      requestId: requireServerRequestId(response),
    });
  }

  @Patch(":id/status")
  @ApiInternalServerErrorResponse({
    description:
      "The status change and its audit record could not be committed",
  })
  @RequirePermission(P.DELIVERY_ZONES_UPDATE.code, [PermissionScope.ALL])
  @ApiOkResponse({ type: AdminDeliveryZoneView })
  @ApiNotFoundResponse({
    description: "DELIVERY_ZONE_NOT_FOUND",
  })
  @ApiBadRequestResponse()
  async changeStatus(
    @CurrentIdentity() identity: JwtIdentity,
    @Param() params: DeliveryZoneIdParamDto,
    @Body() dto: UpdateDeliveryZoneStatusDto,
    @Res({ passthrough: true }) response: Response,
  ): Promise<AdminDeliveryZoneView> {
    const actorId = await this.geographyAccessService.requireAdmin(
      identity,
      P.DELIVERY_ZONES_UPDATE.code,
    );

    return this.deliveryZonesService.changeStatus(params.id, dto, {
      actorId,
      requestId: requireServerRequestId(response),
    });
  }
}
