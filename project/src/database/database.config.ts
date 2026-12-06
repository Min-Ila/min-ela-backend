import type { DataSourceOptions } from 'typeorm';
import { dirname, join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DatabaseEnvironment } from '../config/env.validation.js';

const filename = fileURLToPath(import.meta.url);
const currentDir = dirname(filename);
const extension = extname(filename);

export function databaseConfig(
  env: DatabaseEnvironment,
): Extract<DataSourceOptions, { type: 'postgres' }> {
  return {
    type: 'postgres',

    host: env.DB_HOST,
    port: env.DB_PORT,
    username: env.DB_USERNAME,
    password: env.DB_PASSWORD,
    database: env.DB_DATABASE,
    ssl: env.DB_TLS
      ? { rejectUnauthorized: true, ca: env.DB_TLS_CA_PEM }
      : false,

    entities: [join(currentDir, '..', '**', `*.entity${extension}`)],

    migrations: [join(currentDir, 'migrations', `*${extension}`)],

    migrationsTableName: 'migrations',

    synchronize: false,
    migrationsRun: false,
    // Match the migration's built-in gen_random_uuid() default without DDL on connect.
    uuidExtension: 'pgcrypto',
    installExtensions: false,
    // Query errors can include SQL and submitted parameters in TypeORM logs.
    logging: false,
    connectTimeoutMS: 5000,
  };
}
