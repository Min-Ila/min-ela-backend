import { Body, Controller, Get, Param, Patch, Post } from "@nestjs/common";

import {
  ApiTags,
  ApiOkResponse,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiConflictResponse,
  ApiBadRequestResponse,
} from "@nestjs/swagger";

import { DeliveryZonesService } from "../services/delivery-zones.service.js";

import { CreateDeliveryZoneDto } from "../dto/create-delivery-zone.dto.js";
import { UpdateDeliveryZoneStatusDto } from "../dto/update-delivery-zone-status.dto.js";
import { DeliveryZoneIdParamDto } from "../dto/delivery-zone-id-param.dto.js";
import { AdminDeliveryZoneView } from "../dto/admin-delivery-zone-view.dto.js";

// TODO: Integrate ADMIN permissions and AuditModule before release.

@ApiTags("Admin / Delivery Zones")
@Controller("admin/delivery-zones")
export class DeliveryZonesController {
  constructor(private readonly deliveryZonesService: DeliveryZonesService) {}

  @Get()
  @ApiOkResponse({
    type: AdminDeliveryZoneView,
    isArray: true,
  })
  findAll(): Promise<AdminDeliveryZoneView[]> {
    return this.deliveryZonesService.findAll();
  }

  @Post()
  @ApiCreatedResponse({ type: AdminDeliveryZoneView })
  @ApiConflictResponse({
    description: "DELIVERY_ZONE_NAME_ALREADY_EXISTS",
  })
  @ApiBadRequestResponse()
  create(@Body() dto: CreateDeliveryZoneDto): Promise<AdminDeliveryZoneView> {
    return this.deliveryZonesService.create(dto);
  }

  @Patch(":id/status")
  @ApiOkResponse({ type: AdminDeliveryZoneView })
  @ApiNotFoundResponse({
    description: "DELIVERY_ZONE_NOT_FOUND",
  })
  @ApiBadRequestResponse()
  changeStatus(
    @Param() params: DeliveryZoneIdParamDto,
    @Body() dto: UpdateDeliveryZoneStatusDto,
  ): Promise<AdminDeliveryZoneView> {
    return this.deliveryZonesService.changeStatus(params.id, dto);
  }
}
