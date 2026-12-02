import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';

import { AuthModule } from '../../auth/auth.module.js';
import { RolesModule } from '../../roles/roles.module.js';
import { UsersModule } from '../../users/users.module.js';
import { AdminFilesController } from './controllers/admin-files.controller.js';
import { AdminFilesGuard } from './controllers/admin-files.guard.js';
import { FileEntity } from './entities/file.entity.js';
import { CloudinaryStorageService } from './services/cloudinary-storage.service.js';
import { FilesService } from './services/files.service.js';

@Module({
  imports: [
    ConfigModule,
    TypeOrmModule.forFeature([FileEntity]),
    UsersModule,
    RolesModule,
    AuthModule,
  ],
  controllers: [AdminFilesController],
  providers: [CloudinaryStorageService, FilesService, AdminFilesGuard],
  exports: [FilesService],
})
export class FilesModule {}
