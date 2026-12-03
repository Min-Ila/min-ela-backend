import { Body, Controller, Get, Patch, Res, UseGuards } from "@nestjs/common";

import {
  ApiTags,
  ApiOkResponse,
  ApiNotFoundResponse,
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

import { AreasService } from "../services/areas.service.js";
import { GeographyAccessService } from "../services/geography-access.service.js";

import { AdminAreaView } from "../dto/admin-area-view.dto.js";
import { AssignAreasToDeliveryZoneDto } from "../dto/assign-areas-to-delivery-zone.dto.js";

@ApiTags("Admin / Areas")
@ApiBearerAuth()
@ApiUnauthorizedResponse()
@ApiForbiddenResponse({
  description: "Eligible ADMIN with the ALL grant and verified MFA required",
})
@UseGuards(GeographyAdminGuard)
@Controller("admin/areas")
export class AdminAreasController {
  constructor(
    private readonly areasService: AreasService,
    private readonly geographyAccessService: GeographyAccessService,
  ) {}

  @Get()
  @RequirePermission(P.AREAS_READ.code, [PermissionScope.ALL])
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
  @ApiInternalServerErrorResponse({
    description:
      "The assignments and their audit records could not be committed",
  })
  @RequirePermission(P.AREAS_UPDATE.code, [PermissionScope.ALL])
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
    @Res({ passthrough: true }) response: Response,
  ): Promise<AdminAreaView[]> {
    const actorId = await this.geographyAccessService.requireAdmin(
      identity,
      P.AREAS_UPDATE.code,
    );

    return this.areasService.assignDeliveryZone(dto, {
      actorId,
      requestId: requireServerRequestId(response),
    });
  }
}
