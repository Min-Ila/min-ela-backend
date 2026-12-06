import { createPublicKey } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import process from 'node:process';
import { ConfigModule } from '@nestjs/config';
import { Global, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { z } from 'zod';
import { AuditModule } from '../audit/audit.module.js';
import { ProviderOperationsModule } from '../auth/provider-operations/provider-operations.module.js';
import { StaffSecurityRecordsModule } from '../auth/staff-security/staff-security-records.module.js';
import { validateEnv } from '../config/env.validation.js';
import { DatabaseModule } from '../database/database.module.js';
import { IdempotencyModule } from '../idempotency/idempotency.module.js';
import { InventoryModule } from '../inventory/inventory.module.js';
import {
  ADMIN_RECOVERY_RELEASE,
  productionAdminRelease,
  productionRecoveryRehearsed,
} from './admin-release.js';
import {
  ADMIN_RECOVERY_AUTHORITY,
  AdminRecovery,
} from './admin-recovery.service.js';
import { SignedAdminRecoveryAuthority } from './signed-admin-recovery-authority.js';

const issuerSchema = z.strictObject({
  issuer: z.string().min(1),
  publicKeyPem: z.string().min(1).max(8192),
});
const operators = issuerSchema.extend({
  operators: z.array(z.string().min(1)).min(1),
});
const policy = z.strictObject({
  approvals: operators,
  executors: operators,
  identityReproof: issuerSchema,
});

async function loadAuthority() {
  const path = process.env.ADMIN_RECOVERY_TRUST_FILE;
  if (!path) throw new Error('Recovery trust policy is unavailable');
  const parsed = policy.parse(JSON.parse(await readFile(path, 'utf8')));
  const publicKey = ({
    issuer,
    publicKeyPem,
  }: z.infer<typeof issuerSchema>) => ({
    issuer,
    key: createPublicKey(publicKeyPem),
  });
  return new SignedAdminRecoveryAuthority(
    { ...publicKey(parsed.approvals), operators: parsed.approvals.operators },
    { ...publicKey(parsed.executors), operators: parsed.executors.operators },
    publicKey(parsed.identityReproof),
  );
}

@Global()
@Module({
  providers: [
    { provide: ADMIN_RECOVERY_RELEASE, useValue: true },
    { provide: ADMIN_RECOVERY_AUTHORITY, useFactory: loadAuthority },
  ],
  exports: [ADMIN_RECOVERY_RELEASE, ADMIN_RECOVERY_AUTHORITY],
})
class RecoveryOperationalAuthority {}

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      skipProcessEnv: true,
      validate: validateEnv,
    }),
    DatabaseModule,
    AuditModule,
    IdempotencyModule,
    InventoryModule,
    StaffSecurityRecordsModule,
    ProviderOperationsModule,
    RecoveryOperationalAuthority,
  ],
  providers: [AdminRecovery],
})
class RecoveryOperationalModule {}

export async function runOperationalRecovery() {
  // This guard also protects callers invoking the operational module directly.
  if (!productionAdminRelease.R0 || !productionRecoveryRehearsed)
    throw new Error('Emergency Admin recovery is disabled');

  if (process.stdin.isTTY) throw new Error('Recovery requires protected input');
  const input: Buffer[] = [];
  let bytes = 0;
  try {
    for await (const raw of process.stdin) {
      const chunk = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
      input.push(chunk);
      bytes += chunk.length;
      if (bytes > 52 * 1024) throw new Error('Recovery input is too large');
    }
    const joined = Buffer.concat(input, bytes);
    try {
      const value: unknown = JSON.parse(joined.toString('utf8'));
      const app = await NestFactory.createApplicationContext(
        RecoveryOperationalModule,
        {
          logger: false,
          abortOnError: false,
        },
      );
      try {
        return await app.get(AdminRecovery).execute(value);
      } finally {
        await app.close();
      }
    } finally {
      joined.fill(0);
    }
  } finally {
    for (const chunk of input) chunk.fill(0);
  }
}
