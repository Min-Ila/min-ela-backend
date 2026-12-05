import { RequireAdminRelease } from '../admin/admin-release.js';
import { Controller, Get, Header, Query, UseGuards } from '@nestjs/common';

import {
  ApiTags,
  ApiOperation,
  ApiOkResponse,
  ApiBadRequestResponse,
  ApiUnauthorizedResponse,
  ApiForbiddenResponse,
} from '@nestjs/swagger';

import {
  AuthenticationIntent,
  RequirePermission,
} from '../auth/access-policy.js';
import { PermissionScope } from '../roles/permission-scope.enum.js';
import { RbacInspectionGuard } from '../roles/rbac-inspection.guard.js';
import { PermissionRegistry } from './permission-registry.js';
import { PermissionsService } from './permissions.service.js';
import { PermissionQueryDto } from './dto/permission-query.dto.js';
import { PaginatedPermissionsResponseDto } from './dto/paginated-permissions-response.dto.js';

@ApiTags('Admin - Permissions')
@ApiUnauthorizedResponse({
  description: 'Invalid credential header',
})
@ApiForbiddenResponse({
  description:
    'Active Staff ADMIN with the operation-specific ALL grant required',
})
@UseGuards(RbacInspectionGuard)
@RequireAdminRelease('R3')
@Controller({
  path: 'admin/permissions',
  version: '1',
})
export class PermissionsController {
  constructor(private readonly permissionsService: PermissionsService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @RequirePermission(
    PermissionRegistry.PERMISSIONS_READ.code,
    [PermissionScope.ALL],
    AuthenticationIntent.STAFF_PROTECTED,
  )
  @ApiOperation({
    summary: 'Get paginated permissions',
  })
  @ApiOkResponse({
    type: PaginatedPermissionsResponseDto,
  })
  @ApiBadRequestResponse({
    description: 'Invalid query parameters',
  })
  async findAll(
    @Query() query: PermissionQueryDto,
  ): Promise<PaginatedPermissionsResponseDto> {
    const result = await this.permissionsService.findPaginated(
      query.page,
      query.limit,
      query.search,
    );

    return {
      items: result.items.map((permission) => ({
        id: permission.id,
        code: permission.code,
        name: permission.name,
      })),

      total: result.total,
      page: result.page,
      limit: result.limit,
      totalPages: result.totalPages,
    };
  }
}
