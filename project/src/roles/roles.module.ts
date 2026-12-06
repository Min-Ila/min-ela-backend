import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { RoleEntity } from './role.entity.js';
import { RolePermissionEntity } from './role-permission.entity.js';
import { RolesService } from './roles.service.js';

// Admin catalog routes require verified MFA before controller registration.
@Module({
  imports: [TypeOrmModule.forFeature([RoleEntity, RolePermissionEntity])],
  providers: [RolesService],
  exports: [RolesService],
})
export class RolesModule {}
