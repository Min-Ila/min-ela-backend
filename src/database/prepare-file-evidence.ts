import { type DataSource, MigrationExecutor } from 'typeorm';
import { AuditService } from '../audit/audit.service.js';
import { FileEntity } from '../modules/files/entities/file.entity.js';
import { FileStatus } from '../modules/files/enums/file-status.enum.js';
import { remediateLegacyReady } from '../modules/files/services/legacy-file-evidence.js';
import { migrationIdentity } from './migration-identity.js';
import { ExpandFileEvidence1796219017814 } from './migrations/1796219017814-ExpandFileEvidence.js';
import { EnforceTrustedFileEvidence1796219017815 } from './migrations/1796219017815-EnforceTrustedFileEvidence.js';

/**
 * Run during a maintenance window with File and Catalog writers stopped.
 * Stage M05 if needed, quarantine legacy rows, then let TypeORM record M06.
 */
export async function prepareFileEvidence(
  db: DataSource,
  audit = new AuditService(),
) {
  const runner = db.createQueryRunner();
  await runner.connect();
  try {
    await runner.startTransaction();
    await runner.query("SET LOCAL lock_timeout = '5s'");
    await runner.query('LOCK TABLE migrations IN EXCLUSIVE MODE');
    const executor = new MigrationExecutor(db, runner);
    const known = new Map(
      db.migrations
        .map(migrationIdentity)
        .map(({ name, timestamp }) => [name, timestamp]),
    );
    const applied = await executor.getExecutedMigrations();
    if (
      applied.some(({ name, timestamp }) => known.get(name) !== timestamp) ||
      new Set(applied.map(({ name }) => name)).size !== applied.length
    )
      throw new Error('Unrecognized migration history');

    const pending = await executor.getPendingMigrations();
    if (pending.some(({ timestamp }) => timestamp < 1796219017814))
      throw new Error(
        'Apply the migrations preceding File evidence expansion first',
      );
    const expand = pending.find(
      ({ name }) => name === ExpandFileEvidence1796219017814.name,
    );
    const enforce = pending.find(
      ({ name }) => name === EnforceTrustedFileEvidence1796219017815.name,
    );
    if (
      !known.has(EnforceTrustedFileEvidence1796219017815.name) ||
      (expand && !enforce)
    )
      throw new Error('Incomplete File evidence migration history');
    if (!enforce) {
      const [{ validated }]: { validated: number }[] = await runner.query(
        `SELECT count(*)::int AS validated FROM pg_constraint
          WHERE conrelid = 'files'::regclass
            AND convalidated
            AND conname IN ('chk_files_original_metadata', 'chk_files_provider_evidence',
                            'chk_files_deletion', 'chk_files_reconciliation')`,
      );
      if (validated !== 4)
        throw new Error('Unverified File evidence constraints');
      await runner.commitTransaction();
      return {
        alreadyEnforced: true,
        quarantined: 0,
        serviceReferences: 0,
        packageReferences: 0,
      };
    }

    await runner.query(
      'LOCK TABLE files, services, packages IN SHARE ROW EXCLUSIVE MODE',
    );
    if (expand) await executor.executeMigration(expand);
    const [{ now }]: { now: Date }[] = await runner.query(
      'SELECT clock_timestamp() AS now',
    );
    const files = await runner.manager.findBy(FileEntity, {
      status: FileStatus.READY,
    });
    const quarantined: string[] = [];
    for (const file of files) {
      const current = await remediateLegacyReady(
        runner.manager,
        audit,
        file,
        now,
      );
      if (current.status === FileStatus.PENDING) quarantined.push(file.id);
    }
    const [references]: {
      serviceReferences: number;
      packageReferences: number;
    }[] = await runner.query(
      `SELECT
           (SELECT count(*)::int FROM services WHERE image_file_id = ANY($1::uuid[])) AS "serviceReferences",
           (SELECT count(*)::int FROM packages WHERE image_file_id = ANY($1::uuid[])) AS "packageReferences"`,
      [quarantined],
    );
    // Validate the existing strict migration and record it in the same transaction.
    await executor.executeMigration(enforce);
    await runner.commitTransaction();
    return {
      alreadyEnforced: false,
      quarantined: quarantined.length,
      ...references,
    };
  } catch (error) {
    if (runner.isTransactionActive) await runner.rollbackTransaction();
    throw error;
  } finally {
    await runner.release();
  }
}
