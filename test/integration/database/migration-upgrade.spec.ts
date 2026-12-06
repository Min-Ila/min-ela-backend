import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { describe, expect, it } from 'vitest';

import {
  AuditLogEntity,
  WorkflowActorType,
} from '../../../project/src/audit/audit-log.entity.js';
import { ReconcileAdminPrivacyGrants1796219017811 } from '../../../project/src/database/migrations/1796219017811-ReconcileAdminPrivacyGrants.js';
import { EnforceAuditWrites1796219017812 } from '../../../project/src/database/migrations/1796219017812-EnforceAuditWrites.js';
import { GrantAdminCatalogComponentUpdate1796219017813 } from '../../../project/src/database/migrations/1796219017813-GrantAdminCatalogComponentUpdate.js';
import { ExpandFileEvidence1796219017814 } from '../../../project/src/database/migrations/1796219017814-ExpandFileEvidence.js';
import { seedPackages } from '../../../project/src/database/seeds/packages.seed.js';
import { seedServiceComponents } from '../../../project/src/database/seeds/service-components.seed.js';
import { seedServices } from '../../../project/src/database/seeds/services.seed.js';
import { Area } from '../../../project/src/geography/entities/area.entity.js';
import { Package } from '../../../project/src/catalog/entities/package.entity.js';
import { ServiceComponent } from '../../../project/src/catalog/entities/service-component.entity.js';
import { Service } from '../../../project/src/catalog/entities/service.entity.js';
import { CatalogImagePurpose } from '../../../project/src/files/constants/catalog-image-policy.js';
import { FileEntity } from '../../../project/src/files/entities/file.entity.js';
import { FileStatus } from '../../../project/src/files/enums/file-status.enum.js';
import { PermissionEntity } from '../../../project/src/permissions/permission.entity.js';
import { PermissionRegistry } from '../../../project/src/permissions/permission-registry.js';
import { PermissionScope } from '../../../project/src/roles/permission-scope.enum.js';
import { RoleCode } from '../../../project/src/roles/role-code.enum.js';
import { RolePermissionEntity } from '../../../project/src/roles/role-permission.entity.js';
import { RoleEntity } from '../../../project/src/roles/role.entity.js';
import { UserEntity } from '../../../project/src/users/user.entity.js';
import {
  legacyFileEvidence,
  trustedFileEvidence,
} from '../../support/file-evidence.js';
import {
  adminMigrations,
  auditExpansionMigrations,
  authMigrations,
  connectEmptyTestDatabase,
  developMigrations,
  fileEvidenceMigrations,
  batch01Migrations,
  preAuditEnforcementMigrations,
  preAuditExpansionMigrations,
  preComponentGrantMigrations,
  preFileEvidenceMigrations,
} from '../../support/postgres.js';

const commerceTables = [
  'orders',
  'order_stops',
  'order_box_details',
  'order_property_details',
  'order_transport_details',
  'order_status_history',
  'price_rates',
  'tax_rates',
  'quotes',
  'quote_lines',
];

async function expectHistoricalSchemaWithoutCommerceDrift(db: DataSource) {
  const commerce = db.entityMetadatas.filter(({ tableName }) =>
    commerceTables.includes(tableName),
  );
  const previous = commerce.map(({ synchronize }) => synchronize);
  const keys = db.getMetadata('idempotency_keys');
  const indexes = keys.indices;
  try {
    keys.indices = indexes.filter(
      ({ name }) => name !== 'idx_idempotency_expiration',
    );
    commerce.forEach((table) => {
      table.synchronize = false;
    });
    expect((await db.driver.createSchemaBuilder().log()).upQueries).toEqual([]);
  } finally {
    keys.indices = indexes;
    commerce.forEach((table, index) => {
      table.synchronize = previous[index];
    });
  }
}

const componentPermission = 'catalog.components.update';

