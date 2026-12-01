import "reflect-metadata";
import "dotenv/config";

import { DataSource } from "typeorm";

import { validateDatabaseEnv } from "../config/env.validation.js";
import { databaseConfig } from "./database.config.js";

const env = validateDatabaseEnv(process.env);

export default new DataSource(databaseConfig(env));
