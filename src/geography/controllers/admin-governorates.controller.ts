import { Body, Controller, Get, Param, Patch } from "@nestjs/common";
import { ApiNotFoundResponse, ApiOkResponse, ApiTags } from "@nestjs/swagger";

import { AdminGovernorateView } from "../dto/admin-governorate-view.dto.js";
import { GovernorateIdParamDto } from "../dto/governorate-id-param.dto.js";
import { UpdateGovernorateStatusDto } from "../dto/update-governorate-status.dto.js";
import { GovernoratesService } from "../services/governorates.service.js";

// TODO: Integrate ADMIN permissions and AuditModule before release.

@ApiTags("Admin / Governorates")
@Controller("admin/governorates")
export class AdminGovernoratesController {
  constructor(private readonly governoratesService: GovernoratesService) {}

  @Get()
  @ApiOkResponse({ type: AdminGovernorateView, isArray: true })
  findAll(): Promise<AdminGovernorateView[]> {
    return this.governoratesService.findAllForAdmin();
  }

  @Patch(":id/status")
  @ApiOkResponse({ type: AdminGovernorateView })
  @ApiNotFoundResponse({ description: "GOVERNORATE_NOT_FOUND" })
  changeStatus(
    @Param() params: GovernorateIdParamDto,
    @Body() dto: UpdateGovernorateStatusDto,
  ): Promise<AdminGovernorateView> {
    return this.governoratesService.changeStatus(params.id, dto);
  }
}