async function expectPreM05SchemaWithoutDrift(db: DataSource) {
  const files = db.getMetadata(FileEntity);
  const { columns, indices, checks } = files;
  const laterTables = db.entityMetadatas.filter(({ tableName }) =>
    [
      'staff_profiles',
      'staff_onboardings',
      'auth_account_security',
      'auth_sessions',
      'auth_mfa_factors',
      'identity_provider_operations',
      ...commerceTables,
    ].includes(tableName),
  );
  const priorSync = laterTables.map(({ synchronize }) => synchronize);
  const warehouses = db.getMetadata('warehouses');
  const warehouseColumns = warehouses.columns;
  const warehouseChecks = warehouses.checks;
  const keys = db.getMetadata('idempotency_keys');
  const indexes = keys.indices;
  try {
    keys.indices = indexes.filter(
      ({ name }) => name !== 'idx_idempotency_expiration',
    );
    laterTables.forEach((table) => {
      table.synchronize = false;
    });
    files.checks = checks.filter(({ name }) => !name.startsWith('chk_files_'));
    warehouses.columns = warehouseColumns.filter(
      ({ propertyName }) => propertyName !== 'isStaffAssignmentEligible',
    );
    warehouses.checks = warehouseChecks.filter(
      ({ name }) => name !== 'CHK_warehouses_eligibility_coordinates',
    );
    files.columns = columns.filter(
      ({ propertyName }) => !Object.hasOwn(legacyFileEvidence, propertyName),
    );
    files.indices = indices.filter(
      ({ name }) =>
        name !== 'idx_files_reconcile_due' &&
        name !== 'idx_files_reconcile_running',
    );
    expect((await db.driver.createSchemaBuilder().log()).upQueries).toEqual([]);
  } finally {
    keys.indices = indexes;
    files.columns = columns;
    files.indices = indices;
    files.checks = checks;
    warehouses.columns = warehouseColumns;
    warehouses.checks = warehouseChecks;
    laterTables.forEach((table, index) => {
      table.synchronize = priorSync[index];
    });
  }
}

