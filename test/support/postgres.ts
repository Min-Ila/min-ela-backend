import 'reflect-metadata';
import { DataSource } from 'typeorm';

import { AuditLogEntity } from '../../src/audit/audit-log.entity.js';
import { databaseConfig } from '../../src/database/database.config.js';
import { CreateRbacTables1796043094837 } from '../../src/database/migrations/1796043094837-CreateRbacTables.js';
import { SeedRoles1796044423932 } from '../../src/database/migrations/1796044423932-SeedRoles.js';
import { CreateServiceComponents1796051399799 } from '../../src/database/migrations/1796051399799-CreateServiceComponents.js';
import { SeedPermissions1796052802842 } from '../../src/database/migrations/1796052802842-SeedPermissions.js';
import { CreateGovernorates1796053563562 } from '../../src/database/migrations/1796053563562-CreateGovernorates.js';
import { SeedGovernorates1796053563563 } from '../../src/database/migrations/1796053563563-SeedGovernorates.js';
import { CreateUsersTable1796071285071 } from '../../src/database/migrations/1796071285071-CreateUsersTable.js';
import { CreateIdempotencyKeys1796071285072 } from '../../src/database/migrations/1796071285072-CreateIdempotencyKeys.js';
import { CreateAuditLogs1796071285073 } from '../../src/database/migrations/1796071285073-CreateAuditLogs.js';
import { CreateDeliveryZones1796107525047 } from '../../src/database/migrations/1796107525047-CreateDeliveryZones.js';
import { CreateAreas1796111725094 } from '../../src/database/migrations/1796111725094-CreateAreas.js';
import { SeedAreas1796111725095 } from '../../src/database/migrations/1796111725095-SeedAreas.js';
import { RemoveGooglePlaceIdFromAreas1796149105287 } from '../../src/database/migrations/1796149105287-RemoveGooglePlaceIdFromAreas.js';
import { CreateAddresses1796151644664 } from '../../src/database/migrations/1796151644664-CreateAddresses.js';
import { CreateFilesTable1796160304912 } from '../../src/database/migrations/1796160304912-CreateFilesTable.js';
import { CreateServicesTable1796163669796 } from '../../src/database/migrations/1796163669796-CreateServicesTable.js';
import { CreatePackagesTable1796163669797 } from '../../src/database/migrations/1796163669797-CreatePackagesTable.js';
import { CreateWarehouses1796219017809 } from '../../src/database/migrations/1796219017809-CreateWarehouses.js';
import { CreateOrders1796256000000 } from '../../src/database/migrations/1796256000000-CreateOrders.js';
import { CreatePricingTables1796256000001 } from '../../src/database/migrations/1796256000001-CreatePricingTables.js';
import { GrantOrderDraftDelete1796342400000 } from '../../src/database/migrations/1796342400000-GrantOrderDraftDelete.js';
import { CreateQuotes1796342400001 } from '../../src/database/migrations/1796342400001-CreateQuotes.js';
import { Address } from '../../src/geography/entities/address.entity.js';
import { Area } from '../../src/geography/entities/area.entity.js';
import { DeliveryZone } from '../../src/geography/entities/delivery-zone.entity.js';
import { Governorate } from '../../src/geography/entities/governorate.entity.js';
import { IdempotencyKeyEntity } from '../../src/idempotency/idempotency-key.entity.js';
import { WarehouseEntity } from '../../src/inventory/entities/warehouse.entity.js';
import { Package } from '../../src/modules/catalog/entities/package.entity.js';
import { ServiceComponent } from '../../src/modules/catalog/entities/service-component.entity.js';
import { Service } from '../../src/modules/catalog/entities/service.entity.js';
import { FileEntity } from '../../src/modules/files/entities/file.entity.js';
import { PriceRate } from '../../src/modules/pricing/entities/price-rate.entity.js';
import { TaxRate } from '../../src/modules/pricing/entities/tax-rate.entity.js';
import { QuoteEntity } from '../../src/modules/quotes/entities/quote.entity.js';
import { QuoteLineEntity } from '../../src/modules/quotes/entities/quote-line.entity.js';
import { OrderEntity } from '../../src/orders/entities/order.entity.js';
import { OrderBoxDetailsEntity } from '../../src/orders/entities/order-box-details.entity.js';
import { OrderPropertyDetailsEntity } from '../../src/orders/entities/order-property-details.entity.js';
import { OrderStatusHistoryEntity } from '../../src/orders/entities/order-status-history.entity.js';
import { OrderStopEntity } from '../../src/orders/entities/order-stop.entity.js';
import { OrderTransportDetailsEntity } from '../../src/orders/entities/order-transport-details.entity.js';
import { PermissionEntity } from '../../src/permissions/permission.entity.js';
import { RoleEntity } from '../../src/roles/role.entity.js';
import { RolePermissionEntity } from '../../src/roles/role-permission.entity.js';
import { UserEntity } from '../../src/users/user.entity.js';

