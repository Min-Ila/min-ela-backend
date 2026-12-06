import { RequireAdminRelease } from '../admin/admin-release.js';
import {
  BadRequestException,
  Controller,
  Get,
  Header,
  Param,
  UseGuards,
  type PipeTransform,
} from '@nestjs/common';

import {
  ApiTags,
  ApiOperation,
  ApiOkResponse,
  ApiBadRequestResponse,
  ApiNotFoundResponse,
  ApiUnauthorizedResponse,
  ApiForbiddenResponse,
  ApiParam,
} from '@nestjs/swagger';

import {
  AuthenticationIntent,
  RequirePermission,
} from '../auth/access-policy.js';
import { PermissionRegistry } from '../permissions/permission-registry.js';
import { PermissionScope } from './permission-scope.enum.js';
import { RbacInspectionGuard } from './rbac-inspection.guard.js';
import { RolesService } from './roles.service.js';
import { RoleResponseDto } from './dto/role-response.dto.js';
import { RolePermissionsResponseDto } from './dto/role-permissions-response.dto.js';

const roleIdPipe: PipeTransform<{ roleId: string }, number> = {
  transform({ roleId }) {
    const id = Number(roleId);
    if (!roleId || /\D/.test(roleId) || id < 1 || id > 2_147_483_647) {
      throw new BadRequestException('Invalid role identifier');
    }
    return id;
  },
};

@ApiTags('Admin - Roles')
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
  path: 'admin/roles',
  version: '1',
})
export class RolesController {
  constructor(private readonly rolesService: RolesService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @RequirePermission(
    PermissionRegistry.ROLES_READ.code,
    [PermissionScope.ALL],
    AuthenticationIntent.STAFF_PROTECTED,
  )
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
  @Header('Cache-Control', 'no-store')
  @RequirePermission(
    PermissionRegistry.ROLES_PERMISSIONS_READ.code,
    [PermissionScope.ALL],
    AuthenticationIntent.STAFF_PROTECTED,
  )
  @ApiOperation({
    summary: 'Get permissions granted to a role',
  })
  @ApiParam({
    name: 'roleId',
    type: Number,
    example: 1,
    description: 'Positive 32-bit role identifier',
  })
  @ApiOkResponse({
    type: RolePermissionsResponseDto,
  })
  @ApiBadRequestResponse({
    description: 'Invalid role identifier',
  })
  @ApiNotFoundResponse({
    description: 'Role was not found',
  })
  async getRolePermissions(
    @Param(roleIdPipe) roleId: number,
  ): Promise<RolePermissionsResponseDto> {
    const { role, permissions } =
      await this.rolesService.getRoleWithPermissions(roleId);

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