async function applyAndVerifyFileEvidence(db: DataSource, uploadedBy: string) {
  const service = await db.manager.findOneByOrFail(Service, {
    slug: 'full-moving',
  });
  const pkg = await db.manager.findOneByOrFail(Package, { code: 'HOME_SMALL' });
  const originals = [
    {
      id: randomUUID(),
      purpose: CatalogImagePurpose.SERVICE_COVER,
      status: FileStatus.READY,
    },
    {
      id: randomUUID(),
      purpose: CatalogImagePurpose.PACKAGE_COVER,
      status: FileStatus.READY,
    },
    {
      id: randomUUID(),
      purpose: CatalogImagePurpose.SERVICE_COVER,
      status: FileStatus.DELETED,
    },
  ];
  for (const { id, purpose, status } of originals) {
    await db.query(
      `INSERT INTO public.files
        (id, uploaded_by, storage_key, mime_type, size_bytes, checksum, purpose, status, created_at, uploaded_at, deleted_at)
        VALUES ($1, $2, $3, 'image/png', 926, $4, $5, $6, $7, $8, $9)`,
      [
        id,
        uploadedBy,
        `catalog/${id}`,
        'a'.repeat(64),
        purpose,
        status,
        new Date('2026-01-01'),
        new Date('2026-01-02'),
        status === FileStatus.DELETED ? new Date('2026-01-03') : null,
      ],
    );
  }
  await db.manager.update(Service, service.id, {
    imageFileId: originals[0].id,
  });
  await db.manager.update(Package, pkg.id, { imageFileId: originals[1].id });
  const ids = originals.map(({ id }) => id);
  const readOriginalColumns = () =>
    db.query(
      `SELECT id, uploaded_by, storage_key, mime_type, size_bytes, checksum, purpose, status,
            created_at, uploaded_at, deleted_at
       FROM public.files WHERE id = ANY($1::uuid[]) ORDER BY id`,
      [ids],
    );
  const before = await readOriginalColumns();
  expect(before).toHaveLength(3);

  await db.destroy();
  db.setOptions({ migrations: fileEvidenceMigrations });
  await db.initialize();
  expect((await db.runMigrations()).map(({ name }) => name)).toEqual([
    ExpandFileEvidence1796219017814.name,
  ]);
  expect(await db.showMigrations()).toBe(false);
  expect(await readOriginalColumns()).toEqual(before);
  for (const { id, status } of originals) {
    expect(await db.manager.findOneByOrFail(FileEntity, { id })).toMatchObject({
      ...legacyFileEvidence,
      status,
      uploadedBy,
    });
  }
  expect(
    await db.manager.findOneByOrFail(Service, { id: service.id }),
  ).toMatchObject({ imageFileId: originals[0].id });
  expect(
    await db.manager.findOneByOrFail(Package, { id: pkg.id }),
  ).toMatchObject({ imageFileId: originals[1].id });
  await expect(db.undoLastMigration()).rejects.toThrow('M05 must be retained');
  expect(await readOriginalColumns()).toEqual(before);
  expect(await db.showMigrations()).toBe(false);
  const { prepareFileEvidence } =
    await import('../../../project/src/database/prepare-file-evidence.js');
  const { AuditService } = await import('../../../project/src/audit/audit.service.js');
  await db.destroy();
  db.setOptions({ migrations: adminMigrations });
  await db.initialize();
  const trusted = await db.manager.save(FileEntity, {
    ...trustedFileEvidence,
    uploadedBy,
    purpose: CatalogImagePurpose.SERVICE_COVER,
    status: FileStatus.READY,
    storageKey: 'catalog/trusted-upgrade-fixture',
    mimeType: 'image/png',
    sizeBytes: '926',
    checksum: 'a'.repeat(64),
  });
  const unreferenced = await db.manager.save(FileEntity, {
    ...legacyFileEvidence,
    uploadedBy,
    purpose: CatalogImagePurpose.SERVICE_COVER,
    status: FileStatus.READY,
    storageKey: 'catalog/unreferenced-upgrade-fixture',
    mimeType: 'image/png',
    sizeBytes: '926',
    checksum: 'a'.repeat(64),
  });
  const audit = new AuditService();
  const append = audit.append.bind(audit);
  let writes = 0;
  const failingAudit = Object.assign(new AuditService(), {
    append: (...args: Parameters<typeof audit.append>) => {
      if (++writes === 2) throw new Error('interrupted remediation');
      return append(...args);
    },
  });
  await expect(prepareFileEvidence(db, failingAudit)).rejects.toThrow(
    'interrupted remediation',
  );
  expect(await readOriginalColumns()).toEqual(before);
  expect(
    await db
      .getRepository(AuditLogEntity)
      .countBy({ action: 'FILE_RECONCILIATION_REVIEW' }),
  ).toBe(0);
  expect(await prepareFileEvidence(db)).toEqual({
    alreadyEnforced: false,
    quarantined: 3,
    serviceReferences: 1,
    packageReferences: 1,
  });
  expect(await prepareFileEvidence(db)).toEqual({
    alreadyEnforced: true,
    quarantined: 0,
    serviceReferences: 0,
    packageReferences: 0,
  });
  expect((await db.runMigrations()).map(({ name }) => name)).toEqual(
    batch01Migrations.slice(1).map(({ name }) => name),
  );
  expect(await db.showMigrations()).toBe(false);
  await expectHistoricalSchemaWithoutCommerceDrift(db);
  expect(
    await db.manager.findOneByOrFail(FileEntity, { id: trusted.id }),
  ).toMatchObject({
    ...trustedFileEvidence,
    status: FileStatus.READY,
  });
  expect(
    await db.manager.findOneByOrFail(FileEntity, { id: unreferenced.id }),
  ).toMatchObject({
    status: FileStatus.PENDING,
    providerAssetId: null,
    scanPassedAt: null,
  });
  for (const { id, status } of originals) {
    const file = await db.manager.findOneByOrFail(FileEntity, { id });
    expect(file.status).toBe(
      status === FileStatus.READY ? FileStatus.PENDING : status,
    );
    expect(file.scanPassedAt).toBeNull();
    expect(file.providerAssetId).toBeNull();
  }
  expect(
    await db.manager.findOneByOrFail(Service, { id: service.id }),
  ).toMatchObject({ imageFileId: originals[0].id });
  expect(
    await db.manager.findOneByOrFail(Package, { id: pkg.id }),
  ).toMatchObject({ imageFileId: originals[1].id });
  for (const { id } of originals.slice(0, 2)) {
    expect(
      await db.getRepository(AuditLogEntity).findBy({ entityId: id }),
    ).toMatchObject([{ action: 'FILE_RECONCILIATION_REVIEW' }]);
    await expect(db.manager.delete(FileEntity, id)).rejects.toMatchObject({
      driverError: { code: '23001' },
    });
    await expect(
      db.manager.update(FileEntity, id, { status: FileStatus.READY }),
    ).rejects.toMatchObject({ driverError: { code: '23514' } });
  }
}

