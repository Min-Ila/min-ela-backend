import 'reflect-metadata';
import { readFileSync } from 'node:fs';
import type { DynamicModule, Type } from '@nestjs/common';
import {
  METHOD_METADATA,
  MODULE_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants.js';
import { APP_GUARD } from '@nestjs/core';
import { DataSource, getMetadataArgsStorage } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';

import { AdminModule } from '../../../project/src/admin/admin.module.js';
import { AppModule } from '../../../project/src/app.module.js';
import { AdminAuditModule } from '../../../project/src/audit/admin-audit.module.js';
import { AuditModule } from '../../../project/src/audit/audit.module.js';
import { AccessGuard } from '../../../project/src/auth/access.guard.js';
import { AuthModule } from '../../../project/src/auth/auth.module.js';
import { GeographyModule } from '../../../project/src/geography/geography.module.js';
import { StaffSessionRevalidator } from '../../../project/src/auth/staff-session-revalidator.js';
import { CustomerModule } from '../../../project/src/customer/customer.module.js';
import {
  CATALOG_IMAGE_AUDIT,
  CatalogAuditAdapter,
} from '../../../project/src/catalog/catalog-audit.adapter.js';
import { CatalogModule } from '../../../project/src/catalog/catalog.module.js';
import { PermissionsController } from '../../../project/src/permissions/permissions.controller.js';
import { PermissionsModule } from '../../../project/src/permissions/permissions.module.js';
import { RolesController } from '../../../project/src/roles/roles.controller.js';
import { RolesModule } from '../../../project/src/roles/roles.module.js';
import {
  StaffIamModule,
  StaffInvitationsHttpModule,
} from '../../../project/src/staff-onboarding/staff-iam.module.js';
import { migrations } from '../../support/postgres.js';

// AppModule calls ConfigModule.forRoot during import. Skip environment loading
// and validation while inspecting the real AppModule decorator metadata.
vi.mock(import('@nestjs/config'), async (importOriginal) => {
  const config = await importOriginal();

  return {
    ...config,
    ConfigModule: class extends config.ConfigModule {
      static override async forRoot() {
        return { module: this };
      }
    },
  };
});

type ModuleImport = Type | DynamicModule | Promise<DynamicModule>;

it('prepares sixteen ceremony operations and four invitation operations outside production registration', async () => {
  const ceremony: Type[] = Reflect.getOwnMetadata(
    MODULE_METADATA.CONTROLLERS,
    StaffIamModule,
  );
  const invitations: Type[] = Reflect.getOwnMetadata(
    MODULE_METADATA.CONTROLLERS,
    StaffInvitationsHttpModule,
  );
  expect(countOperations(ceremony)).toEqual({ all: 16, admin: 0 });
  expect(countOperations(invitations)).toEqual({ all: 4, admin: 4 });
  const mounted = await collectControllers(AppModule);
  for (const controller of [...ceremony, ...invitations])
    expect(mounted.has(controller)).toBe(false);
});

async function collectControllers(root: Type): Promise<Set<Type>> {
  const checked = new Set<Type | DynamicModule>();
  const controllers = new Set<Type>();

  async function visit(entry: ModuleImport): Promise<void> {
    const current = await entry;
    if (checked.has(current)) return;
    checked.add(current);

    const moduleClass =
      typeof current === 'function' ? current : current.module;
    const declared: Type[] =
      Reflect.getOwnMetadata(MODULE_METADATA.CONTROLLERS, moduleClass) ?? [];
    const imports: ModuleImport[] =
      Reflect.getOwnMetadata(MODULE_METADATA.IMPORTS, moduleClass) ?? [];
    const dynamic = typeof current === 'function' ? undefined : current;

    for (const controller of [...declared, ...(dynamic?.controllers ?? [])]) {
      controllers.add(controller);
    }
    for (const imported of [
      ...imports,
      ...((dynamic?.imports as ModuleImport[]) ?? []),
    ]) {
      await visit(imported);
    }
  }

  await visit(root);
  return controllers;
}

function countOperations(controllers: Iterable<Type>) {
  let all = 0;
  let admin = 0;
  for (const controller of controllers) {
    const path: string = Reflect.getOwnMetadata(PATH_METADATA, controller);
    for (const descriptor of Object.values(
      Object.getOwnPropertyDescriptors(controller.prototype),
    )) {
      if (
        typeof descriptor.value === 'function' &&
        Reflect.hasOwnMetadata(METHOD_METADATA, descriptor.value)
      ) {
        all++;
        if (path === 'admin' || path.startsWith('admin/')) admin++;
      }
    }
  }
  return { all, admin };
}

describe('Admin module composition', () => {
  it('declares NestJS module metadata on AdminModule', () => {
    expect(Reflect.hasOwnMetadata(MODULE_METADATA.IMPORTS, AdminModule)).toBe(
      true,
    );
  });

  it('registers AdminModule exactly once in AppModule', () => {
    const imports: unknown[] =
      Reflect.getOwnMetadata(MODULE_METADATA.IMPORTS, AppModule) ?? [];

    expect(imports.filter((entry) => entry === AdminModule)).toHaveLength(1);
  });

  it('declares no controllers', () => {
    expect(
      Reflect.getOwnMetadata(MODULE_METADATA.CONTROLLERS, AdminModule) ?? [],
    ).toEqual([]);
  });

  it('declares no providers', () => {
    expect(
      Reflect.getOwnMetadata(MODULE_METADATA.PROVIDERS, AdminModule) ?? [],
    ).toEqual([]);
  });

  it('composes Audit HTTP and declares no exports', () => {
    expect(
      Reflect.getOwnMetadata(MODULE_METADATA.IMPORTS, AdminModule) ?? [],
    ).toEqual([AdminAuditModule, expect.objectContaining({ controllers: [] })]);
    expect(
      Reflect.getOwnMetadata(MODULE_METADATA.EXPORTS, AdminModule) ?? [],
    ).toEqual([]);
  });

  it('keeps the three RBAC handlers outside the default route inventory', async () => {
    expect(await collectControllers(RolesModule)).toEqual(new Set());
    expect(await collectControllers(PermissionsModule)).toEqual(new Set());

    const controllers = await collectControllers(AppModule);
    expect(controllers.has(RolesController)).toBe(false);
    expect(controllers.has(PermissionsController)).toBe(false);
    expect(countOperations(controllers)).toEqual({ all: 70, admin: 30 });
    expect(countOperations([RolesController, PermissionsController])).toEqual({
      all: 3,
      admin: 3,
    });
  });

  it('keeps Audit infrastructure independent and shares one Staff revalidator via Auth', () => {
    expect(
      Reflect.getOwnMetadata(MODULE_METADATA.IMPORTS, AdminAuditModule),
    ).toEqual([AuditModule, AuthModule, RolesModule]);
    expect(
      Reflect.getOwnMetadata(MODULE_METADATA.IMPORTS, AuditModule) ?? [],
    ).toEqual([]);
    expect(
      Reflect.getOwnMetadata(MODULE_METADATA.PROVIDERS, AuthModule),
    ).toContain(StaffSessionRevalidator);
    expect(
      Reflect.getOwnMetadata(MODULE_METADATA.EXPORTS, AuthModule),
    ).toContain(StaffSessionRevalidator);
    expect(
      Reflect.getOwnMetadata(MODULE_METADATA.IMPORTS, CustomerModule),
    ).toContain(AuthModule);
    expect(
      Reflect.getOwnMetadata(MODULE_METADATA.PROVIDERS, CustomerModule),
    ).not.toContain(StaffSessionRevalidator);
    expect(
      Reflect.getOwnMetadata(MODULE_METADATA.IMPORTS, GeographyModule),
    ).toContain(AuthModule);
    expect(
      Reflect.getOwnMetadata(MODULE_METADATA.PROVIDERS, GeographyModule),
    ).not.toContain(StaffSessionRevalidator);
  });

  it('wires the Catalog adapter to central Audit and reuses the Auth guard and revalidator', () => {
    const imports: unknown[] = Reflect.getOwnMetadata(
      MODULE_METADATA.IMPORTS,
      CatalogModule,
    );
    expect(imports).toEqual(
      expect.arrayContaining([AuditModule, AuthModule, RolesModule]),
    );
    const providers: unknown[] = Reflect.getOwnMetadata(
      MODULE_METADATA.PROVIDERS,
      CatalogModule,
    );
    expect(providers).toContainEqual({
      provide: CATALOG_IMAGE_AUDIT,
      useClass: CatalogAuditAdapter,
    });
    expect(providers).not.toContain(StaffSessionRevalidator);
    const auth: unknown[] = Reflect.getOwnMetadata(
      MODULE_METADATA.PROVIDERS,
      AuthModule,
    );
    expect(
      auth.filter((provider) => provider === StaffSessionRevalidator),
    ).toHaveLength(1);
    expect(
      auth.filter(
        (provider) =>
          typeof provider === 'object' &&
          provider !== null &&
          'provide' in provider &&
          provider.provide === APP_GUARD,
      ),
    ).toEqual([{ provide: APP_GUARD, useClass: AccessGuard }]);
  });

  it('preserves the mapped schema, migration fixture and checked-in API inventory', async () => {
    class MetadataOnlyDataSource extends DataSource {
      async inspect() {
        await this.buildMetadatas();
        return this.entityMetadatas;
      }
    }
    const entities = getMetadataArgsStorage().tables.map(
      ({ target }) => target,
    );
    const db = new MetadataOnlyDataSource({
      type: 'postgres',
      entities,
      migrations,
    });
    const tables = await db.inspect();
    expect(tables).toHaveLength(31);
    expect(tables.flatMap(({ columns }) => columns)).toHaveLength(356);
    for (const [name, columns, foreignKeys] of [
      ['staff_profiles', 5, 2],
      ['staff_onboardings', 25, 4],
      ['auth_account_security', 12, 2],
      ['auth_sessions', 14, 1],
      ['auth_mfa_factors', 12, 2],
      ['identity_provider_operations', 14, 2],
    ] as const) {
      const table = tables.find(({ tableName }) => tableName === name);
      expect(table?.columns).toHaveLength(columns);
      expect(table?.foreignKeys).toHaveLength(foreignKeys);
    }
    expect(
      tables
        .find(({ tableName }) => tableName === 'staff_profiles')
        ?.findColumnWithPropertyName('employeeNo'),
    ).toMatchObject({
      type: 'bigint',
      generationStrategy: 'identity',
      generatedIdentity: 'ALWAYS',
      isPrimary: false,
    });
    const files = tables.find(({ tableName }) => tableName === 'files')!;
    expect(files.columns).toHaveLength(23);
    expect(
      files.indices
        .map(({ name, columns, where }) => ({
          name,
          columns: columns.map(({ databaseName }) => databaseName),
          where,
        }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    ).toEqual([
      {
        name: 'idx_files_reconcile_due',
        columns: ['reconcile_after', 'id'],
        where: `"reconcile_state" = 'DUE'`,
      },
      {
        name: 'idx_files_reconcile_running',
        columns: ['reconcile_lease_expires_at', 'id'],
        where: `"reconcile_state" = 'RUNNING'`,
      },
    ]);
    expect(tables.flatMap(({ foreignKeys }) => foreignKeys)).toHaveLength(53);
    expect(db.migrations).toHaveLength(37);
    const { paths } = JSON.parse(
      readFileSync(new URL('../../../openapi.json', import.meta.url), 'utf8'),
    );
    const methods = [
      'get',
      'post',
      'put',
      'patch',
      'delete',
      'options',
      'head',
      'trace',
    ];
    expect(
      Object.values(paths).flatMap((operations) =>
        Object.keys(operations as object).filter((method) =>
          methods.includes(method),
        ),
      ),
    ).toHaveLength(70);
  });
});
