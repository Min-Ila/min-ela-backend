import type { DataSourceOptions } from "typeorm";
import { dirname, join, extname } from "node:path";
import { fileURLToPath } from "node:url";
import type { DatabaseEnvironment } from "../config/env.validation.js";
const filename = fileURLToPath(import.meta.url);
const currentDir = dirname(filename);
const extension = extname(filename);

export function databaseConfig(env: DatabaseEnvironment): DataSourceOptions {
  return {
    type: "postgres",

    host: env.DB_HOST,
    port: env.DB_PORT,
    username: env.DB_USERNAME,
    password: env.DB_PASSWORD,
    database: env.DB_DATABASE,

    entities: [join(currentDir, "..", "**", `*.entity${extension}`)],

    migrations: [join(currentDir, "migrations", `*${extension}`)],

    migrationsTableName: "migrations",

    synchronize: false,
    migrationsRun: false,
    logging: ["error"],
  };
}
