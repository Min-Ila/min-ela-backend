import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { RoleEntity } from './role.entity.js';
import { RolePermissionEntity } from './role-permission.entity.js';
import { RolesService } from './roles.service.js';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      RoleEntity,
      RolePermissionEntity,
    ]),
  ],
  providers: [RolesService],
  exports: [RolesService],
})
export class RolesModule {}