async function readRbac(db: DataSource) {
  return {
    roles: await db.getRepository(RoleEntity).find({ order: { id: 'ASC' } }),
    permissions: await db
      .getRepository(PermissionEntity)
      .find({ order: { id: 'ASC' } }),
    grants: await db.getRepository(RolePermissionEntity).find({
      order: { roleId: 'ASC', permissionId: 'ASC' },
    }),
  };
}

async function verifyAdminPrivacyUpgrade(db: DataSource) {
  const roles = db.getRepository(RoleEntity);
  const permissions = db.getRepository(PermissionEntity);
  const grants = db.getRepository(RolePermissionEntity);
  const before = await readRbac(db);
  expect(before.roles).toHaveLength(5);
  expect(before.permissions).toHaveLength(154);
  expect(before.grants).toHaveLength(192);

  const admin = await roles.findOneByOrFail({ code: RoleCode.ADMIN });
  const customer = await roles.findOneByOrFail({ code: RoleCode.CUSTOMER });
  const area = await permissions.findOneByOrFail({ code: 'areas.create' });
  const areaGrantKey = { roleId: admin.id, permissionId: area.id };
  expect(await grants.findOneByOrFail(areaGrantKey)).toMatchObject({
    scope: PermissionScope.ALL,
  });
  const recordConflict =
    /Unexpected RBAC state before admin privacy reconciliation/;

  await grants.update(areaGrantKey, { scope: PermissionScope.OWN });
  const wrongScope = await readRbac(db);
  await expect(db.runMigrations()).rejects.toThrow(recordConflict);
  expect(await readRbac(db)).toEqual(wrongScope);
  await grants.update(areaGrantKey, { scope: PermissionScope.ALL });

  const details = PermissionRegistry.AUDIT_DETAILS_READ;
  await permissions.insert({
    code: details.code,
    name: 'Conflicting Audit name',
  });
  const wrongDefinition = await readRbac(db);
  await expect(db.runMigrations()).rejects.toThrow(recordConflict);
  expect(await readRbac(db)).toEqual(wrongDefinition);
  await permissions.delete({ code: details.code });
  expect(await readRbac(db)).toEqual(before);

  const migrationNames = [ReconcileAdminPrivacyGrants1796219017811.name];
  const apply = async () => (await db.runMigrations()).map(({ name }) => name);
  expect(await apply()).toEqual(migrationNames);
  expect(await db.showMigrations()).toBe(false);

  const after = await readRbac(db);
  const beforeIds = new Set(before.permissions.map(({ id }) => id));
  const addedPermissions = after.permissions.filter(
    ({ id }) => !beforeIds.has(id),
  );
  const addedIds = new Set(addedPermissions.map(({ id }) => id));
  expect(after.roles).toEqual(before.roles);
  expect(after.permissions).toHaveLength(158);
  expect(after.permissions.filter(({ id }) => beforeIds.has(id))).toEqual(
    before.permissions,
  );
  expect(addedPermissions.map(({ code, name }) => ({ code, name }))).toEqual(
    expect.arrayContaining([
      PermissionRegistry.CUSTOMERS_CONTACTS_SEARCH,
      PermissionRegistry.CUSTOMERS_CONTACTS_REVEAL,
      PermissionRegistry.CUSTOMERS_ADDRESSES_READ,
      details,
    ]),
  );
  expect(await permissions.findOneByOrFail({ code: area.code })).toEqual(area);
  expect(after.grants).toHaveLength(195);
  const component = await permissions.findOneByOrFail({
    code: componentPermission,
  });
  expect(
    after.grants.some(({ permissionId }) => permissionId === component.id),
  ).toBe(false);
  expect(
    after.grants.filter(({ permissionId }) => !addedIds.has(permissionId)),
  ).toEqual(
    before.grants.filter(
      ({ roleId, permissionId }) =>
        roleId !== admin.id || permissionId !== area.id,
    ),
  );
  expect(
    after.grants.filter(({ permissionId }) => addedIds.has(permissionId)),
  ).toEqual(
    addedPermissions.map(({ id }) => ({
      roleId: admin.id,
      permissionId: id,
      scope: PermissionScope.ALL,
    })),
  );

  const { id: permissionId } = await permissions.findOneByOrFail({
    code: details.code,
  });
  const extraGrant = { roleId: customer.id, permissionId };
  await grants.insert({ ...extraGrant, scope: PermissionScope.ALL });
  const extraGrantState = await readRbac(db);
  await expect(db.undoLastMigration()).rejects.toThrow(
    /rollback blocked by affected RBAC state drift/,
  );
  expect(await readRbac(db)).toEqual(extraGrantState);
  await grants.delete(extraGrant);

  await db.query(`CREATE TABLE "m03_test_permission_dependency" (
    permission_id integer PRIMARY KEY REFERENCES "permissions"("id") ON DELETE CASCADE
  )`);
  try {
    await db.query('INSERT INTO "m03_test_permission_dependency" VALUES ($1)', [
      permissionId,
    ]);
    await expect(db.undoLastMigration()).rejects.toThrow(
      /rollback blocked by additional RBAC dependencies/,
    );
    expect(await readRbac(db)).toEqual(after);
    expect(
      await db.query(
        'SELECT permission_id FROM "m03_test_permission_dependency"',
      ),
    ).toEqual([{ permission_id: permissionId }]);
  } finally {
    await db.query('DROP TABLE "m03_test_permission_dependency"');
  }

  await db.undoLastMigration();
  expect(await readRbac(db)).toEqual(before);
  expect(await db.showMigrations()).toBe(true);
  expect(await apply()).toEqual(migrationNames);
  expect(await db.showMigrations()).toBe(false);
}

