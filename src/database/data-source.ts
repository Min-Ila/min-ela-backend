import 'reflect-metadata';
import 'dotenv/config';

import { DataSource } from 'typeorm';

import { validateEnv } from '../config/env.validation.js';
import { databaseConfig } from './database.config.js';

const env = validateEnv(process.env);

export default new DataSource(databaseConfig(env));
