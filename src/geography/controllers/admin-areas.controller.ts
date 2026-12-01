import { Body, Controller, Get, Patch, UseGuards } from "@nestjs/common";

import {
  ApiTags,
  ApiOkResponse,
  ApiNotFoundResponse,
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiUnauthorizedResponse,
  ApiForbiddenResponse,
} from "@nestjs/swagger";

import { JwtAuthGuard } from "../../auth/jwt-auth.guard.js";
import { CurrentIdentity } from "../../auth/current-identity.decorator.js";
import type { JwtIdentity } from "../../auth/jwt-identity.interface.js";

import { PermissionRegistry as P } from "../../permissions/permission-registry.js";

import { AreasService } from "../services/areas.service.js";
import { GeographyAccessService } from "../services/geography-access.service.js";

import { AdminAreaView } from "../dto/admin-area-view.dto.js";
import { AssignAreasToDeliveryZoneDto } from "../dto/assign-areas-to-delivery-zone.dto.js";

// TODO: Integrate AuditModule before release.

@ApiTags("Admin / Areas")
@ApiBearerAuth()
@ApiUnauthorizedResponse()
@ApiForbiddenResponse()
@UseGuards(JwtAuthGuard)
@Controller("admin/areas")
export class AdminAreasController {
  constructor(
    private readonly areasService: AreasService,
    private readonly geographyAccessService: GeographyAccessService,
  ) {}

  @Get()
  @ApiOkResponse({
    type: AdminAreaView,
    isArray: true,
  })
  async findAll(
    @CurrentIdentity() identity: JwtIdentity,
  ): Promise<AdminAreaView[]> {
    await this.geographyAccessService.requireAdmin(identity, P.AREAS_READ.code);

    return this.areasService.findAllForAdmin();
  }

  @Patch("delivery-zone")
  @ApiOkResponse({
    type: AdminAreaView,
    isArray: true,
  })
  @ApiNotFoundResponse({
    description: "AREAS_NOT_FOUND or DELIVERY_ZONE_NOT_FOUND",
  })
  @ApiBadRequestResponse()
  async assignDeliveryZone(
    @CurrentIdentity() identity: JwtIdentity,
    @Body() dto: AssignAreasToDeliveryZoneDto,
  ): Promise<AdminAreaView[]> {
    await this.geographyAccessService.requireAdmin(
      identity,
      P.AREAS_UPDATE.code,
    );

    return this.areasService.assignDeliveryZone(dto);
  }
}
