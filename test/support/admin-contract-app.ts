import { Module, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getDataSourceToken } from '@nestjs/typeorm';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DataSource, getMetadataArgsStorage } from 'typeorm';
import { vi } from 'vitest';
import {
  AdminModule,
  AdminReleaseHttpModule,
} from '../../project/src/admin/admin.module.js';
import {
  productionAdminRelease,
  type AdminRelease,
} from '../../project/src/admin/admin-release.js';
import { AdminAuditModule } from '../../project/src/audit/admin-audit.module.js';
import { configureApp } from '../../project/src/config/configure-app.js';
import { RedisService } from '../../project/src/redis/redis.service.js';

export const controlledRelease: AdminRelease = {
  R0: true,
  R1: true,
  R2: true,
  R3: true,
  R4: true,
  R5: true,
  R6: true,
  R7: true,
  R8: true,
  R9: true,
  R10: false,
};

class MetadataDataSource extends DataSource {
  async load() {
    await this.buildMetadatas();
  }
}

/** Compose the real application without database connections, provider calls or Staff credentials. */
export async function createContractApp(
  release = productionAdminRelease,
): Promise<INestApplication> {
  const config = {
    NODE_ENV: 'test',
    DB_HOST: '127.0.0.1',
    DB_PORT: '5432',
    DB_USERNAME: 'offline',
    DB_PASSWORD: 'unused',
    DB_DATABASE: 'offline',
    REDIS_URL: 'redis://127.0.0.1:6379/15',
    AUTH0_DOMAIN: 'contract.example.test',
    AUTH0_AUDIENCE: 'https://api.example.test',
    AUTH0_ALLOWED_CLIENT_IDS: 'offline-customer',
    AUTH0_CUSTOMER_CLIENT_IDS: 'offline-customer',
    AUTH0_CUSTOMER_CONNECTIONS: 'offline-customer-db',
    AUTH0_MANAGEMENT_CLIENT_ID: 'offline-management',
    AUTH0_MANAGEMENT_CLIENT_SECRET: 'unused',
    AUTH0_MANAGEMENT_AUDIENCE: 'https://contract.example.test/api/v2/',
    OTP_HMAC_SECRET: '0'.repeat(64),
    MSGPLUS_API_KEY: 'unused',
    MSGPLUS_BASE_URL: 'https://sms.msgplus.tech/api/v1',
    MSGPLUS_SENDER_NAME: 'offline',
    MSGPLUS_TEMPLATE_ID: '3',
    SWAGGER_ENABLED: 'true',
  } as const;
  for (const [key, value] of Object.entries(config)) vi.stubEnv(key, value);
  const { AppModule } = await import('../../project/src/app.module.js');
  await import('../../project/src/quotes/entities/quote.entity.js');
  await import('../../project/src/quotes/entities/quote-line.entity.js');
  const dataSource = new MetadataDataSource({
    type: 'postgres',
    entities: getMetadataArgsStorage().tables.map(({ target }) => target),
  });
  await dataSource.load();
  const builder = Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(getDataSourceToken())
    .useValue(dataSource)
    .overrideProvider(RedisService)
    .useValue({});
  if (release !== productionAdminRelease) {
    @Module({
      imports: [AdminAuditModule, AdminReleaseHttpModule.compose(release)],
    })
    class ControlledAdminModule {}
    builder.overrideModule(AdminModule).useModule(ControlledAdminModule);
  }
  const module = await builder.compile();
  const app = module.createNestApplication<NestExpressApplication>({
    logger: false,
  });
  configureApp(app);
  return app;
}
