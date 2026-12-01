import { Controller, Get, Query } from '@nestjs/common';

import {
  ApiTags,
  ApiOperation,
  ApiOkResponse,
  ApiBadRequestResponse,
  ApiUnauthorizedResponse,
  ApiForbiddenResponse,
  ApiBearerAuth,
} from '@nestjs/swagger';

import { PermissionsService } from './permissions.service.js';
import { PermissionQueryDto } from './dto/permission-query.dto.js';
import { PaginatedPermissionsResponseDto } from './dto/paginated-permissions-response.dto.js';

@ApiTags('Admin - Permissions')
@ApiBearerAuth()
@ApiUnauthorizedResponse({
  description: 'Authentication required',
})
@ApiForbiddenResponse({
  description: 'Insufficient permissions',
})
@Controller({
  path: 'admin/permissions',
  version: '1',
})
export class PermissionsController {
  constructor(private readonly permissionsService: PermissionsService) {}

  @Get()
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
