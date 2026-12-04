import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { glob, readdir } from 'node:fs/promises';
import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DataSource } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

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
import { seedServices } from '../../../src/database/seeds/services.seed.js';
import { IdempotencyKeyEntity } from '../../../src/idempotency/idempotency-key.entity.js';
import { IdempotencyService } from '../../../src/idempotency/idempotency.service.js';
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
      migrated = (await db.runMigrations()).map(({ name }) => name);
      roleId = (
        await db
          .getRepository(RoleEntity)
          .findOneByOrFail({ code: RoleCode.CUSTOMER })
      ).id;
    });

    afterAll(async () => {
      if (db?.isInitialized) await db.destroy();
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
      expect(migrations).toHaveLength(31);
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
        'packages',
        'permissions',
        'role_permissions',
        'roles',
        'service_components',
        'services',
        'staff_onboardings',
        'staff_profiles',
        'users',
        'warehouses',
      ]);

      const roles = await db.getRepository(RoleEntity).find();
      expect(roles.map(({ code }) => code).sort()).toEqual(
        Object.values(RoleCode).sort(),
      );
      const permissions = await db.getRepository(PermissionEntity).find();
      expect(permissions).toHaveLength(158);
      const catalog = ({ code, name }: { code: string; name: string }) =>
        `${code}:${name}`;
      expect(permissions.map(catalog).sort()).toEqual(
        Object.values(PermissionRegistry).map(catalog).sort(),
      );

      const grants = await db.getRepository(RolePermissionEntity).find({
        relations: { role: true, permission: true },
      });
      expect(grants).toHaveLength(196);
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
      expect(await service.cleanupExpiredRequests(db.manager, 1)).toBe(1);
      expect(await service.cleanupExpiredRequests(db.manager, 10)).toBe(1);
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
  },
);
