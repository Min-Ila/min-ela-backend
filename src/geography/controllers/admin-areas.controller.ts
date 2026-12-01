import { Body, Controller, Get, Patch } from "@nestjs/common";

import {
  ApiTags,
  ApiOkResponse,
  ApiNotFoundResponse,
  ApiBadRequestResponse,
} from "@nestjs/swagger";

import { AreasService } from "../services/areas.service.js";
import { AdminAreaView } from "../dto/admin-area-view.dto.js";
import { AssignAreasToDeliveryZoneDto } from "../dto/assign-areas-to-delivery-zone.dto.js";

// TODO: Integrate ADMIN permissions and AuditModule before release.

@ApiTags("Admin / Areas")
@Controller("admin/areas")
export class AdminAreasController {
  constructor(private readonly areasService: AreasService) {}

  @Get()
  @ApiOkResponse({
    type: AdminAreaView,
    isArray: true,
  })
  findAll(): Promise<AdminAreaView[]> {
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
  assignDeliveryZone(
    @Body() dto: AssignAreasToDeliveryZoneDto,
  ): Promise<AdminAreaView[]> {
    return this.areasService.assignDeliveryZone(dto);
  }
}
