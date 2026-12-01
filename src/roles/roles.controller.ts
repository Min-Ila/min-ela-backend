import { Controller, Get, Param, ParseIntPipe } from '@nestjs/common';

import {
  ApiTags,
  ApiOperation,
  ApiOkResponse,
  ApiBadRequestResponse,
  ApiNotFoundResponse,
  ApiUnauthorizedResponse,
  ApiForbiddenResponse,
  ApiParam,
  ApiBearerAuth,
} from '@nestjs/swagger';

import { RolesService } from './roles.service.js';
import { RoleResponseDto } from './dto/role-response.dto.js';
import { RolePermissionsResponseDto } from './dto/role-permissions-response.dto.js';

@ApiTags('Admin - Roles')
@ApiBearerAuth()
@ApiUnauthorizedResponse({
  description: 'Authentication required',
})
@ApiForbiddenResponse({
  description: 'Insufficient permissions',
})
@Controller({
  path: 'admin/roles',
  version: '1',
})
export class RolesController {
  constructor(private readonly rolesService: RolesService) {}

  @Get()
  @ApiOperation({
    summary: 'Get all roles',
  })
  @ApiOkResponse({
    type: [RoleResponseDto],
    description: 'List of available roles',
  })
  async findAll(): Promise<RoleResponseDto[]> {
    const roles = await this.rolesService.findAll();

    return roles.map((role) => ({
      id: role.id,
      code: role.code,
      name: role.name,
    }));
  }

  @Get(':roleId/permissions')
  @ApiOperation({
    summary: 'Get permissions granted to a role',
  })
  @ApiParam({
    name: 'roleId',
    type: Number,
    example: 1,
    description: 'Unique role identifier',
  })
  @ApiOkResponse({
    type: RolePermissionsResponseDto,
  })
  @ApiBadRequestResponse({
    description: 'Invalid role identifier format',
  })
  @ApiNotFoundResponse({
    description: 'Role was not found',
  })
  async getRolePermissions(
    @Param('roleId', ParseIntPipe) roleId: number,
  ): Promise<RolePermissionsResponseDto> {
    const role = await this.rolesService.getByIdOrThrow(roleId);

    const permissions = await this.rolesService.getRolePermissions(roleId);

    return {
      role: {
        id: role.id,
        code: role.code,
        name: role.name,
      },

      permissions: permissions.map((permission) => ({
        permissionId: permission.permissionId,
        code: permission.code,
        name: permission.name,
        scope: permission.scope,
      })),
    };
  }
}
