import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { glob, readdir } from 'node:fs/promises';
import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DataSource } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import {
  AuditCorrelation,
  userAuditContext,
} from '../../../src/audit/audit-event.js';
import { AuditService } from '../../../src/audit/audit.service.js';
import {
  AuditLogEntity,
  WorkflowActorType,
} from '../../../src/audit/audit-log.entity.js';
import { seedPackages } from '../../../src/database/seeds/packages.seed.js';
import { seedServiceComponents } from '../../../src/database/seeds/service-components.seed.js';
import { seedServices } from '../../../src/database/seeds/services.seed.js';
import { IdempotencyKeyEntity } from '../../../src/idempotency/idempotency-key.entity.js';
import { IdempotencyService } from '../../../src/idempotency/idempotency.service.js';
import { DeliveryZone } from '../../../src/geography/entities/delivery-zone.entity.js';
import { PriceRate } from '../../../src/modules/pricing/entities/price-rate.entity.js';
import { TaxRate } from '../../../src/modules/pricing/entities/tax-rate.entity.js';
import { PRICING_UNITS } from '../../../src/modules/pricing/rate-registry.js';
import { QuoteEntity } from '../../../src/modules/quotes/entities/quote.entity.js';
import { QuoteLineEntity } from '../../../src/modules/quotes/entities/quote-line.entity.js';
import {
  QuoteLineSource,
  QuoteLineType,
  QuoteType,
} from '../../../src/modules/quotes/quote.enums.js';
import { OrdersService } from '../../../src/orders/services/orders.service.js';
import { OrdersCatalogAdapter } from '../../../src/orders/adapters/catalog.adapter.js';
import { OrdersAuditAdapter } from '../../../src/orders/adapters/audit.adapter.js';
import { OrdersDraftDeletionAdapter } from '../../../src/orders/adapters/draft-deletion.adapter.js';
import { OrderEntity } from '../../../src/orders/entities/order.entity.js';
import { OrderBoxDetailsEntity } from '../../../src/orders/entities/order-box-details.entity.js';
import type { CatalogAccessService } from '../../../src/modules/catalog/controllers/admin-catalog.guard.js';
import { CatalogAuditAdapter } from '../../../src/modules/catalog/catalog-audit.adapter.js';
import { ServiceComponentCode } from '../../../src/modules/catalog/constants/service-component-code.js';
import { ServiceComponent } from '../../../src/modules/catalog/entities/service-component.entity.js';
import { ServiceComponentsService } from '../../../src/modules/catalog/service-components.service.js';
import { CatalogReader } from '../../../src/modules/catalog/catalog-reader.js';
import { Package } from '../../../src/modules/catalog/entities/package.entity.js';
import { Service } from '../../../src/modules/catalog/entities/service.entity.js';
import { PermissionEntity } from '../../../src/permissions/permission.entity.js';
import { PermissionRegistry } from '../../../src/permissions/permission-registry.js';
import { PermissionMatrix } from '../../../src/roles/permission-matrix.js';
import { PermissionScope } from '../../../src/roles/permission-scope.enum.js';
import { RoleCode } from '../../../src/roles/role-code.enum.js';
import { RolePermissionEntity } from '../../../src/roles/role-permission.entity.js';
import { RoleEntity } from '../../../src/roles/role.entity.js';
import { RolesService } from '../../../src/roles/roles.service.js';
import { UserEntity } from '../../../src/users/user.entity.js';
import { UserStatus } from '../../../src/users/user-status.enum.js';
import { UsersService } from '../../../src/users/users.service.js';

import {
  connectEmptyTestDatabase,
  migrations,
} from '../../support/postgres.js';

const testPort = process.env.POSTGRES_TEST_PORT;

