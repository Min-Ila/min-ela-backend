import type { MigrationInterface, QueryRunner } from 'typeorm';

export class ExpandFileEvidence1796219017814 implements MigrationInterface {
  name = 'ExpandFileEvidence1796219017814';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "files"
        ADD "provider_asset_id" varchar(200),
        ADD "provider_revision" varchar(100),
        ADD "original_verified_at" timestamptz,
        ADD "scan_passed_at" timestamptz,
        ADD "scan_policy_version" varchar(50),
        ADD "reconcile_generation" bigint NOT NULL DEFAULT 1,
        ADD "reconcile_state" varchar(16) NOT NULL DEFAULT 'IDLE',
        ADD "reconcile_attempts" integer NOT NULL DEFAULT 0,
        ADD "reconcile_after" timestamptz,
        ADD "reconcile_lease_token" uuid,
        ADD "reconcile_lease_expires_at" timestamptz,
        ADD "reconcile_outcome_code" varchar(50)
    `);
    await queryRunner.query(`
      CREATE INDEX "idx_files_reconcile_due" ON "files" ("reconcile_after", "id")
      WHERE "reconcile_state" = 'DUE'
    `);
    await queryRunner.query(`
      CREATE INDEX "idx_files_reconcile_running" ON "files" ("reconcile_lease_expires_at", "id")
      WHERE "reconcile_state" = 'RUNNING'
    `);
  }

  public down(): Promise<void> {
    throw new Error('M05 must be retained to preserve File evidence');
  }
}