async function applyAndVerifyComponentGrant(db: DataSource) {
  const before = await readRbac(db);
  expect(before.roles).toHaveLength(5);
  expect(before.permissions).toHaveLength(158);
  expect(before.grants).toHaveLength(195);
  const admin = await db
    .getRepository(RoleEntity)
    .findOneByOrFail({ code: RoleCode.ADMIN });
  const component = await db
    .getRepository(PermissionEntity)
    .findOneByOrFail({ code: componentPermission });
  const isTarget = ({ permissionId }: RolePermissionEntity) =>
    permissionId === component.id;
  expect(before.grants.filter(isTarget)).toEqual([]);

  expect((await db.runMigrations()).map(({ name }) => name)).toEqual([
    GrantAdminCatalogComponentUpdate1796219017813.name,
  ]);
  expect(await db.showMigrations()).toBe(false);
  const after = await readRbac(db);
  expect(after.roles).toEqual(before.roles);
  expect(after.permissions).toEqual(before.permissions);
  expect(after.grants).toHaveLength(196);
  expect(after.grants.filter((grant) => !isTarget(grant))).toEqual(
    before.grants,
  );
  expect(after.grants.filter(isTarget)).toEqual([
    {
      roleId: admin.id,
      permissionId: component.id,
      scope: PermissionScope.ALL,
    },
  ]);
  return { before, after };
}

