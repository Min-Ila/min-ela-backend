import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  UseGuards,
} from "@nestjs/common";

import {
  ApiTags,
  ApiBearerAuth,
  ApiOkResponse,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiBadRequestResponse,
  ApiUnauthorizedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiConflictResponse,
  ApiUnprocessableEntityResponse,
  ApiServiceUnavailableResponse,
} from "@nestjs/swagger";

import { JwtAuthGuard } from "../../auth/jwt-auth.guard.js";
import { CurrentIdentity } from "../../auth/current-identity.decorator.js";
import type { JwtIdentity } from "../../auth/jwt-identity.interface.js";

import { PermissionRegistry as P } from "../../permissions/permission-registry.js";

import { AddressesService } from "../services/addresses.service.js";
import { GeographyAccessService } from "../services/geography-access.service.js";

import { AddressView } from "../dto/address-view.dto.js";
import { CreateAddressDto } from "../dto/create-address.dto.js";
import { UpdateAddressDto } from "../dto/update-address.dto.js";

@ApiTags("Customer / Addresses")
@ApiBearerAuth()
@ApiUnauthorizedResponse()
@ApiForbiddenResponse()
@ApiBadRequestResponse()
@UseGuards(JwtAuthGuard)
@Controller("addresses")
export class AddressesController {
  constructor(
    private readonly addressesService: AddressesService,
    private readonly geographyAccessService: GeographyAccessService,
  ) {}

  @Get()
  @ApiOkResponse({
    type: AddressView,
    isArray: true,
  })
  async findAll(
    @CurrentIdentity() identity: JwtIdentity,
  ): Promise<AddressView[]> {
    const userId = await this.geographyAccessService.requireCustomer(
      identity,
      P.ADDRESSES_READ.code,
    );

    return this.addressesService.findAll(userId);
  }

  @Get(":id")
  @ApiOkResponse({ type: AddressView })
  @ApiNotFoundResponse({
    description: "ADDRESS_NOT_FOUND",
  })
  async findOne(
    @CurrentIdentity() identity: JwtIdentity,
    @Param("id") id: string,
  ): Promise<AddressView> {
    const userId = await this.geographyAccessService.requireCustomer(
      identity,
      P.ADDRESSES_READ.code,
    );

    return this.addressesService.findOne(userId, id);
  }

  @Post()
  @ApiCreatedResponse({ type: AddressView })
  @ApiNotFoundResponse({
    description: "AREA_NOT_FOUND",
  })
  @ApiUnprocessableEntityResponse({
    description: "LOCATION_OUTSIDE_AREA",
  })
  @ApiServiceUnavailableResponse()
  async create(
    @CurrentIdentity() identity: JwtIdentity,
    @Body() dto: CreateAddressDto,
  ): Promise<AddressView> {
    const userId = await this.geographyAccessService.requireCustomer(
      identity,
      P.ADDRESSES_CREATE.code,
    );

    return this.addressesService.create(userId, dto);
  }

  @Patch(":id")
  @ApiOkResponse({ type: AddressView })
  @ApiNotFoundResponse({
    description: "ADDRESS_NOT_FOUND or AREA_NOT_FOUND",
  })
  @ApiUnprocessableEntityResponse({
    description: "LOCATION_OUTSIDE_AREA",
  })
  @ApiServiceUnavailableResponse()
  async update(
    @CurrentIdentity() identity: JwtIdentity,
    @Param("id") id: string,
    @Body() dto: UpdateAddressDto,
  ): Promise<AddressView> {
    const userId = await this.geographyAccessService.requireCustomer(
      identity,
      P.ADDRESSES_UPDATE.code,
    );

    return this.addressesService.update(userId, id, dto);
  }

  @Delete(":id")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  @ApiNotFoundResponse({
    description: "ADDRESS_NOT_FOUND",
  })
  @ApiConflictResponse({
    description: "ADDRESS_IN_USE",
  })
  async remove(
    @CurrentIdentity() identity: JwtIdentity,
    @Param("id") id: string,
  ): Promise<void> {
    const userId = await this.geographyAccessService.requireCustomer(
      identity,
      P.ADDRESSES_DELETE.code,
    );

    await this.addressesService.remove(userId, id);
  }
}