describe.skipIf(testPort === undefined)(
  'PostgreSQL migrations and constraints',
  () => {
    let db: DataSource;
    let roleId: number;
    let migrated: string[];
    let nextPhone = 10000000;

    const user = (fields: Partial<UserEntity> = {}): Partial<UserEntity> => {
      const id = randomUUID();
      return {
        auth0Id: `auth0|${id}`,
        email: `${id}@example.invalid`,
        phone: `+9639${nextPhone++}`,
        firstName: 'Test',
        lastName: 'User',
        roleId,
        ...fields,
      };
    };

    beforeAll(async () => {
      db = await connectEmptyTestDatabase('min_ela_test');
      const { hasCompatibleSchema } =
        await import('../../../src/database/schema-readiness.js');
      expect(await hasCompatibleSchema(db)).toBe(false);
      migrated = (await db.runMigrations()).map(({ name }) => name);
      expect(await hasCompatibleSchema(db)).toBe(true);
      roleId = (
        await db
          .getRepository(RoleEntity)
          .findOneByOrFail({ code: RoleCode.CUSTOMER })
      ).id;
    });

    it('fails schema admission on a missing or unexpected migration and recovers after repair', async () => {
      const { hasCompatibleSchema } =
        await import('../../../src/database/schema-readiness.js');
      const current = 'IndexIdempotencyExpiration1796342400003';
      await db.query('UPDATE migrations SET name = $1 WHERE name = $2', [
        'fixture-mismatch',
        current,
      ]);
      try {
        expect(await hasCompatibleSchema(db)).toBe(false);
      } finally {
        await db.query('UPDATE migrations SET name = $1 WHERE name = $2', [
          current,
          'fixture-mismatch',
        ]);
      }
      expect(await hasCompatibleSchema(db)).toBe(true);
    });

    afterAll(async () => {
      if (db?.isInitialized) await db.destroy();
    });

    it('rolls back a Catalog audit insert when append rejects', async () => {
      const account = await db.getRepository(UserEntity).save(user());
      await seedServiceComponents(db.manager);
      const repository = db.getRepository(ServiceComponent);
      const component = await repository.findOneByOrFail({
        code: ServiceComponentCode.ASSEMBLY,
      });
      const audit = new AuditService();
      const adapter = new CatalogAuditAdapter(audit);
      const access = {
        requireCurrentAdmin: vi.fn().mockResolvedValue(account.id),
      };
      const service = new ServiceComponentsService(
        repository,
        access as unknown as CatalogAccessService,
        adapter,
      );
      const requestId = randomUUID();
      const failure = new Error('Failure after the audit insert');
      const append = audit.append.bind(audit);
      const auditInsert = vi
        .spyOn(audit, 'append')
        .mockImplementation(async (manager, event) => {
          await append(manager, event);
          throw failure;
        });

      await expect(
        service.updateComponent(
          component.id,
          { description: 'Pending edit' },
          {
            authentication: undefined,
            request: AuditCorrelation.fromTrustedRequestId(requestId),
          },
        ),
      ).rejects.toBe(failure);
      expect(auditInsert).toHaveBeenCalledOnce();
      expect(
        await db.getRepository(AuditLogEntity).countBy({ requestId }),
      ).toBe(0);
      expect(await repository.findOneByOrFail({ id: component.id })).toEqual(
        component,
      );
    });

    describe('Pricing persistence', () => {
      const start = '2026-01-01T00:00:00Z';
      const boundary = '2026-02-01T00:00:00Z';
      let serviceId: number;
      let packageId: number;
      let componentId: number;
      let zoneId: number;
      let otherZoneId: number;

      beforeAll(async () => {
        await db.transaction(async (manager) => {
          await seedServiceComponents(manager);
          await seedServices(manager);
          await seedPackages(manager);
          serviceId = (
            await manager.findOneByOrFail(Service, { slug: 'full-moving' })
          ).id;
          packageId = (
            await manager.findOneByOrFail(Package, {
              serviceId,
              code: 'OFFICE',
            })
          ).id;
          componentId = (
            await manager.findOneByOrFail(ServiceComponent, {
              code: ServiceComponentCode.ASSEMBLY,
            })
          ).id;
          const zones = await manager.save(DeliveryZone, [
            { name: 'Pricing test zone' },
            { name: 'Pricing second test zone' },
          ]);
          [zoneId, otherZoneId] = zones.map(({ id }) => id);
        });
      });

      function insertRate(
        type: string,
        overrides: Partial<{
          amount: string;
          currency: string;
          unit: string;
          from: string;
          to: string | null;
          componentId: number;
          serviceId: number;
          packageId: number;
          zoneId: number;
        }> = {},
      ): Promise<{ id: string }[]> {
        const rate = {
          amount: '12.3456',
          currency: 'SYP',
          unit: 'PER_UNIT',
          from: start,
          to: null,
          ...overrides,
        };
        return db.query(
          `INSERT INTO price_rates
          (rate_type, amount, currency_code, pricing_unit, effective_from,
           effective_to, component_id, service_id, package_id, delivery_zone_id)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
          [
            type,
            rate.amount,
            rate.currency,
            rate.unit,
            rate.from,
            rate.to,
            rate.componentId,
            rate.serviceId,
            rate.packageId,
            rate.zoneId,
          ],
        );
      }

      function insertTax(
        code: string,
        percent: string,
        from = start,
        to: string | null = null,
        name = 'Test tax',
      ): Promise<{ id: string }[]> {
        return db.query(
          `INSERT INTO tax_rates (code, name, rate_percent, effective_from, effective_to)
           VALUES ($1,$2,$3,$4,$5) RETURNING id`,
          [code, name, percent, from, to],
        );
      }

      it('matches the ERD column lists, numeric precision, enum and index structure', async () => {
        const runner = db.createQueryRunner();
        const tables = await runner
          .getTables(['price_rates', 'tax_rates'])
          .finally(() => runner.release());
        const price = tables.find(({ name }) => name === 'price_rates');
        const tax = tables.find(({ name }) => name === 'tax_rates');
        expect(price?.columns.map(({ name }) => name)).toEqual([
          'id',
          'rate_type',
          'component_id',
          'service_id',
          'package_id',
          'delivery_zone_id',
          'amount',
          'currency_code',
          'pricing_unit',
          'effective_from',
          'effective_to',
          'created_at',
          'updated_at',
        ]);
        expect(tax?.columns.map(({ name }) => name)).toEqual([
          'id',
          'code',
          'name',
          'rate_percent',
          'effective_from',
          'effective_to',
          'created_at',
          'updated_at',
        ]);
        expect(price?.findColumnByName('amount')).toMatchObject({
          type: 'numeric',
          precision: 19,
          scale: 4,
        });
        expect(tax?.findColumnByName('rate_percent')).toMatchObject({
          type: 'numeric',
          precision: 7,
          scale: 4,
        });
        expect(price?.findColumnByName('pricing_unit')?.enum).toEqual([
          ...PRICING_UNITS,
        ]);
        expect(price?.indices.map(({ name }) => name).sort()).toEqual([
          'IDX_price_rates_component_id',
          'IDX_price_rates_delivery_zone_id',
          'IDX_price_rates_lookup',
          'IDX_price_rates_package_id',
          'IDX_price_rates_service_id',
        ]);
        expect(price?.exclusions.map(({ name }) => name)).toEqual([
          'EX_price_rates_effective_period',
        ]);
        expect(tax?.exclusions.map(({ name }) => name)).toEqual([
          'EX_tax_rates_effective_period',
        ]);
        expect(
          price?.foreignKeys
            .map((fk) => [
              fk.columnNames[0],
              fk.referencedTableName,
              fk.referencedColumnNames[0],
              fk.onDelete,
              fk.onUpdate,
            ])
            .sort(),
        ).toEqual([
          ['component_id', 'service_components', 'id', 'RESTRICT', 'RESTRICT'],
          ['delivery_zone_id', 'delivery_zones', 'id', 'RESTRICT', 'RESTRICT'],
          ['package_id', 'packages', 'id', 'RESTRICT', 'RESTRICT'],
          ['service_id', 'services', 'id', 'RESTRICT', 'RESTRICT'],
        ]);
      });

      it('accepts independent scopes, components and zones, with exact decimal hydration', async () => {
        const [zero] = await insertRate('TRANSPORT_DISTANCE', { amount: '0' });
        await insertRate('TRANSPORT_DISTANCE', { serviceId });
        await insertRate('TRANSPORT_DISTANCE', { packageId });
        await insertRate('TRANSPORT_DISTANCE', { componentId });
        await insertRate('TRANSPORT_DISTANCE', { zoneId });
        await insertRate('TRANSPORT_DISTANCE', { zoneId: otherZoneId });
        expect(
          await db.getRepository(PriceRate).findOneByOrFail({ id: zero.id }),
        ).toMatchObject({
          amount: '0.0000',
          currencyCode: 'SYP',
          effectiveTo: null,
        });
      });

      it('rejects invalid rate scope, optional IDs and foreign keys', async () => {
        await expect(
          insertRate('BOX_DAMAGE', { serviceId, packageId }),
        ).rejects.toMatchObject({ code: '23514' });
        for (const id of [
          'serviceId',
          'packageId',
          'componentId',
          'zoneId',
        ] as const) {
          await expect(
            insertRate('BOX_DAMAGE', { [id]: 0 }),
          ).rejects.toMatchObject({ code: '23514' });
          await expect(
            insertRate('BOX_DAMAGE', { [id]: 2_147_483_647 }),
          ).rejects.toMatchObject({ code: '23503' });
        }
      });

      it('rejects invalid rate values and periods', async () => {
        for (const amount of ['-0.0001', 'NaN']) {
          await expect(
            insertRate('BOX_DEPOSIT', { amount }),
          ).rejects.toMatchObject({ code: '23514' });
        }
        // PostgreSQL rejects infinities at the NUMERIC precision/scale boundary.
        for (const amount of ['Infinity', '-Infinity']) {
          await expect(
            insertRate('BOX_DEPOSIT', { amount }),
          ).rejects.toMatchObject({ code: '22003' });
        }
        await expect(
          insertRate('BOX_DEPOSIT', { currency: 'USD' }),
        ).rejects.toMatchObject({ code: '23514' });
        await expect(insertRate('box-deposit')).rejects.toMatchObject({
          code: '23514',
        });
        await expect(
          insertRate('BOX_DEPOSIT', { from: 'invalid' }),
        ).rejects.toMatchObject({ code: '22007' });
        for (const period of [
          { from: '-infinity' },
          { to: 'infinity' },
          { to: start },
          { from: boundary, to: start },
        ]) {
          await expect(insertRate('BOX_DEPOSIT', period)).rejects.toMatchObject(
            { code: '23514' },
          );
        }
      });

      it('excludes normalized overlapping keys across units and accepts adjacency and open ends', async () => {
        await insertRate('TRANSPORT_MINIMUM', {
          to: boundary,
          unit: 'PER_TRIP',
        });
        await expect(
          insertRate('TRANSPORT_MINIMUM', { unit: 'FIXED' }),
        ).rejects.toMatchObject({ code: '23P01' });
        await insertRate('TRANSPORT_MINIMUM', {
          from: boundary,
          unit: 'PER_TRIP',
        });
        await expect(
          insertRate('TRANSPORT_MINIMUM', { from: '2027-01-01T00:00:00Z' }),
        ).rejects.toMatchObject({ code: '23P01' });
      });

      it('requires PACKAGE_BASE to be package-only, fixed and componentless', async () => {
        for (const invalid of [
          { unit: 'FIXED' },
          { serviceId, unit: 'FIXED' },
          { packageId, unit: 'PER_TRIP' },
          { packageId, componentId, unit: 'FIXED' },
        ]) {
          await expect(
            insertRate('PACKAGE_BASE', invalid),
          ).rejects.toMatchObject({ code: '23514' });
        }
        await insertRate('PACKAGE_BASE', { packageId, unit: 'FIXED' });
      });

      it('enforces tax ranges, required text, valid periods and tax-code history', async () => {
        for (const percent of ['-0.0001', '100.0001', 'NaN']) {
          await expect(insertTax('TEST_TAX', percent)).rejects.toMatchObject({
            code: '23514',
          });
        }
        await expect(insertTax('TEST_TAX', 'Infinity')).rejects.toMatchObject({
          code: '22003',
        });
        await expect(insertTax('   ', '0')).rejects.toMatchObject({
          code: '23514',
        });
        await expect(
          insertTax('TEST_TAX', '0', start, null, '  '),
        ).rejects.toMatchObject({ code: '23514' });
        await expect(
          insertTax('TEST_TAX', '0', '-infinity'),
        ).rejects.toMatchObject({ code: '23514' });
        await expect(
          insertTax('TEST_TAX', '0', start, 'infinity'),
        ).rejects.toMatchObject({ code: '23514' });
        await expect(
          insertTax('TEST_TAX', '0', start, start),
        ).rejects.toMatchObject({ code: '23514' });
        const [old] = await insertTax('TEST_TAX', '0', start, boundary);
        const [current] = await insertTax('TEST_TAX', '100', boundary);
        await insertTax('OTHER_TAX', '0');
        await expect(insertTax('TEST_TAX', '50')).rejects.toMatchObject({
          code: '23P01',
        });
        const taxes = db.getRepository(TaxRate);
        expect((await taxes.findOneByOrFail({ id: old.id })).ratePercent).toBe(
          '0.0000',
        );
        expect(
          (await taxes.findOneByOrFail({ id: current.id })).ratePercent,
        ).toBe('100.0000');
      });

      it('rolls back and reapplies pricing while preserving unrelated schema and btree_gist', async () => {
        const unrelated = () =>
          db.query(
            `SELECT oid, relname FROM pg_class WHERE relnamespace = 'public'::regnamespace
           AND relkind = 'r' AND relname NOT IN ('price_rates','tax_rates','quotes','quote_lines') ORDER BY relname`,
          );
        const before = await unrelated();
        // The package rename follows Quotes, which depends on Pricing.
        const { removeExpirationIndexFromFixture } =
          await import('../../support/postgres.js');
        await removeExpirationIndexFromFixture(db);
        await db.undoLastMigration();
        await db.undoLastMigration();
        await db.undoLastMigration();
        await db.undoLastMigration();
        expect(
          await db.query(
            `SELECT to_regclass('price_rates') AS price, to_regclass('tax_rates') AS tax,
             to_regtype('pricing_unit_enum') AS unit,
             EXISTS (SELECT FROM pg_extension WHERE extname = 'btree_gist') AS extension`,
          ),
        ).toEqual([{ price: null, tax: null, unit: null, extension: true }]);
        expect(await unrelated()).toEqual(before);
        expect((await db.runMigrations()).map(({ name }) => name)).toEqual([
          'CreatePricingTables1796256000001',
          'GrantOrderDraftDelete1796342400000',
          'CreateQuotes1796342400001',
          'RenameDefaultPackageDisplayNames1796342400002',
          'IndexIdempotencyExpiration1796342400003',
        ]);
        expect(await unrelated()).toEqual(before);
        expect(await db.getRepository(PriceRate).count()).toBe(0);
        expect(await db.getRepository(TaxRate).count()).toBe(0);
        const { upQueries } = await db.driver.createSchemaBuilder().log();
        expect(
          upQueries.filter(({ query }) =>
            /\b(?:price_rates|tax_rates|pricing_unit_enum)\b/.test(query),
          ),
        ).toEqual([]);
      });
    });

    it('holds both catalog row locks until the caller commits', async () => {
      const { service, pkg } = await db.transaction(async (manager) => {
        await seedServices(manager);
        await seedPackages(manager);
        const service = await manager.findOneByOrFail(Service, {
          slug: 'full-moving',
        });
        const pkg = await manager.findOneByOrFail(Package, {
          code: 'HOME_SMALL',
        });
        await manager.update(Service, service.id, { isActive: true });
        await manager.update(Package, pkg.id, { isActive: true });
        return { service, pkg };
      });
      const reader = new CatalogReader(db.manager);

      await db.transaction(async (manager) => {
        const options = { manager, lock: 'pessimistic_write' } as const;
        expect(await reader.findServiceById(service.id, options)).toMatchObject(
          {
            isActive: true,
          },
        );
        expect(await reader.findPackageById(pkg.id, options)).toMatchObject({
          serviceId: service.id,
          isActive: true,
        });

        for (const [entity, id] of [
          [Service, service.id],
          [Package, pkg.id],
        ] as const) {
          await expect(
            db.transaction(async (otherManager) => {
              await otherManager.query("SET LOCAL lock_timeout = '250ms'");
              await otherManager.update(entity, id, { isActive: false });
            }),
          ).rejects.toMatchObject({ driverError: { code: '55P03' } });
        }
      });

      await db.transaction(async (manager) => {
        await manager.update(Service, service.id, { isActive: false });
        await manager.update(Package, pkg.id, { isActive: false });
      });
      expect(await reader.findServiceById(service.id)).toMatchObject({
        isActive: false,
      });
      expect(await reader.findPackageById(pkg.id)).toMatchObject({
        isActive: false,
      });
    });

    it('applies every migration and seeds the approved registry and matrix exactly', async () => {
      const filenames = await readdir(
        new URL('../../../src/database/migrations/', import.meta.url),
      );
      expect(filenames.filter((name) => name.endsWith('.ts')).sort()).toEqual(
        migrations
          .map((migration) => {
            const parts = /^(\D+)(\d{13})$/.exec(migration.name);
            if (!parts) throw new Error('Invalid migration filename');
            return `${parts[2]}-${parts[1]}.ts`;
          })
          .sort(),
      );
      expect(migrations).toHaveLength(37);
      expect(migrated).toEqual(migrations.map((migration) => migration.name));
      const entityFiles: string[] = [];
      for await (const file of glob('**/*.entity.ts', {
        cwd: fileURLToPath(new URL('../../../src/', import.meta.url)),
      }))
        entityFiles.push(basename(file));
      expect(entityFiles.sort()).toEqual(
        db.entityMetadatas
          .map(
            ({ targetName }) =>
              targetName
                .replace(/Entity$/, '')
                .replace(/([a-z])([A-Z])/g, '$1-$2')
                .toLowerCase() + '.entity.ts',
          )
          .sort(),
      );
      expect(await db.showMigrations()).toBe(false);
      expect((await db.driver.createSchemaBuilder().log()).upQueries).toEqual(
        [],
      );
      const tables: { tablename: string }[] = await db.query(
        "SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename",
      );
      expect(tables.map(({ tablename }) => tablename)).toEqual([
        'addresses',
        'areas',
        'audit_logs',
        'auth_account_security',
        'auth_mfa_factors',
        'auth_sessions',
        'delivery_zones',
        'files',
        'governorates',
        'idempotency_keys',
        'identity_provider_operations',
        'migrations',
        'order_box_details',
        'order_property_details',
        'order_status_history',
        'order_stops',
        'order_transport_details',
        'orders',
        'packages',
        'permissions',
        'price_rates',
        'quote_lines',
        'quotes',
        'role_permissions',
        'roles',
        'service_components',
        'services',
        'staff_onboardings',
        'staff_profiles',
        'tax_rates',
        'users',
        'warehouses',
      ]);

      const roles = await db.getRepository(RoleEntity).find();
      expect(roles.map(({ code }) => code).sort()).toEqual(
        Object.values(RoleCode).sort(),
      );
      const permissions = await db.getRepository(PermissionEntity).find();
      expect(permissions).toHaveLength(159);
      const catalog = ({ code, name }: { code: string; name: string }) =>
        `${code}:${name}`;
      expect(permissions.map(catalog).sort()).toEqual(
        Object.values(PermissionRegistry).map(catalog).sort(),
      );

      const grants = await db.getRepository(RolePermissionEntity).find({
        relations: { role: true, permission: true },
      });
      expect(grants).toHaveLength(197);
      expect(
        grants
          .map(
            (grant) =>
              `${grant.role.code}:${grant.permission.code}:${grant.scope}`,
          )
          .sort(),
      ).toEqual(
        Object.entries(PermissionMatrix)
          .flatMap(([code, entries]) =>
            entries.map(
              (entry) => `${code}:${entry.permissionCode}:${entry.scope}`,
            ),
          )
          .sort(),
      );
      expect(
        grants
          .filter(({ permission }) => permission.code === 'refunds.complete')
          .map(({ role, scope }) => [role.code, scope]),
      ).toEqual([[RoleCode.ADMIN, PermissionScope.ALL]]);

      const rolesService = new RolesService(
        db.getRepository(RoleEntity),
        db.getRepository(RolePermissionEntity),
      );
      const adminId = roles.find(({ code }) => code === RoleCode.ADMIN)?.id;
      if (!adminId) throw new Error('ADMIN role is missing');
      for (const { id } of roles) {
        for (const code of [
          'customers.contacts.search',
          'customers.contacts.reveal',
          'customers.addresses.read',
          'audit.details.read',
          'catalog.components.update',
        ]) {
          await expect(rolesService.getPermissionScope(id, code)).resolves.toBe(
            id === adminId ? PermissionScope.ALL : null,
          );
        }
        await expect(
          rolesService.getPermissionScope(id, 'areas.create'),
        ).resolves.toBeNull();
      }
      await expect(
        rolesService.getPermissionScope(roleId, 'addresses.read'),
      ).resolves.toBe(PermissionScope.OWN);
      await expect(
        rolesService.getPermissionScope(adminId, 'refunds.complete'),
      ).resolves.toBe(PermissionScope.ALL);
      await expect(
        rolesService.getPermissionScope(roleId, 'refunds.complete'),
      ).resolves.toBeNull();
    });

    it('adds the approved File evidence columns and partial indexes', async () => {
      const columns = await db.query(
        `SELECT column_name, data_type, character_maximum_length, is_nullable, column_default
           FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'files'
          ORDER BY ordinal_position`,
      );
      expect(columns).toHaveLength(23);
      expect(columns.slice(11)).toEqual(
        [
          ['provider_asset_id', 'character varying', 200, 'YES', null],
          ['provider_revision', 'character varying', 100, 'YES', null],
          [
            'original_verified_at',
            'timestamp with time zone',
            null,
            'YES',
            null,
          ],
          ['scan_passed_at', 'timestamp with time zone', null, 'YES', null],
          ['scan_policy_version', 'character varying', 50, 'YES', null],
          ['reconcile_generation', 'bigint', null, 'NO', '1'],
          [
            'reconcile_state',
            'character varying',
            16,
            'NO',
            "'IDLE'::character varying",
          ],
          ['reconcile_attempts', 'integer', null, 'NO', '0'],
          ['reconcile_after', 'timestamp with time zone', null, 'YES', null],
          ['reconcile_lease_token', 'uuid', null, 'YES', null],
          [
            'reconcile_lease_expires_at',
            'timestamp with time zone',
            null,
            'YES',
            null,
          ],
          ['reconcile_outcome_code', 'character varying', 50, 'YES', null],
        ].map(
          ([
            column_name,
            data_type,
            character_maximum_length,
            is_nullable,
            column_default,
          ]) => ({
            column_name,
            data_type,
            character_maximum_length,
            is_nullable,
            column_default,
          }),
        ),
      );
      expect(
        await db.query(
          `SELECT index_class.relname AS name, pg_get_indexdef(indexrelid, 1, true) AS first,
                pg_get_indexdef(indexrelid, 2, true) AS second, indnatts AS columns,
                pg_get_expr(indpred, indrelid) AS predicate
           FROM pg_index JOIN pg_class AS index_class ON index_class.oid = indexrelid
          WHERE indrelid = 'public.files'::regclass AND indpred IS NOT NULL
          ORDER BY name`,
        ),
      ).toEqual([
        {
          name: 'idx_files_reconcile_due',
          first: 'reconcile_after',
          second: 'id',
          columns: 2,
          predicate: "((reconcile_state)::text = 'DUE'::text)",
        },
        {
          name: 'idx_files_reconcile_running',
          first: 'reconcile_lease_expires_at',
          second: 'id',
          columns: 2,
          predicate: "((reconcile_state)::text = 'RUNNING'::text)",
        },
      ]);
    });

    it('round-trips an account with generated defaults and uses case-insensitive lookups', async () => {
      const repository = db.getRepository(UserEntity);
      const input = user({ email: 'MixedCase@example.invalid' });
      await repository.insert(input);
      const saved = await new UsersService(
        repository,
        new AuditService(),
      ).findByEmail('  MIXEDCASE@example.invalid ');
      expect(saved).toMatchObject({
        id: expect.any(String),
        createdAt: expect.any(Date),
        updatedAt: expect.any(Date),
        email: input.email,
        status: UserStatus.ACTIVE,
        role: { code: RoleCode.CUSTOMER },
      });
    });

    it('enforces user uniqueness, CHECK constraints, role foreign keys and RESTRICT', async () => {
      const repository = db.getRepository(UserEntity);
      const original = user({ email: 'UniqueCase@example.invalid' });
      await repository.insert(original);
      await expect(
        repository.insert(user({ email: 'uniquecase@example.invalid' })),
      ).rejects.toMatchObject({ code: '23505' });
      await expect(
        repository.insert(user({ phone: original.phone })),
      ).rejects.toMatchObject({ code: '23505' });
      await expect(
        repository.insert(user({ auth0Id: original.auth0Id })),
      ).rejects.toMatchObject({ code: '23505' });
      await expect(
        repository.insert(user({ roleId: 2_000_000_000 })),
      ).rejects.toMatchObject({ code: '23503' });
      await expect(
        repository.insert(user({ phone: '0944123456' })),
      ).rejects.toMatchObject({ code: '23514' });
      await expect(
        repository.insert(user({ firstName: '  ' })),
      ).rejects.toMatchObject({ code: '23514' });
      await expect(
        db.getRepository(RoleEntity).delete(roleId),
      ).rejects.toMatchObject({
        code: expect.stringMatching(/^(23001|23503)$/),
      });

      const grants = db.getRepository(RolePermissionEntity);
      const grant = await grants.findOneByOrFail({ roleId });
      await expect(
        grants.insert({
          roleId,
          permissionId: grant.permissionId,
          scope: grant.scope,
        }),
      ).rejects.toMatchObject({ code: '23505' });
      await expect(
        grants.insert({
          roleId,
          permissionId: 2_000_000_000,
          scope: PermissionScope.OWN,
        }),
      ).rejects.toMatchObject({ code: '23503' });
    });

    it('allows one concurrent duplicate insert and rolls back a failed transaction', async () => {
      const repository = db.getRepository(UserEntity);
      const phone = user().phone;
      const results = await Promise.allSettled([
        repository.insert(user({ phone })),
        repository.insert(user({ phone })),
      ]);
      expect(
        results.filter((result) => result.status === 'fulfilled'),
      ).toHaveLength(1);
      expect(
        results.find((result) => result.status === 'rejected'),
      ).toMatchObject({
        reason: { code: '23505' },
      });
      const first = user();
      await expect(
        db.transaction(async (manager) => {
          await manager.insert(UserEntity, first);
          await manager.insert(UserEntity, user({ phone }));
        }),
      ).rejects.toMatchObject({ code: '23505' });
      expect(await repository.countBy({ auth0Id: first.auth0Id })).toBe(0);
      expect(await repository.countBy({ phone })).toBe(1);
    });

    it('expands audit on a fresh install with nullable metadata and bounded checks', async () => {
      const columns = await db.query(`
        SELECT column_name, data_type, character_maximum_length, is_nullable, column_default
        FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'audit_logs'
          AND column_name IN ('actor_ref', 'event_category', 'event_version',
                             'operation_id', 'reason_code', 'purpose_code')
        ORDER BY column_name
      `);
      expect(columns).toEqual(
        [
          ['actor_ref', 'character varying', 200],
          ['event_category', 'character varying', 16],
          ['event_version', 'smallint', null],
          ['operation_id', 'uuid', null],
          ['purpose_code', 'character varying', 50],
          ['reason_code', 'character varying', 50],
        ].map(([column_name, data_type, character_maximum_length]) => ({
          column_name,
          data_type,
          character_maximum_length,
          is_nullable: 'YES',
          column_default: null,
        })),
      );
      expect(
        await db.query(`
        SELECT e.enumlabel AS value
        FROM pg_enum e
        JOIN pg_type t ON t.oid = e.enumtypid
        JOIN pg_namespace n ON n.oid = t.typnamespace
        WHERE n.nspname = 'public' AND t.typname = 'workflow_actor_type_enum'
        ORDER BY e.enumsortorder
      `),
      ).toEqual(
        ['USER', 'SYSTEM', 'WORKER', 'BOOTSTRAP'].map((value) => ({ value })),
      );

      const checks = await db.query(`
        SELECT conname FROM pg_catalog.pg_constraint
        WHERE conrelid = 'public.audit_logs'::regclass AND contype = 'c'
        ORDER BY conname
      `);
      expect(checks).toEqual([
        { conname: 'CHK_audit_logs_event_category' },
        { conname: 'CHK_audit_logs_event_version' },
      ]);
    });

    it('enforces both new foreign keys and the actor-independent durable proof constraint', async () => {
      const proofId = randomUUID();
      const missingUserId = randomUUID();
      const service = new IdempotencyService();
      const first = service.identify(
        'auth0|one',
        'customer.provision',
        'same-key',
        ['test'],
      );
      const second = service.identify(
        'auth0|two',
        'customer.provision',
        'same-key',
        ['test'],
      );
      const results = await Promise.allSettled(
        [first, second].map((input) =>
          db.transaction(async (manager) => {
            const record = await service.begin(manager, input);
            await service.recordProofConsumption(manager, proofId);
            return record.id;
          }),
        ),
      );
      expect(
        results.filter(({ status }) => status === 'fulfilled'),
      ).toHaveLength(1);
      expect(results.find(({ status }) => status === 'rejected')).toMatchObject(
        {
          reason: { code: 'PHONE_VERIFICATION_ALREADY_USED' },
        },
      );
      expect(
        await db.getRepository(IdempotencyKeyEntity).countBy({
          scope: 'internal.otp.registration.consume',
        }),
      ).toBe(1);

      await expect(
        db.getRepository(IdempotencyKeyEntity).insert({
          ...first,
          requestKey: 'orphan',
          userId: missingUserId,
          expiresAt: new Date(),
        }),
      ).rejects.toMatchObject({
        code: '23503',
        constraint: 'FK_idempotency_user',
      });
      await expect(
        db.getRepository(AuditLogEntity).insert({
          actorId: missingUserId,
          actorType: WorkflowActorType.USER,
          entityType: 'user',
          action: 'USER_CREATED',
          eventCategory: 'SECURITY',
          eventVersion: 1,
          requestId: randomUUID(),
        }),
      ).rejects.toMatchObject({ code: '23503', constraint: 'FK_audit_actor' });
    });

    it('expires replay snapshots without expiring internal proof markers', async () => {
      const account = user();
      const repository = db.getRepository(UserEntity);
      await repository.insert(account);
      const { id } = await repository.findOneByOrFail({
        auth0Id: account.auth0Id,
      });
      const service = new IdempotencyService();
      const request = service.identify(
        'auth0|ttl',
        'customer.provision',
        'ttl-key',
        ['original'],
      );
      const original = await db.transaction(async (manager) => {
        const attempt = await service.begin(manager, request);
        await service.recordProofConsumption(manager, randomUUID());
        await service.complete(manager, attempt.id, id, 201, { id });
        return attempt.id;
      });

      await db.transaction(async (manager) => {
        const record = await service.begin(manager, request);
        expect(service.response(record)).toEqual({ status: 201, body: { id } });
      });
      await db
        .getRepository(IdempotencyKeyEntity)
        .update(original, { expiresAt: new Date(0) });
      const revised = service.identify(
        'auth0|ttl',
        'customer.provision',
        'ttl-key',
        ['revised'],
      );

      await db.transaction(async (manager) => {
        const record = await service.begin(manager, revised);
        service.assertMatchingRequest(record, revised);
        expect(record.id).not.toBe(original);
        expect(service.response(record)).toBeNull();
        await service.complete(manager, record.id, id, 201, { id });
      });
      const [proofs]: { indefinite: boolean }[] = await db.query(
        "SELECT bool_and(expires_at = 'infinity'::timestamptz) AS indefinite FROM idempotency_keys WHERE scope = $1",
        ['internal.otp.registration.consume'],
      );
      expect(proofs.indefinite).toBe(true);
    });

    it('cleans only bounded expired public responses and preserves security evidence', async () => {
      const service = new IdempotencyService();
      const repo = db.getRepository(IdempotencyKeyEntity);
      const {
        identifiers: [account],
      } = await db.getRepository(UserEntity).insert(user());
      const subject = 'auth0|cleanup';
      const proofId = randomUUID();
      const requests = await db.transaction(async (manager) => {
        const expired = await service.begin(
          manager,
          service.identify(subject, 'account.phone.change', 'expired', []),
        );
        const expiredSecond = await service.begin(
          manager,
          service.identify(subject, 'customer.provision', 'expired-2', []),
        );
        const live = await service.begin(
          manager,
          service.identify(subject, 'account.phone.change', 'live', []),
        );
        const pending = await service.begin(
          manager,
          service.identify(subject, 'customer.provision', 'pending', []),
        );
        const unrelated = await service.begin(
          manager,
          service.identify(subject, 'other.operation', 'expired', []),
        );
        await service.recordProofConsumption(manager, proofId);
        for (const row of [expired, expiredSecond, live, unrelated]) {
          await service.complete(manager, row.id, String(account.id), 200, {
            status: 'updated',
          });
        }
        for (const row of [expired, expiredSecond, pending, unrelated]) {
          await manager.update(IdempotencyKeyEntity, row.id, {
            expiresAt: new Date(0),
          });
        }
        await new AuditService().append(manager, {
          ...userAuditContext(
            account.id,
            AuditCorrelation.fromResponse({ getHeader: () => randomUUID() }),
          ),
          eventCategory: 'SECURITY',
          entityId: String(account.id),
          action: 'USER_EMAIL_UPDATED',
          entityType: 'user',
          afterValue: { changedFields: ['email'], recoveryProtectionHours: 24 },
        });
        return { expired, expiredSecond, live, pending, unrelated };
      });
      expect(
        await service.findCommitted(
          db.manager,
          service.identify(subject, 'account.phone.change', 'expired', []),
          requests.expired.id,
          [proofId],
        ),
      ).toBeNull();
      await expect(
        service.cleanupExpiredRequests(db.manager, 0),
      ).rejects.toThrow(RangeError);
      await db.transaction(async (manager) => {
        await manager.query(
          'SELECT id FROM idempotency_keys WHERE id = $1 FOR UPDATE',
          [requests.expired.id],
        );
        const workers = await Promise.all([
          service.cleanupExpiredRequests(db.manager, 1),
          service.cleanupExpiredRequests(db.manager, 1),
        ]);
        expect(workers.sort((a, b) => a - b)).toEqual([0, 1]);
        expect(await repo.existsBy({ id: requests.expired.id })).toBe(true);
      });
      expect(await service.cleanupExpiredRequests(db.manager, 1)).toBe(1);
      expect(await service.cleanupExpiredRequests(db.manager, 10)).toBe(0);
      for (const row of [requests.expired, requests.expiredSecond]) {
        expect(await repo.existsBy({ id: row.id })).toBe(false);
      }
      for (const row of [requests.live, requests.pending, requests.unrelated]) {
        expect(await repo.existsBy({ id: row.id })).toBe(true);
      }
      expect(
        await db.getRepository(AuditLogEntity).existsBy({
          entityId: String(account.id),
          action: 'USER_EMAIL_UPDATED',
        }),
      ).toBe(true);
      await expect(
        db.transaction((manager) =>
          service.recordProofConsumption(manager, proofId),
        ),
      ).rejects.toMatchObject({ code: 'PHONE_VERIFICATION_ALREADY_USED' });
    });

    it('runs customer draft commands atomically with real audit, RBAC, idempotency and reference protection', async () => {
      await db.transaction(seedServices);
      const account = await db.getRepository(UserEntity).save(user());
      const other = await db.getRepository(UserEntity).save(user());
      const audit = new AuditService();
      const roles = new RolesService(
        db.getRepository(RoleEntity),
        db.getRepository(RolePermissionEntity),
      );
      const catalog = new OrdersCatalogAdapter(new CatalogReader(db.manager));
      const idem = new IdempotencyService();
      const noAddress = () => {
        throw new Error('This test does not select addresses');
      };
      const orders = new OrdersService(
        db,
        new UsersService(db.getRepository(UserEntity), audit),
        roles,
        catalog,
        {
          resolveOwnedCoveredAddress: noAddress,
          projectDraftAddressSnapshot: noAddress,
        },
        new OrdersDraftDeletionAdapter(),
        new OrdersAuditAdapter(audit),
        idem,
      );
      const asIdentity = (entity: UserEntity) => ({
        auth0Id: entity.auth0Id,
        clientId: 'test',
        issuedAt: 1,
        expiresAt: 2,
        tokenBinding: 'a'.repeat(64),
      });
      const identity = asIdentity(account);
      const otherIdentity = asIdentity(other);
      const service = await db
        .getRepository(Service)
        .findOneByOrFail({ slug: 'box-rental' });
      await db.getRepository(Service).update(service.id, { isActive: true });
      const req = () => randomUUID();
      const keys = {
        create: req(),
        update: req(),
        restart: req(),
        delete: req(),
        fail: req(),
      };
      const auditCount = () =>
        db
          .getRepository(AuditLogEntity)
          .countBy({ actorId: account.id, entityType: 'order' });

      try {
        await expect(
          orders.createDraft(
            identity,
            { serviceId: service.id },
            req(),
            undefined,
          ),
        ).rejects.toMatchObject({ code: 'INVALID_IDEMPOTENCY_KEY' });
        const [first, replay] = await Promise.all([
          orders.createDraft(
            identity,
            { serviceId: service.id },
            req(),
            keys.create,
          ),
          orders.createDraft(
            identity,
            { serviceId: service.id },
            req(),
            keys.create,
          ),
        ]);
        expect(first.created).toBe(true);
        expect(replay).toEqual(first);
        const id = first.order.id;
        expect(await auditCount()).toBe(1);
        await expect(
          orders.createDraft(
            identity,
            { serviceId: service.id + 1 },
            req(),
            keys.create,
          ),
        ).rejects.toMatchObject({ code: 'IDEMPOTENCY_KEY_CONFLICT' });
        expect(
          await orders.createDraft(
            identity,
            { serviceId: service.id },
            req(),
            req(),
          ),
        ).toMatchObject({ created: false, order: first.order });
        await expect(
          orders.getDraftDetails(otherIdentity, id),
        ).rejects.toMatchObject({ code: 'ORDER_NOT_FOUND' });
        await expect(
          orders.deleteDraft(
            otherIdentity,
            id,
            { expectedVersion: 1 },
            req(),
            keys.delete,
          ),
        ).rejects.toMatchObject({ code: 'ORDER_NOT_FOUND' });

        const patch = {
          expectedVersion: 1,
          boxQuantity: 4,
          customerNotes: 'test private note',
        };
        const updated = await orders.updateDraft(
          identity,
          id,
          patch,
          req(),
          keys.update,
        );
        expect(updated.order.version).toBe(2);
        await expect(
          orders.updateDraft(
            identity,
            id,
            {
              customerNotes: 'test private note',
              boxQuantity: 4,
              expectedVersion: 1,
            },
            req(),
            keys.update,
          ),
        ).resolves.toEqual(updated);
        await expect(
          orders.updateDraft(
            identity,
            id,
            { ...patch, boxQuantity: 5 },
            req(),
            keys.update,
          ),
        ).rejects.toMatchObject({ code: 'IDEMPOTENCY_KEY_CONFLICT' });
        // Simulate a persistence failure in the shared audit sink, not just a mocked transaction.
        const badRequest = req();
        await db.query(`CREATE FUNCTION test_reject_order_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.request_id = '${badRequest}' THEN RAISE EXCEPTION 'test audit rejection'; END IF; RETURN NEW; END $$;
          CREATE TRIGGER test_reject_order_audit BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION test_reject_order_audit();`);
        try {
          await expect(
            orders.updateDraft(
              identity,
              id,
              { expectedVersion: 2, boxQuantity: 8 },
              badRequest,
              keys.fail,
            ),
          ).rejects.toThrow('test audit rejection');
          expect(
            (await db.getRepository(OrderEntity).findOneByOrFail({ id }))
              .version,
          ).toBe(2);
          expect(
            (
              await db
                .getRepository(OrderBoxDetailsEntity)
                .findOneByOrFail({ orderId: id })
            ).quantity,
          ).toBe(4);
          const failed = idem.identify(
            identity.auth0Id,
            'orders.draft.update',
            keys.fail,
            [],
          );
          expect(
            await db.getRepository(IdempotencyKeyEntity).existsBy({
              actorKey: failed.actorKey,
              scope: failed.scope,
              requestKey: failed.requestKey,
            }),
          ).toBe(false);
        } finally {
          await db.query(
            'DROP TRIGGER test_reject_order_audit ON audit_logs; DROP FUNCTION test_reject_order_audit();',
          );
        }

        // Use a separate draft because a real issued quote cannot be removed
        // to make the protected draft disposable again.
        const { order: protectedDraft } = await orders.createDraft(
          otherIdentity,
          { serviceId: service.id },
          req(),
          req(),
        );
        await db.transaction(async (manager) => {
          const quoteId = randomUUID();
          const amount = '100.0000';
          await manager.insert(QuoteEntity, {
            id: quoteId,
            orderId: protectedDraft.id,
            quoteNo: 1,
            serviceId: service.id,
            baseOrderVersion: protectedDraft.version,
            quoteType: QuoteType.FINAL,
            requestSnapshot: { schema_version: 1 },
            requestHash: 'a'.repeat(64),
            componentsSnapshot: { schema_version: 1 },
            pricingEngineVersion: 'reference-protection-fixture',
            currencyCode: 'SYP',
            subtotal: amount,
            surchargeTotal: '0',
            discountTotal: '0',
            taxTotal: '0',
            serviceTotal: amount,
            depositTotal: '0',
            grandTotal: amount,
            expiresAt: new Date('2099-01-01T00:00:00Z'),
          });
          await manager.insert(QuoteLineEntity, {
            quoteId,
            lineNo: 1,
            lineType: QuoteLineType.BASE,
            sourceType: QuoteLineSource.CODE,
            descriptionSnapshot: 'Reference protection fixture',
            lineTotal: amount,
            calculationSnapshot: { schema_version: 1 },
          });
        });
        await expect(
          orders.deleteDraft(
            otherIdentity,
            protectedDraft.id,
            { expectedVersion: protectedDraft.version },
            req(),
            req(),
          ),
        ).rejects.toMatchObject({ code: 'DRAFT_HAS_PROTECTED_REFERENCES' });
        expect(
          await db
            .getRepository(OrderEntity)
            .existsBy({ id: protectedDraft.id }),
        ).toBe(true);
        expect(
          await db
            .getRepository(QuoteEntity)
            .existsBy({ orderId: protectedDraft.id }),
        ).toBe(true);
        expect(await auditCount()).toBe(2);
        const replacement = await orders.restartDraft(
          identity,
          id,
          { expectedVersion: 2 },
          req(),
          keys.restart,
        );
        expect(replacement.id).not.toBe(id);
        await expect(
          orders.restartDraft(
            identity,
            id,
            { expectedVersion: 2 },
            req(),
            keys.restart,
          ),
        ).resolves.toEqual(replacement);
        await orders.deleteDraft(
          identity,
          replacement.id,
          { expectedVersion: 1 },
          req(),
          keys.delete,
        );
        await expect(
          orders.deleteDraft(
            identity,
            replacement.id,
            { expectedVersion: 1 },
            req(),
            keys.delete,
          ),
        ).resolves.toBeUndefined();
        expect(
          await db
            .getRepository(OrderEntity)
            .countBy({ customerId: account.id }),
        ).toBe(0);
        expect(await auditCount()).toBe(4);
        const storedAudits = await db
          .getRepository(AuditLogEntity)
          .findBy({ actorId: account.id, entityType: 'order' });
        expect(JSON.stringify(storedAudits)).not.toContain('test private note');
        const storedKeys = await db
          .getRepository(IdempotencyKeyEntity)
          .findBy({ userId: account.id });
        expect(
          storedKeys
            .map((row) => row.responseStatus)
            .sort((a, b) => (a ?? Infinity) - (b ?? Infinity)),
        ).toEqual([200, 200, 201, 201, 204]);
        expect(JSON.stringify(storedKeys)).not.toContain('test private note');
        // Verify new scopes participate in the existing bounded cleanup.
        const expired = storedKeys.find(
          (row) => row.scope === 'orders.draft.delete',
        )!;
        await db
          .getRepository(IdempotencyKeyEntity)
          .update(expired.id, { expiresAt: new Date(0) });
        expect(await idem.cleanupExpiredRequests(db.manager, 10)).toBe(1);
        expect(
          await db
            .getRepository(IdempotencyKeyEntity)
            .existsBy({ id: expired.id }),
        ).toBe(false);
      } finally {
        await db
          .getRepository(Service)
          .update(service.id, { isActive: service.isActive });
      }
    });
  },
);
