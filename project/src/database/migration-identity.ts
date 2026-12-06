import type { MigrationInterface } from 'typeorm';

export function migrationIdentity(migration: MigrationInterface) {
  const name = migration.name ?? migration.constructor.name;
  return { name, timestamp: Number(name.slice(-13)) };
}
