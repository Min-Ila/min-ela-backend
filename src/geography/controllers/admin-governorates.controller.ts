import { Body, Controller, Get, Param, Patch, UseGuards } from "@nestjs/common";

import {
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
  ApiBearerAuth,
  ApiUnauthorizedResponse,
  ApiForbiddenResponse,
  ApiBadRequestResponse,
} from "@nestjs/swagger";

import { JwtAuthGuard } from "../../auth/jwt-auth.guard.js";
import { CurrentIdentity } from "../../auth/current-identity.decorator.js";
import type { JwtIdentity } from "../../auth/jwt-identity.interface.js";

import { PermissionRegistry as P } from "../../permissions/permission-registry.js";

import { AdminGovernorateView } from "../dto/admin-governorate-view.dto.js";
import { GovernorateIdParamDto } from "../dto/governorate-id-param.dto.js";
import { UpdateGovernorateStatusDto } from "../dto/update-governorate-status.dto.js";

import { GovernoratesService } from "../services/governorates.service.js";
import { GeographyAccessService } from "../services/geography-access.service.js";

// TODO: Integrate AuditModule before release.

@ApiTags("Admin / Governorates")
@ApiBearerAuth()
@ApiUnauthorizedResponse()
@ApiForbiddenResponse()
@UseGuards(JwtAuthGuard)
@Controller("admin/governorates")
export class AdminGovernoratesController {
  constructor(
    private readonly governoratesService: GovernoratesService,
    private readonly geographyAccessService: GeographyAccessService,
  ) {}

  @Get()
  @ApiOkResponse({
    type: AdminGovernorateView,
    isArray: true,
  })
  async findAll(
    @CurrentIdentity() identity: JwtIdentity,
  ): Promise<AdminGovernorateView[]> {
    await this.geographyAccessService.requireAdmin(
      identity,
      P.GOVERNORATES_READ.code,
    );

    return this.governoratesService.findAllForAdmin();
  }

  @Patch(":id/status")
  @ApiOkResponse({ type: AdminGovernorateView })
  @ApiNotFoundResponse({
    description: "GOVERNORATE_NOT_FOUND",
  })
  @ApiBadRequestResponse()
  async changeStatus(
    @CurrentIdentity() identity: JwtIdentity,
    @Param() params: GovernorateIdParamDto,
    @Body() dto: UpdateGovernorateStatusDto,
  ): Promise<AdminGovernorateView> {
    await this.geographyAccessService.requireAdmin(
      identity,
      P.GOVERNORATES_UPDATE.code,
    );

    return this.governoratesService.changeStatus(params.id, dto);
  }
}
