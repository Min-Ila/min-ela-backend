import 'reflect-metadata';
import { DataSource } from 'typeorm';

import { AuditLogEntity } from '../../src/audit/audit-log.entity.js';
import { databaseConfig } from '../../src/database/database.config.js';
import { CreateRbacTables1796043094837 } from '../../src/database/migrations/1796043094837-CreateRbacTables.js';
import { SeedRoles1796044423932 } from '../../src/database/migrations/1796044423932-SeedRoles.js';
import { SeedPermissions1796052802842 } from '../../src/database/migrations/1796052802842-SeedPermissions.js';
import { CreateUsersTable1796071285071 } from '../../src/database/migrations/1796071285071-CreateUsersTable.js';
import { CreateIdempotencyKeys1796071285072 } from '../../src/database/migrations/1796071285072-CreateIdempotencyKeys.js';
import { CreateAuditLogs1796071285073 } from '../../src/database/migrations/1796071285073-CreateAuditLogs.js';
import { IdempotencyKeyEntity } from '../../src/idempotency/idempotency-key.entity.js';
import { PermissionEntity } from '../../src/permissions/permission.entity.js';
import { RoleEntity } from '../../src/roles/role.entity.js';
import { RolePermissionEntity } from '../../src/roles/role-permission.entity.js';
import { UserEntity } from '../../src/users/user.entity.js';

export const migrations = [
  CreateRbacTables1796043094837,
  SeedRoles1796044423932,
  SeedPermissions1796052802842,
  CreateUsersTable1796071285071,
  CreateIdempotencyKeys1796071285072,
  CreateAuditLogs1796071285073,
];

export async function migrateTestDatabase(
  database: 'min_ela_test' | 'min_ela_iam_test',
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
    ],
    migrations,
    synchronize: false,
    migrationsRun: false,
    installExtensions: false,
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
    const applied = (await db.runMigrations()).map(({ name }) => name);
    return { db, applied };
  } catch (error) {
    if (db.isInitialized) await db.destroy();
    throw error;
  }
}
