import { Controller, Get, Param } from "@nestjs/common";
import { Public } from "../../auth/access-policy.js";

import {
  ApiTags,
  ApiOkResponse,
  ApiNotFoundResponse,
  ApiBadRequestResponse,
} from "@nestjs/swagger";

import { AreasService } from "../services/areas.service.js";
import { GovernorateIdParamDto } from "../dto/governorate-id-param.dto.js";
import { AreaView } from "../dto/area-view.dto.js";

@ApiTags("Areas")
@Controller("governorates/:id/areas")
export class AreasController {
  constructor(private readonly areasService: AreasService) {}

  @Get()
  @Public()
  @ApiOkResponse({
    type: AreaView,
    isArray: true,
  })
  @ApiNotFoundResponse({
    description: "GOVERNORATE_NOT_FOUND",
  })
  @ApiBadRequestResponse()
  findByGovernorate(
    @Param() params: GovernorateIdParamDto,
  ): Promise<AreaView[]> {
    return this.areasService.findByGovernorate(params.id);
  }
}