export const migrations = [
  CreateRbacTables1796043094837,
  SeedRoles1796044423932,
  CreateServiceComponents1796051399799,
  SeedPermissions1796052802842,
  CreateGovernorates1796053563562,
  SeedGovernorates1796053563563,
  CreateUsersTable1796071285071,
  CreateIdempotencyKeys1796071285072,
  CreateAuditLogs1796071285073,
  CreateDeliveryZones1796107525047,
  CreateAreas1796111725094,
  SeedAreas1796111725095,
  RemoveGooglePlaceIdFromAreas1796149105287,
  CreateAddresses1796151644664,
  CreateFilesTable1796160304912,
  CreateServicesTable1796163669796,
  CreatePackagesTable1796163669797,
  CreateWarehouses1796219017809,
  CreateOrders1796256000000,
  CreatePricingTables1796256000001,
  GrantOrderDraftDelete1796342400000,
  CreateQuotes1796342400001,
];

export const authMigrations = [
  CreateRbacTables1796043094837,
  SeedRoles1796044423932,
  SeedPermissions1796052802842,
  CreateUsersTable1796071285071,
  CreateIdempotencyKeys1796071285072,
  CreateAuditLogs1796071285073,
];

// Preserve the historical pre-Auth-upgrade schema (before Orders).
export const developMigrations = migrations.filter(
  (migration) =>
    migration !== CreateIdempotencyKeys1796071285072 &&
    migration !== CreateAuditLogs1796071285073 &&
    migration !== CreateOrders1796256000000 &&
    migration !== CreatePricingTables1796256000001 &&
    migration !== GrantOrderDraftDelete1796342400000 &&
    migration !== CreateQuotes1796342400001,
);

type TestDatabase =
  | 'min_ela_test'
  | 'min_ela_iam_test'
  | 'min_ela_quotes_test'
  | 'min_ela_geography_audit_test'
  | 'min_ela_warehouse_test'
  | 'min_ela_auth_upgrade_test'
  | 'min_ela_develop_upgrade_test';

export async function connectEmptyTestDatabase(
  database: TestDatabase,
  initialMigrations = migrations,
) {
  const port = Number(process.env.POSTGRES_TEST_PORT);
  const password = process.env.POSTGRES_TEST_PASSWORD;
  if (
    !/^\d+$/.test(process.env.POSTGRES_TEST_PORT ?? '') ||
    port <= 1024 ||
    port > 65535 ||
    port === 5432 ||
    !password
  ) {
    throw new Error(
      'Tests require an explicit isolated loopback PostgreSQL port and password',
    );
  }

  const db = new DataSource({
    ...databaseConfig({
      DB_HOST: '127.0.0.1',
      DB_PORT: port,
      DB_USERNAME: 'min_ela_test',
      DB_PASSWORD: password,
      DB_DATABASE: database,
    }),
    entities: [
      PermissionEntity,
      RoleEntity,
      RolePermissionEntity,
      UserEntity,
      IdempotencyKeyEntity,
      AuditLogEntity,
      Address,
      Area,
      DeliveryZone,
      Governorate,
      WarehouseEntity,
      Package,
      Service,
      ServiceComponent,
      FileEntity,
      PriceRate,
      TaxRate,
      QuoteEntity,
      QuoteLineEntity,
      OrderEntity,
      OrderBoxDetailsEntity,
      OrderPropertyDetailsEntity,
      OrderStatusHistoryEntity,
      OrderStopEntity,
      OrderTransportDetailsEntity,
    ],
    migrations: initialMigrations,
  });

  try {
    await db.initialize();
    const [target]: {
      database: string;
      username: string;
      owner: string;
      empty: boolean;
    }[] = await db.query(
      `SELECT current_database() AS database, session_user AS username,
      (SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname = current_database()) AS owner,
      NOT EXISTS (
        SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname NOT IN ('pg_catalog', 'information_schema', 'pg_toast')
          AND n.nspname !~ '^pg_temp_' AND n.nspname !~ '^pg_toast_temp_'
      ) AS empty`,
    );
    if (
      target.database !== database ||
      target.username !== 'min_ela_test' ||
      target.owner !== 'min_ela_test' ||
      !target.empty
    ) {
      throw new Error(
        `Refusing to apply test migrations outside a fresh ${database} database`,
      );
    }
    return db;
  } catch (error) {
    if (db.isInitialized) await db.destroy();
    throw error;
  }
}

export async function migrateTestDatabase(database: TestDatabase) {
  const db = await connectEmptyTestDatabase(database);
  try {
    const applied = (await db.runMigrations()).map(({ name }) => name);
    return { db, applied };
  } catch (error) {
    await db.destroy();
    throw error;
  }
}
