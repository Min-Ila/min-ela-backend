import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { AuditModule } from '../../audit/audit.module.js';
import { AuthModule } from '../../auth/auth.module.js';
import { RolesModule } from '../../roles/roles.module.js';
import { FilesModule } from '../files/files.module.js';
import {
  CATALOG_IMAGE_AUDIT,
  CatalogAuditAdapter,
} from './catalog-audit.adapter.js';
import { CatalogImagesService } from './catalog-images.service.js';
import { CatalogReader } from './catalog-reader.js';
import { PublicCatalogController } from './controllers/public-catalog.controller.js';
import { AdminCatalogController } from './controllers/admin-catalog.controller.js';
import {
  AdminCatalogGuard,
  CatalogAccessService,
} from './controllers/admin-catalog.guard.js';
import { ServiceComponent } from './entities/service-component.entity.js';
import { Service } from './entities/service.entity.js';
import { Package } from './entities/package.entity.js';
import { PackagesService } from './packages.service.js';
import { ServiceComponentsService } from './service-components.service.js';
import { ServicesService } from './services.service.js';

@Module({
  imports: [
    AuthModule,
    AuditModule,
    RolesModule,
    FilesModule,
    TypeOrmModule.forFeature([ServiceComponent, Service, Package]),
  ],
  controllers: [PublicCatalogController, AdminCatalogController],
  providers: [
    AdminCatalogGuard,
    CatalogAccessService,
    { provide: CATALOG_IMAGE_AUDIT, useClass: CatalogAuditAdapter },
    ServiceComponentsService,
    ServicesService,
    PackagesService,
    CatalogImagesService,
    CatalogReader,
  ],
  exports: [CatalogReader],
})
export class CatalogModule {}
