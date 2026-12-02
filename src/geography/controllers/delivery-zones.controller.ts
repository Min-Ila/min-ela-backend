import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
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
} from "@nestjs/swagger";

import { JwtAuthGuard } from "../../auth/jwt-auth.guard.js";
import { CurrentIdentity } from "../../auth/current-identity.decorator.js";
import type { JwtIdentity } from "../../auth/jwt-identity.interface.js";

import { PermissionRegistry as P } from "../../permissions/permission-registry.js";

import { DeliveryZonesService } from "../services/delivery-zones.service.js";
import { GeographyAccessService } from "../services/geography-access.service.js";

import { CreateDeliveryZoneDto } from "../dto/create-delivery-zone.dto.js";
import { UpdateDeliveryZoneStatusDto } from "../dto/update-delivery-zone-status.dto.js";
import { DeliveryZoneIdParamDto } from "../dto/delivery-zone-id-param.dto.js";
import { AdminDeliveryZoneView } from "../dto/admin-delivery-zone-view.dto.js";

// TODO: Integrate AuditModule before release.

@ApiTags("Admin / Delivery Zones")
@ApiBearerAuth()
@ApiUnauthorizedResponse()
@ApiForbiddenResponse()
@UseGuards(JwtAuthGuard)
@Controller("admin/delivery-zones")
export class DeliveryZonesController {
  constructor(
    private readonly deliveryZonesService: DeliveryZonesService,
    private readonly geographyAccessService: GeographyAccessService,
  ) {}

  @Get()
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
  @ApiCreatedResponse({ type: AdminDeliveryZoneView })
  @ApiConflictResponse({
    description: "DELIVERY_ZONE_NAME_ALREADY_EXISTS",
  })
  @ApiBadRequestResponse()
  async create(
    @CurrentIdentity() identity: JwtIdentity,
    @Body() dto: CreateDeliveryZoneDto,
  ): Promise<AdminDeliveryZoneView> {
    await this.geographyAccessService.requireAdmin(
      identity,
      P.DELIVERY_ZONES_CREATE.code,
    );

    return this.deliveryZonesService.create(dto);
  }

  @Patch(":id/status")
  @ApiOkResponse({ type: AdminDeliveryZoneView })
  @ApiNotFoundResponse({
    description: "DELIVERY_ZONE_NOT_FOUND",
  })
  @ApiBadRequestResponse()
  async changeStatus(
    @CurrentIdentity() identity: JwtIdentity,
    @Param() params: DeliveryZoneIdParamDto,
    @Body() dto: UpdateDeliveryZoneStatusDto,
  ): Promise<AdminDeliveryZoneView> {
    await this.geographyAccessService.requireAdmin(
      identity,
      P.DELIVERY_ZONES_UPDATE.code,
    );

    return this.deliveryZonesService.changeStatus(params.id, dto);
  }
}
