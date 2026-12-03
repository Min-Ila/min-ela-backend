import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Res,
  UseGuards,
} from "@nestjs/common";

import {
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
  ApiBearerAuth,
  ApiUnauthorizedResponse,
  ApiForbiddenResponse,
  ApiBadRequestResponse,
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

import { AdminGovernorateView } from "../dto/admin-governorate-view.dto.js";
import { GovernorateIdParamDto } from "../dto/governorate-id-param.dto.js";
import { UpdateGovernorateStatusDto } from "../dto/update-governorate-status.dto.js";

import { GovernoratesService } from "../services/governorates.service.js";
import { GeographyAccessService } from "../services/geography-access.service.js";

@ApiTags("Admin / Governorates")
@ApiBearerAuth()
@ApiUnauthorizedResponse()
@ApiForbiddenResponse({
  description: "Eligible ADMIN with the ALL grant and verified MFA required",
})
@UseGuards(GeographyAdminGuard)
@Controller("admin/governorates")
export class AdminGovernoratesController {
  constructor(
    private readonly governoratesService: GovernoratesService,
    private readonly geographyAccessService: GeographyAccessService,
  ) {}

  @Get()
  @RequirePermission(P.GOVERNORATES_READ.code, [PermissionScope.ALL])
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
  @ApiInternalServerErrorResponse({
    description:
      "The status change and its audit record could not be committed",
  })
  @RequirePermission(P.GOVERNORATES_UPDATE.code, [PermissionScope.ALL])
  @ApiOkResponse({ type: AdminGovernorateView })
  @ApiNotFoundResponse({
    description: "GOVERNORATE_NOT_FOUND",
  })
  @ApiBadRequestResponse()
  async changeStatus(
    @CurrentIdentity() identity: JwtIdentity,
    @Param() params: GovernorateIdParamDto,
    @Body() dto: UpdateGovernorateStatusDto,
    @Res({ passthrough: true }) response: Response,
  ): Promise<AdminGovernorateView> {
    const actorId = await this.geographyAccessService.requireAdmin(
      identity,
      P.GOVERNORATES_UPDATE.code,
    );

    return this.governoratesService.changeStatus(params.id, dto, {
      actorId,
      requestId: requireServerRequestId(response),
    });
  }
}
