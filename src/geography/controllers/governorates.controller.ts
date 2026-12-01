import { Controller, Get } from "@nestjs/common";
import { ApiOkResponse, ApiTags } from "@nestjs/swagger";

import { GovernorateView } from "../dto/governorate-view.dto.js";
import { GovernoratesService } from "../services/governorates.service.js";

@ApiTags("Governorates")
@Controller("governorates")
export class GovernoratesController {
  constructor(private readonly governoratesService: GovernoratesService) {}

  @Get()
  @ApiOkResponse({ type: GovernorateView, isArray: true })
  findAll(): Promise<GovernorateView[]> {
    return this.governoratesService.findAll();
  }
}
