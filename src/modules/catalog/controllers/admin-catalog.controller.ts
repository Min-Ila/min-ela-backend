import { RequireAdminRelease } from '../../../admin/admin-release.js';
import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOperation,
  ApiOkResponse,
  ApiParam,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { Response } from 'express';

import { AuditCorrelation } from '../../../audit/audit-event.js';
import type { AuthRequest } from '../../../auth/auth-request.interface.js';
import { PermissionRegistry } from '../../../permissions/permission-registry.js';
import {
  AdminPackagesQueryDto,
  AdminUpdatePackageDto,
} from '../dto/admin-catalog.dto.js';
import {
  ComponentParamsDto,
  PublicPackageParamsDto,
  PublicServiceParamsDto,
} from '../dto/public-catalog-params.dto.js';
import { PackageAdminResponseDto } from '../dto/package-admin-response.dto.js';
import { ServiceAdminResponseDto } from '../dto/service-admin-response.dto.js';
import { ServiceComponentResponseDto } from '../dto/service-component-response.dto.js';
import { UpdateServiceComponentDto } from '../dto/update-service-component.dto.js';
import { UpdateServiceDto } from '../dto/update-service.dto.js';
import { PackagesService } from '../packages.service.js';
import { ServiceComponentsService } from '../service-components.service.js';
import { ServicesService } from '../services.service.js';
import {
  AdminCatalogGuard,
  RequireCatalogAccess,
} from './admin-catalog.guard.js';
const idSchema = { type: 'integer', format: 'int32', minimum: 1 };

@ApiTags('Admin Catalog')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'Authentication required' })
@ApiForbiddenResponse({
  description: 'Trusted Staff Admin session and exact ALL grant required',
})
@UseGuards(AdminCatalogGuard)
@RequireAdminRelease('R5')
@Controller({ path: 'admin', version: '1' })
export class AdminCatalogController {
  constructor(
    private readonly services: ServicesService,
    private readonly components: ServiceComponentsService,
    private readonly packages: PackagesService,
  ) {}

  @Get('services')
  @RequireCatalogAccess(PermissionRegistry.CATALOG_SERVICES_READ.code)
  @ApiOkResponse({ type: ServiceAdminResponseDto, isArray: true })
  listServices() {
    return this.services.listAdminServices();
  }

  @Patch('services/:serviceId')
  @RequireCatalogAccess(PermissionRegistry.CATALOG_SERVICES_UPDATE.code)
  @ApiParam({ name: 'serviceId', schema: idSchema })
  @ApiOkResponse({ type: ServiceAdminResponseDto })
  @ApiBadRequestResponse({ description: 'Invalid ID or service patch' })
  @ApiNotFoundResponse({ description: 'Service or eligible image not found' })
  @ApiConflictResponse({ description: 'The image is not ready' })
  @ApiServiceUnavailableResponse({
    description: 'Required auditing or activation integration is unavailable',
  })
  updateService(
    @Param() { serviceId }: PublicServiceParamsDto,
    @Body() patch: UpdateServiceDto,
    @Req() { authentication }: AuthRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.services.updateService(serviceId, patch, {
      authentication,
      request: AuditCorrelation.fromResponse(response),
    });
  }

  @Get('service-components')
  @RequireCatalogAccess(PermissionRegistry.CATALOG_COMPONENTS_READ.code)
  @ApiOkResponse({ type: ServiceComponentResponseDto, isArray: true })
  listComponents() {
    return this.components.listComponents();
  }

  @Patch('service-components/:componentId')
  @ApiOperation({
    description:
      'The catalog component update grant is deferred in the current permission matrix.',
  })
  @RequireCatalogAccess(PermissionRegistry.CATALOG_COMPONENTS_UPDATE.code)
  @ApiParam({ name: 'componentId', schema: idSchema })
  @ApiOkResponse({ type: ServiceComponentResponseDto })
  @ApiBadRequestResponse({ description: 'Invalid ID or component patch' })
  @ApiNotFoundResponse({ description: 'Component not found' })
  @ApiServiceUnavailableResponse({
    description: 'Required auditing is unavailable',
  })
  updateComponent(
    @Param() { componentId }: ComponentParamsDto,
    @Body() patch: UpdateServiceComponentDto,
    @Req() { authentication }: AuthRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.components.updateComponent(componentId, patch, {
      authentication,
      request: AuditCorrelation.fromResponse(response),
    });
  }

  @Get('packages')
  @RequireCatalogAccess(PermissionRegistry.CATALOG_PACKAGES_READ.code)
  @ApiOkResponse({ type: PackageAdminResponseDto, isArray: true })
  @ApiBadRequestResponse({ description: 'Invalid filters' })
  listPackages(@Query() filters: AdminPackagesQueryDto) {
    return this.packages.listAdminPackages(filters);
  }

  @Patch('packages/:packageId')
  @RequireCatalogAccess(PermissionRegistry.CATALOG_PACKAGES_UPDATE.code)
  @ApiParam({ name: 'packageId', schema: idSchema })
  @ApiOkResponse({ type: PackageAdminResponseDto })
  @ApiBadRequestResponse({ description: 'Invalid ID or package patch' })
  @ApiNotFoundResponse({ description: 'Package or eligible image not found' })
  @ApiConflictResponse({
    description: 'Catalog state or commercial integration prevents the change',
  })
  @ApiServiceUnavailableResponse({
    description: 'Required auditing or activation integration is unavailable',
  })
  updatePackage(
    @Param() { packageId }: PublicPackageParamsDto,
    @Body() patch: AdminUpdatePackageDto,
    @Req() { authentication }: AuthRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.packages.updatePackage(packageId, patch, {
      authentication,
      request: AuditCorrelation.fromResponse(response),
    });
  }
}