describe.skipIf(process.env.POSTGRES_TEST_PORT === undefined)(
  'PostgreSQL upgrade from each merge parent',
  () => {
    it.each([
      ['min_ela_auth_upgrade_test', authMigrations],
      ['min_ela_develop_upgrade_test', developMigrations],
    ] as const)(
      'upgrades %s and preserves existing records',
      async (name, baseline) => {
        const previous = await connectEmptyTestDatabase(name, baseline);
        const merged = new DataSource({
          ...previous.options,
          migrations: preAuditExpansionMigrations,
        });
        const expanded = new DataSource({
          ...previous.options,
          migrations: auditExpansionMigrations,
        });
        const auth0Id = `auth0|${randomUUID()}`;
        let existingId: string;
        try {
          expect(
            (await previous.runMigrations()).map(({ name }) => name),
          ).toEqual(baseline.map((migration) => migration.name));
          const role = await previous
            .getRepository(RoleEntity)
            .findOneByOrFail({ code: RoleCode.CUSTOMER });
          const repo = previous.getRepository(UserEntity);
          const saved = await repo.save(
            repo.create({
              auth0Id,
              email: 'existing@example.test',
              phone: '+963900000000',
              firstName: 'Existing',
              lastName: 'Customer',
              roleId: role.id,
            }),
          );
          existingId = saved.id;
          if (baseline === developMigrations) {
            await previous.transaction(async (manager) => {
              await seedServiceComponents(manager);
              await seedServices(manager);
              await manager.update(
                Service,
                { slug: 'box-rental' },
                { nameEn: 'Existing catalog title' },
              );
            });
          }
        } finally {
          await previous.destroy();
        }

        const legacyEventId = randomUUID();
        const legacyRequestId = randomUUID();
        const createdAt = new Date('2026-01-02T03:04:05.000Z');
        const legacyBefore = { isActive: false };
        const legacyAfter = { isActive: true };
        try {
          await merged.initialize();
          const expected = preAuditExpansionMigrations
            .filter((migration) => !baseline.includes(migration))
            .map((migration) => migration.name);
          expect(
            (await merged.runMigrations()).map(({ name }) => name),
          ).toEqual(expected);
          expect(await merged.showMigrations()).toBe(false);
          expect(preAuditExpansionMigrations).toHaveLength(18);
          await merged.query(
            `INSERT INTO audit_logs
              (id, actor_id, actor_type, action, entity_type, entity_id,
               before_value, after_value, ip_address, request_id, created_at)
             VALUES ($1, $2, 'USER', 'GOVERNORATE_STATUS_CHANGED', 'governorate',
                     '1', $3, $4, '192.0.2.1', $5, $6)`,
            [
              legacyEventId,
              existingId,
              legacyBefore,
              legacyAfter,
              legacyRequestId,
              createdAt,
            ],
          );
        } finally {
          if (merged.isInitialized) await merged.destroy();
        }

        try {
          await expanded.initialize();
          expect(
            (await expanded.runMigrations()).map(({ name }) => name),
          ).toEqual(['ExpandAuditEvents1796219017810']);
          expect(await expanded.showMigrations()).toBe(false);
          await expectPreM05SchemaWithoutDrift(expanded);
          await expect(
            expanded
              .getRepository(AuditLogEntity)
              .findOneByOrFail({ id: legacyEventId }),
          ).resolves.toEqual({
            id: legacyEventId,
            actorId: existingId,
            actorType: WorkflowActorType.USER,
            actorRef: null,
            action: 'GOVERNORATE_STATUS_CHANGED',
            entityType: 'governorate',
            entityId: '1',
            beforeValue: legacyBefore,
            afterValue: legacyAfter,
            ipAddress: '192.0.2.1',
            requestId: legacyRequestId,
            eventCategory: null,
            eventVersion: null,
            operationId: null,
            reasonCode: null,
            purposeCode: null,
            createdAt,
          });
          await expect(
            expanded.getRepository(UserEntity).findOneByOrFail({ auth0Id }),
          ).resolves.toMatchObject({
            id: existingId,
            email: 'existing@example.test',
          });
          expect(await expanded.getRepository(Area).count()).toBe(371);

          for (let attempt = 0; attempt < 2; attempt++) {
            await expanded.transaction(async (manager) => {
              await seedServiceComponents(manager);
              await seedServices(manager);
            });
          }
          expect(await expanded.getRepository(ServiceComponent).count()).toBe(
            7,
          );
          const catalog = expanded.getRepository(Service);
          expect(await catalog.count()).toBe(4);
          expect(
            (await catalog.findOneByOrFail({ slug: 'box-rental' })).nameEn,
          ).toBe(
            baseline === developMigrations
              ? 'Existing catalog title'
              : 'Box Rental',
          );
        } finally {
          if (expanded.isInitialized) await expanded.destroy();
        }

        const reconciled = new DataSource({
          ...previous.options,
          migrations: preAuditEnforcementMigrations,
        });
        try {
          await reconciled.initialize();
          await verifyAdminPrivacyUpgrade(reconciled);
          await expect(
            reconciled
              .getRepository(AuditLogEntity)
              .findOneByOrFail({ id: legacyEventId }),
          ).resolves.toMatchObject({
            beforeValue: legacyBefore,
            afterValue: legacyAfter,
          });

          const historicalRow = () =>
            reconciled.query(
              `SELECT pg_catalog.encode(pg_catalog.record_send(event), 'hex') AS data,
                      event.ctid::text AS tuple_location, event.xmin::text AS insert_xid
                 FROM public.audit_logs AS event WHERE event.id = $1`,
              [legacyEventId],
            );
          const beforeEnforcement = await historicalRow();
          expect(beforeEnforcement).toHaveLength(1);
          expect(
            await reconciled.query('SELECT 1 FROM public.migrations'),
          ).toHaveLength(20);
          await reconciled.destroy();
          reconciled.setOptions({ migrations: preComponentGrantMigrations });
          await reconciled.initialize();
          expect(
            (await reconciled.runMigrations()).map(({ name }) => name),
          ).toEqual([EnforceAuditWrites1796219017812.name]);
          expect(await reconciled.showMigrations()).toBe(false);
          expect(await historicalRow()).toEqual(beforeEnforcement);

          await expect(
            reconciled.query(
              `INSERT INTO public.audit_logs (actor_id, actor_type, action, entity_type)
               VALUES ($1, 'USER', 'USER_PROFILE_UPDATED', 'user')`,
              [existingId],
            ),
          ).rejects.toMatchObject({
            driverError: {
              code: '23514',
              message: 'Invalid audit event fields',
            },
          });
          expect(
            await reconciled.query('SELECT 1 FROM public.migrations'),
          ).toHaveLength(21);
          await reconciled.destroy();
          reconciled.setOptions({ migrations: preFileEvidenceMigrations });
          await reconciled.initialize();
          await applyAndVerifyComponentGrant(reconciled);
          expect(await historicalRow()).toEqual(beforeEnforcement);
          await expect(
            reconciled.getRepository(UserEntity).findOneByOrFail({ auth0Id }),
          ).resolves.toMatchObject({ id: existingId });
          await expect(
            reconciled
              .getRepository(Service)
              .findOneByOrFail({ slug: 'box-rental' }),
          ).resolves.toMatchObject({
            nameEn:
              baseline === developMigrations
                ? 'Existing catalog title'
                : 'Box Rental',
          });
          await reconciled.transaction(seedPackages);
          await applyAndVerifyFileEvidence(reconciled, existingId);
          expect(await historicalRow()).toEqual(beforeEnforcement);
        } finally {
          if (reconciled.isInitialized) await reconciled.destroy();
        }
      },
    );
  },
);

