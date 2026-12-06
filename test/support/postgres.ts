import 'reflect-metadata';
import { DataSource } from 'typeorm';

import { AuditLogEntity } from '../../project/src/audit/audit-log.entity.js';
import { databaseConfig } from '../../project/src/database/database.config.js';
import { CreateRbacTables1796043094837 } from '../../project/src/database/migrations/1796043094837-CreateRbacTables.js';
import { SeedRoles1796044423932 } from '../../project/src/database/migrations/1796044423932-SeedRoles.js';
import { CreateServiceComponents1796051399799 } from '../../project/src/database/migrations/1796051399799-CreateServiceComponents.js';
import { SeedPermissions1796052802842 } from '../../project/src/database/migrations/1796052802842-SeedPermissions.js';
import { CreateGovernorates1796053563562 } from '../../project/src/database/migrations/1796053563562-CreateGovernorates.js';
import { SeedGovernorates1796053563563 } from '../../project/src/database/migrations/1796053563563-SeedGovernorates.js';
import { CreateUsersTable1796071285071 } from '../../project/src/database/migrations/1796071285071-CreateUsersTable.js';
import { CreateIdempotencyKeys1796071285072 } from '../../project/src/database/migrations/1796071285072-CreateIdempotencyKeys.js';
import { CreateAuditLogs1796071285073 } from '../../project/src/database/migrations/1796071285073-CreateAuditLogs.js';
import { CreateDeliveryZones1796107525047 } from '../../project/src/database/migrations/1796107525047-CreateDeliveryZones.js';
import { CreateAreas1796111725094 } from '../../project/src/database/migrations/1796111725094-CreateAreas.js';
import { SeedAreas1796111725095 } from '../../project/src/database/migrations/1796111725095-SeedAreas.js';
import { RemoveGooglePlaceIdFromAreas1796149105287 } from '../../project/src/database/migrations/1796149105287-RemoveGooglePlaceIdFromAreas.js';
import { CreateAddresses1796151644664 } from '../../project/src/database/migrations/1796151644664-CreateAddresses.js';
import { CreateFilesTable1796160304912 } from '../../project/src/database/migrations/1796160304912-CreateFilesTable.js';
import { CreateServicesTable1796163669796 } from '../../project/src/database/migrations/1796163669796-CreateServicesTable.js';
import { CreatePackagesTable1796163669797 } from '../../project/src/database/migrations/1796163669797-CreatePackagesTable.js';
import { CreateWarehouses1796219017809 } from '../../project/src/database/migrations/1796219017809-CreateWarehouses.js';
import { ExpandAuditEvents1796219017810 } from '../../project/src/database/migrations/1796219017810-ExpandAuditEvents.js';
import { ReconcileAdminPrivacyGrants1796219017811 } from '../../project/src/database/migrations/1796219017811-ReconcileAdminPrivacyGrants.js';
import { EnforceAuditWrites1796219017812 } from '../../project/src/database/migrations/1796219017812-EnforceAuditWrites.js';
import { GrantAdminCatalogComponentUpdate1796219017813 } from '../../project/src/database/migrations/1796219017813-GrantAdminCatalogComponentUpdate.js';
import { ExpandFileEvidence1796219017814 } from '../../project/src/database/migrations/1796219017814-ExpandFileEvidence.js';
import { EnforceTrustedFileEvidence1796219017815 } from '../../project/src/database/migrations/1796219017815-EnforceTrustedFileEvidence.js';
import { AddWarehouseAssignmentEligibility1796219017816 } from '../../project/src/database/migrations/1796219017816-AddWarehouseAssignmentEligibility.js';
import { CreateStaffProfiles1796219017817 } from '../../project/src/database/migrations/1796219017817-CreateStaffProfiles.js';
import { CreateStaffOnboardings1796219017818 } from '../../project/src/database/migrations/1796219017818-CreateStaffOnboardings.js';
import { CreateAuthAccountSecurity1796219017819 } from '../../project/src/database/migrations/1796219017819-CreateAuthAccountSecurity.js';
import { CreateAuthSessions1796219017820 } from '../../project/src/database/migrations/1796219017820-CreateAuthSessions.js';
import { CreateAuthMfaFactors1796219017821 } from '../../project/src/database/migrations/1796219017821-CreateAuthMfaFactors.js';
import { CreateIdentityProviderOperations1796219017822 } from '../../project/src/database/migrations/1796219017822-CreateIdentityProviderOperations.js';
import { CreateOrders1796256000000 } from '../../project/src/database/migrations/1796256000000-CreateOrders.js';
import { CreatePricingTables1796256000001 } from '../../project/src/database/migrations/1796256000001-CreatePricingTables.js';
import { GrantOrderDraftDelete1796342400000 } from '../../project/src/database/migrations/1796342400000-GrantOrderDraftDelete.js';
import { CreateQuotes1796342400001 } from '../../project/src/database/migrations/1796342400001-CreateQuotes.js';
import { RenameDefaultPackageDisplayNames1796342400002 } from '../../project/src/database/migrations/1796342400002-RenameDefaultPackageDisplayNames.js';
import { IndexIdempotencyExpiration1796342400003 } from '../../project/src/database/migrations/1796342400003-IndexIdempotencyExpiration.js';
import { Address } from '../../project/src/geography/entities/address.entity.js';
import { Area } from '../../project/src/geography/entities/area.entity.js';
import { DeliveryZone } from '../../project/src/geography/entities/delivery-zone.entity.js';
import { Governorate } from '../../project/src/geography/entities/governorate.entity.js';
import { IdempotencyKeyEntity } from '../../project/src/idempotency/idempotency-key.entity.js';
import { WarehouseEntity } from '../../project/src/inventory/entities/warehouse.entity.js';
import { Package } from '../../project/src/catalog/entities/package.entity.js';
import { ServiceComponent } from '../../project/src/catalog/entities/service-component.entity.js';
import { Service } from '../../project/src/catalog/entities/service.entity.js';
import { FileEntity } from '../../project/src/files/entities/file.entity.js';
import { PriceRate } from '../../project/src/pricing/entities/price-rate.entity.js';
import { TaxRate } from '../../project/src/pricing/entities/tax-rate.entity.js';
import { QuoteEntity } from '../../project/src/quotes/entities/quote.entity.js';
import { QuoteLineEntity } from '../../project/src/quotes/entities/quote-line.entity.js';
import { OrderEntity } from '../../project/src/orders/entities/order.entity.js';
import { OrderBoxDetailsEntity } from '../../project/src/orders/entities/order-box-details.entity.js';
import { OrderPropertyDetailsEntity } from '../../project/src/orders/entities/order-property-details.entity.js';
import { OrderStatusHistoryEntity } from '../../project/src/orders/entities/order-status-history.entity.js';
import { OrderStopEntity } from '../../project/src/orders/entities/order-stop.entity.js';
import { OrderTransportDetailsEntity } from '../../project/src/orders/entities/order-transport-details.entity.js';
import { PermissionEntity } from '../../project/src/permissions/permission.entity.js';
import { RoleEntity } from '../../project/src/roles/role.entity.js';
import { RolePermissionEntity } from '../../project/src/roles/role-permission.entity.js';
import { UserEntity } from '../../project/src/users/user.entity.js';

