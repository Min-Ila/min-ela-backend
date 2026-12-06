import { Body, Controller, Get, Header, Patch, Req, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';

import { AuditCorrelation } from '../audit/audit-event.js';
import {
  AuthenticationIntent,
  RequirePermission,
} from '../auth/access-policy.js';
import type {
  AccessContext,
  AuthRequest,
} from '../auth/auth-request.interface.js';
import {
  CurrentAccess,
  CurrentAccount,
} from '../auth/current-access.decorator.js';
import { ApiIamOperation } from '../config/swagger-iam.js';
import { PermissionScope } from '../roles/permission-scope.enum.js';
import { RolesService } from '../roles/roles.service.js';
import {
  AccountPermissionView,
  MeView,
  toMeView,
  UpdateProfileDto,
} from './dto/account.dto.js';
import type { UserEntity } from './user.entity.js';
import { UsersService } from './users.service.js';

@ApiTags('Account')
@ApiBearerAuth()
@Controller('me')
export class UsersController {
  constructor(
    private readonly users: UsersService,
    private readonly roles: RolesService,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @RequirePermission(
    'account.read',
    [PermissionScope.OWN],
    AuthenticationIntent.CUSTOMER_OR_STAFF_PROTECTED,
  )
  @ApiIamOperation(
    'Read the current local account',
    200,
    MeView,
    [401, 403, 503],
    { description: 'Requires account.read (OWN).' },
  )
  getAccount(@CurrentAccount() account: UserEntity) {
    return toMeView(account);
  }

  @Patch()
  @Header('Cache-Control', 'no-store')
  @RequirePermission(
    'account.update',
    [PermissionScope.OWN],
    AuthenticationIntent.CUSTOMER_OR_STAFF_PROTECTED,
  )
  @ApiIamOperation(
    'Update the current account profile names',
    200,
    MeView,
    [400, 401, 403, 503],
    {
      description:
        'Requires account.update (OWN). Both profile name properties are optional.',
    },
  )
  async updateProfile(
    @CurrentAccess() access: AccessContext,
    @Body() body: UpdateProfileDto,
    @Req() request: AuthRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    const user = await this.users.updateOwnProfile(
      access,
      body,
      AuditCorrelation.fromResponse(response),
      request.revalidateStaffWrite,
    );
    return toMeView(user);
  }

  @Get('permissions')
  @Header('Cache-Control', 'no-store')
  @RequirePermission(
    'account.permissions.read',
    [PermissionScope.OWN],
    AuthenticationIntent.CUSTOMER_OR_STAFF_PROTECTED,
  )
  @ApiIamOperation(
    'List the current account role grants',
    200,
    [AccountPermissionView],
    [401, 403, 503],
    { description: 'Requires account.permissions.read (OWN).' },
  )
  async getPermissions(@CurrentAccess() access: AccessContext) {
    const grants = await this.roles.getRolePermissions(access.roleId);
    return grants.map(({ code, scope }) => ({ permissionCode: code, scope }));
  }
}
