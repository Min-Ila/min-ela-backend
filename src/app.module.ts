import { Module } from '@nestjs/common';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { ConfigModule } from '@nestjs/config';

import { validateEnv } from './config/env.validation.js';
import { DatabaseModule } from './database/database.module.js';

import { GeographyModule } from './geography/geography.module.js';

import { RolesModule } from './roles/roles.module.js';
import { PermissionsModule } from './permissions/permissions.module.js';
import { UsersModule } from './users/users.module.js';
import { Auth0Module } from './auth0/auth0.module.js';
import { AuthModule } from './auth/auth.module.js';
import { InventoryModule } from './inventory/inventory.module.js';
import { CatalogModule } from './modules/catalog/catalog.module.js';
import { FilesModule } from './modules/files/files.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      validate: validateEnv,
      skipProcessEnv: true,
    }),

    DatabaseModule,

    RolesModule,
    PermissionsModule,
    UsersModule,
    Auth0Module,
    AuthModule,
    InventoryModule,

    GeographyModule,
    FilesModule,
    CatalogModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}