import { StaffProfileEntity } from '../../project/src/staff-records/staff-profile.entity.js';
import { StaffOnboardingEntity } from '../../project/src/staff-onboarding/staff-onboarding.entity.js';
import { AuthAccountSecurityEntity } from '../../project/src/auth/staff-security/auth-account-security.entity.js';
import { AuthSessionEntity } from '../../project/src/auth/staff-security/auth-session.entity.js';
import { AuthMfaFactorEntity } from '../../project/src/auth/staff-security/auth-mfa-factor.entity.js';
import { IdentityProviderOperationEntity } from '../../project/src/auth/provider-operations/identity-provider-operation.entity.js';

export const preAuditExpansionMigrations = [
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
];

export const auditExpansionMigrations = [
  ...preAuditExpansionMigrations,
  ExpandAuditEvents1796219017810,
];

export const preAuditEnforcementMigrations = [
  ...auditExpansionMigrations,
  ReconcileAdminPrivacyGrants1796219017811,
];

export const preComponentGrantMigrations = [
  ...preAuditEnforcementMigrations,
  EnforceAuditWrites1796219017812,
];

export const preFileEvidenceMigrations = [
  ...preComponentGrantMigrations,
  GrantAdminCatalogComponentUpdate1796219017813,
];

export const fileEvidenceMigrations = [
  ...preFileEvidenceMigrations,
  ExpandFileEvidence1796219017814,
];