describe.skipIf(process.env.POSTGRES_TEST_PORT === undefined)(
  'PostgreSQL upgrade from the 21-migration baseline',
  () => {
    it('rejects drift and atomic failures, applies the exact grant, and supports a guarded reversal and reapply', async () => {
      const db = await connectEmptyTestDatabase(
        'min_ela_component_grant_upgrade_test',
        preComponentGrantMigrations,
      );
      try {
        expect((await db.runMigrations()).map(({ name }) => name)).toEqual(
          preComponentGrantMigrations.map(({ name }) => name),
        );
        const ledger = () =>
          db.query('SELECT * FROM public.migrations ORDER BY id');
        const startingLedger = await ledger();
        expect(startingLedger).toHaveLength(21);
        await db.destroy();
        db.setOptions({ migrations: preFileEvidenceMigrations });
        await db.initialize();

        const baseline = await readRbac(db);
        const grants = db.getRepository(RolePermissionEntity);
        const { id: permissionId } = await db
          .getRepository(PermissionEntity)
          .findOneByOrFail({ code: componentPermission });
        const { id: adminId } = await db
          .getRepository(RoleEntity)
          .findOneByOrFail({ code: RoleCode.ADMIN });
        const { id: customerId } = await db
          .getRepository(RoleEntity)
          .findOneByOrFail({ code: RoleCode.CUSTOMER });
        const key = { roleId: adminId, permissionId };
        const exactGrant = { ...key, scope: PermissionScope.ALL };
        const otherGrant = { ...exactGrant, roleId: customerId };
        for (const drift of [
          exactGrant,
          { ...key, scope: PermissionScope.OWN },
          otherGrant,
        ]) {
          await grants.insert(drift);
          const withDrift = await readRbac(db);
          await expect(db.runMigrations()).rejects.toThrow(
            'Unexpected RBAC state',
          );
          expect(await readRbac(db)).toEqual(withDrift);
          expect(await ledger()).toEqual(startingLedger);
          await grants.delete({ roleId: drift.roleId, permissionId });
        }
        expect(await readRbac(db)).toEqual(baseline);

        await db.query(`
          CREATE FUNCTION public.m04_test_skip_insert() RETURNS trigger
          LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END; $$;
          CREATE TRIGGER m04_test_skip_insert BEFORE INSERT ON public.role_permissions
          FOR EACH ROW EXECUTE FUNCTION public.m04_test_skip_insert();
        `);
        try {
          await expect(db.runMigrations()).rejects.toThrow(
            'insertion count mismatch',
          );
          expect(await readRbac(db)).toEqual(baseline);
          expect(await ledger()).toEqual(startingLedger);
        } finally {
          await db.query(`
            DROP TRIGGER m04_test_skip_insert ON public.role_permissions;
            DROP FUNCTION public.m04_test_skip_insert();
          `);
        }

        await expect(
          db.transaction(async (manager) => {
            const runner = manager.queryRunner!;
            await new GrantAdminCatalogComponentUpdate1796219017813().up(
              runner,
            );
            expect(
              await manager.findOneByOrFail(RolePermissionEntity, key),
            ).toEqual(exactGrant);
            throw new Error('Abort the caller transaction');
          }),
        ).rejects.toThrow('Abort the caller transaction');
        expect(await readRbac(db)).toEqual(baseline);
        expect(await ledger()).toEqual(startingLedger);

        const { before, after } = await applyAndVerifyComponentGrant(db);
        const appliedLedger = await ledger();
        expect(appliedLedger).toHaveLength(22);
        await grants.insert(otherGrant);
        const extra = await readRbac(db);
        await expect(db.undoLastMigration()).rejects.toThrow(
          'rollback blocked by RBAC state drift',
        );
        expect(await readRbac(db)).toEqual(extra);
        expect(await ledger()).toEqual(appliedLedger);
        await grants.delete({ roleId: customerId, permissionId });

        await grants.update(key, { scope: PermissionScope.OWN });
        const wrongScope = await readRbac(db);
        await expect(db.undoLastMigration()).rejects.toThrow(
          'rollback blocked by RBAC state drift',
        );
        expect(await readRbac(db)).toEqual(wrongScope);
        expect(await ledger()).toEqual(appliedLedger);
        await grants.update(key, { scope: PermissionScope.ALL });

        await db.undoLastMigration();
        expect(await readRbac(db)).toEqual(before);
        expect(await ledger()).toEqual(startingLedger);
        expect(await db.showMigrations()).toBe(true);
        expect((await applyAndVerifyComponentGrant(db)).after).toEqual(after);
      } finally {
        if (db.isInitialized) await db.destroy();
      }
    }, 30_000);
  },
);

describe.skipIf(process.env.POSTGRES_TEST_PORT === undefined)(
  'PostgreSQL upgrade from the 22-migration baseline',
  () => {
    it('adds M05 while preserving existing File records and Catalog foreign keys', async () => {
      const db = await connectEmptyTestDatabase(
        'min_ela_file_evidence_upgrade_test',
        preFileEvidenceMigrations,
      );
      try {
        expect((await db.runMigrations()).map(({ name }) => name)).toEqual(
          preFileEvidenceMigrations.map(({ name }) => name),
        );
        expect(preFileEvidenceMigrations).toHaveLength(22);
        const role = await db.manager.findOneByOrFail(RoleEntity, {
          code: RoleCode.ADMIN,
        });
        const { id } = await db.manager.save(UserEntity, {
          auth0Id: 'auth0|m05-file-fixture',
          email: 'm05@example.test',
          phone: '+963940000010',
          firstName: 'File',
          lastName: 'Fixture',
          roleId: role.id,
        });
        await db.transaction(async (manager) => {
          await seedServiceComponents(manager);
          await seedServices(manager);
          await seedPackages(manager);
        });
        await applyAndVerifyFileEvidence(db, id);
      } finally {
        if (db.isInitialized) await db.destroy();
      }
    });
  },
);
