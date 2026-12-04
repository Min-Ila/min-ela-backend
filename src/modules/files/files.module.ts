import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';

import { AuthModule } from '../../auth/auth.module.js';
import { AuditModule } from '../../audit/audit.module.js';
import { GeographyModule } from '../../geography/geography.module.js';
import { IdempotencyModule } from '../../idempotency/idempotency.module.js';
import { RolesModule } from '../../roles/roles.module.js';
import { UsersModule } from '../../users/users.module.js';
import { AdminFilesController } from './controllers/admin-files.controller.js';
import { AdminFilesGuard } from './controllers/admin-files.guard.js';
import { FileEntity } from './entities/file.entity.js';
import { CATALOG_IMAGE_SCANNER } from './services/catalog-image-scanner.js';
import type { CatalogImageScanner } from './services/catalog-image-scanner.js';
import { CloudinaryStorageService } from './services/cloudinary-storage.service.js';
import { FilesService } from './services/files.service.js';
import { FileWorkflow } from './services/file-workflow.service.js';

@Module({
  imports: [
    ConfigModule,
    TypeOrmModule.forFeature([FileEntity]),
    UsersModule,
    RolesModule,
    AuthModule,
    AuditModule,
    GeographyModule,
    IdempotencyModule,
  ],
  controllers: [AdminFilesController],
  providers: [
    CloudinaryStorageService,
    FilesService,
    FileWorkflow,
    AdminFilesGuard,
    {
      provide: CATALOG_IMAGE_SCANNER,
      // Binding a live adapter requires approval of the private deployment.
      useValue: {
        scan: async () => ({
          verdict: 'unavailable',
          reason: 'configuration_unavailable',
        }),
      } satisfies CatalogImageScanner,
    },
  ],
  exports: [FilesService],
})
export class FilesModule {}