export const batch01Migrations = [
  EnforceTrustedFileEvidence1796219017815,
  AddWarehouseAssignmentEligibility1796219017816,
  CreateStaffProfiles1796219017817,
  CreateStaffOnboardings1796219017818,
  CreateAuthAccountSecurity1796219017819,
  CreateAuthSessions1796219017820,
  CreateAuthMfaFactors1796219017821,
  CreateIdentityProviderOperations1796219017822,
];
const commerceMigrations = [
  CreateOrders1796256000000,
  CreatePricingTables1796256000001,
  GrantOrderDraftDelete1796342400000,
  CreateQuotes1796342400001,
];

export const adminMigrations = [
  ...fileEvidenceMigrations,
  ...batch01Migrations,
];
export const latestDevelopMigrations = [
  ...preAuditExpansionMigrations,
  ...commerceMigrations,
];
export const prePackageRenameMigrations = [
  ...adminMigrations,
  ...commerceMigrations,
];
export const preIdempotencyIndexMigrations = [
  ...prePackageRenameMigrations,
  RenameDefaultPackageDisplayNames1796342400002,
];
export const migrations = [
  ...preIdempotencyIndexMigrations,
  IndexIdempotencyExpiration1796342400003,
];

// Historical rollback cases run on isolated fixtures that predate this index.
export async function removeExpirationIndexFromFixture(db: DataSource) {
  await db.transaction(async (manager) => {
    await manager.query('DROP INDEX idx_idempotency_expiration');
    await manager.query('DELETE FROM migrations WHERE name = $1', [
      IndexIdempotencyExpiration1796342400003.name,
    ]);
  });
}

export const authMigrations = [
  CreateRbacTables1796043094837,
  SeedRoles1796044423932,
  SeedPermissions1796052802842,
  CreateUsersTable1796071285071,
  CreateIdempotencyKeys1796071285072,
  CreateAuditLogs1796071285073,
];

export const developMigrations = preAuditExpansionMigrations.filter(
  (migration) =>
    migration !== CreateIdempotencyKeys1796071285072 &&
    migration !== CreateAuditLogs1796071285073,
);

type TestDatabase =
  | 'min_ela_test'
  | 'min_ela_iam_test'
  | 'min_ela_admin_customer_test'
  | 'min_ela_admin_customer_http_test'
  | 'min_ela_admin_audit_test'
  | 'min_ela_admin_audit_http_test'
  | 'min_ela_audit_write_policy_test'
  | 'min_ela_admin_rbac_http_test'
  | 'min_ela_latest_develop_upgrade_test'
  | 'min_ela_admin_merge_upgrade_test'
  | 'min_ela_quotes_test'
  | 'min_ela_package_names_upgrade_test'
  | 'min_ela_package_names_fresh_test'
  | 'min_ela_geography_audit_test'
  | 'min_ela_admin_geography_http_test'
  | 'min_ela_catalog_audit_test'
  | 'min_ela_admin_catalog_http_test'
  | 'min_ela_warehouse_test'
  | 'min_ela_batch01_security_test'
  | 'min_ela_batch02_staff_test'
  | 'min_ela_staff_browser_http_test'
  | 'min_ela_customer_demo_http_test'
  | 'min_ela_component_grant_upgrade_test'
  | 'min_ela_file_evidence_upgrade_test'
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
      StaffProfileEntity,
      StaffOnboardingEntity,
      AuthAccountSecurityEntity,
      AuthSessionEntity,
      AuthMfaFactorEntity,
      IdentityProviderOperationEntity,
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
