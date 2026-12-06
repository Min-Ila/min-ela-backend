import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';

import { databaseConfig } from './database.config.js';
import type { Environment } from '../config/env.validation.js';

@Module({
  imports: [
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],

      useFactory: (config: ConfigService<Environment, true>) => ({
        ...databaseConfig({
          DB_HOST: config.getOrThrow('DB_HOST', { infer: true }),
          DB_PORT: config.getOrThrow('DB_PORT', { infer: true }),
          DB_USERNAME: config.getOrThrow('DB_USERNAME', { infer: true }),
          DB_PASSWORD: config.getOrThrow('DB_PASSWORD', { infer: true }),
          DB_DATABASE: config.getOrThrow('DB_DATABASE', { infer: true }),
          DB_TLS: config.get('DB_TLS', { infer: true }),
          DB_TLS_CA_PEM: config.get('DB_TLS_CA_PEM', { infer: true }),
        }),

        retryAttempts: 1,
      }),
    }),
  ],
})
export class DatabaseModule {}
