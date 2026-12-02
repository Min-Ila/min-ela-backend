import { Controller, Get, Param } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { Public } from '../../../auth/access-policy.js';

import { PackagePublicResponseDto } from '../dto/package-public-response.dto.js';
import {
  PublicPackageParamsDto,
  PublicServiceParamsDto,
} from '../dto/public-catalog-params.dto.js';
import { ServicePublicDetailResponseDto } from '../dto/service-public-detail-response.dto.js';
import { ServicePublicResponseDto } from '../dto/service-public-response.dto.js';
import { PackagesService } from '../packages.service.js';
import { ServicesService } from '../services.service.js';

@ApiTags('Public Catalog')
@Controller({ version: '1' })
export class PublicCatalogController {
  constructor(
    private readonly services: ServicesService,
    private readonly packages: PackagesService,
  ) {}

  @Get('services')
  @Public()
  @ApiOkResponse({ type: ServicePublicResponseDto, isArray: true })
  listServices(): Promise<ServicePublicResponseDto[]> {
    return this.services.listActiveServices();
  }

  @Get('services/:serviceId')
  @Public()
  @ApiParam({
    name: 'serviceId',
    schema: { type: 'integer', format: 'int32', minimum: 1 },
  })
  @ApiOkResponse({ type: ServicePublicDetailResponseDto })
  @ApiBadRequestResponse({ description: 'Invalid service ID' })
  @ApiNotFoundResponse({ description: 'Service is unavailable' })
  getService(
    @Param() { serviceId }: PublicServiceParamsDto,
  ): Promise<ServicePublicDetailResponseDto> {
    return this.services.getActiveServiceDetail(serviceId);
  }

  @Get('services/:serviceId/packages')
  @Public()
  @ApiParam({
    name: 'serviceId',
    schema: { type: 'integer', format: 'int32', minimum: 1 },
  })
  @ApiOkResponse({ type: PackagePublicResponseDto, isArray: true })
  @ApiBadRequestResponse({ description: 'Invalid service ID' })
  @ApiNotFoundResponse({ description: 'Service is unavailable' })
  listPackages(
    @Param() { serviceId }: PublicServiceParamsDto,
  ): Promise<PackagePublicResponseDto[]> {
    return this.packages.listActivePackages(serviceId);
  }

  @Get('packages/:packageId')
  @Public()
  @ApiParam({
    name: 'packageId',
    schema: { type: 'integer', format: 'int32', minimum: 1 },
  })
  @ApiOkResponse({ type: PackagePublicResponseDto })
  @ApiBadRequestResponse({ description: 'Invalid package ID' })
  @ApiNotFoundResponse({ description: 'Package is unavailable' })
  getPackage(
    @Param() { packageId }: PublicPackageParamsDto,
  ): Promise<PackagePublicResponseDto> {
    return this.packages.getActivePackageDetail(packageId);
  }
}
