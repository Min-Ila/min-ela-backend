import { Module } from '@nestjs/common';
import { AppController } from './app.controller.js';
import { ConfigModule } from '@nestjs/config';

import { validateEnv } from './config/env.validation.js';
import { DatabaseModule } from './database/database.module.js';
import { PermissionsModule } from './permissions/permissions.module.js';
import { AuthModule } from './auth/auth.module.js';
import { RedisModule } from './redis/redis.module.js';
import { CustomerModule } from './customer/customer.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      validate: validateEnv,
      skipProcessEnv: true,
      ignoreEnvFile: process.env.NODE_ENV === 'test',
    }),

    DatabaseModule,

    PermissionsModule,
    AuthModule,
    RedisModule,
    CustomerModule,
  ],
  controllers: [AppController],
})
export class AppModule {}
