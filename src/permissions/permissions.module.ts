import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { PermissionEntity } from './permission.entity.js';
import { PermissionsService } from './permissions.service.js';

@Module({
  imports: [
    TypeOrmModule.forFeature([PermissionEntity]),
  ],
  providers: [PermissionsService],
  exports: [PermissionsService],
})
export class PermissionsModule {}