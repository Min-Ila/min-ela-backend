import type { MigrationInterface, QueryRunner } from 'typeorm';

export class EnforceTrustedFileEvidence1796219017815 implements MigrationInterface {
  name = 'EnforceTrustedFileEvidence1796219017815';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
ALTER TABLE files
 ADD CONSTRAINT chk_files_original_metadata CHECK (
   size_bytes > 0 AND checksum ~ '^[0-9a-f]{64}$'
   AND purpose IN ('SERVICE_COVER','PACKAGE_COVER')),
 ADD CONSTRAINT chk_files_provider_evidence CHECK (
   ((provider_asset_id IS NULL AND provider_revision IS NULL) OR
    (provider_asset_id IS NOT NULL AND provider_revision IS NOT NULL
     AND btrim(provider_asset_id) <> '' AND btrim(provider_revision) <> ''))
   AND (original_verified_at IS NULL OR
        (provider_asset_id IS NOT NULL AND uploaded_at IS NOT NULL AND uploaded_at <= original_verified_at))
   AND ((scan_passed_at IS NULL AND scan_policy_version IS NULL) OR
        (scan_passed_at IS NOT NULL AND scan_policy_version IS NOT NULL AND btrim(scan_policy_version) <> ''
         AND original_verified_at IS NOT NULL AND original_verified_at <= scan_passed_at))
   AND (status <> 'READY' OR (scan_passed_at IS NOT NULL AND reconcile_state = 'IDLE'
                             AND reconcile_outcome_code IS NULL))),
 ADD CONSTRAINT chk_files_deletion CHECK ((status = 'DELETED') = (deleted_at IS NOT NULL)),
 ADD CONSTRAINT chk_files_reconciliation CHECK (
   reconcile_generation > 0 AND reconcile_attempts >= 0
   AND reconcile_state IN ('IDLE','DUE','RUNNING','REVIEW')
   AND (reconcile_state = 'DUE') = (reconcile_after IS NOT NULL)
   AND (reconcile_state = 'RUNNING') = (reconcile_lease_token IS NOT NULL)
   AND (reconcile_state = 'RUNNING') = (reconcile_lease_expires_at IS NOT NULL)
   AND (reconcile_state <> 'RUNNING' OR reconcile_attempts > 0)
   AND (reconcile_state NOT IN ('DUE','RUNNING','REVIEW') OR status = 'PENDING')
   AND (reconcile_state <> 'REVIEW' OR reconcile_outcome_code IS NOT NULL)
   AND (reconcile_outcome_code IS NULL OR reconcile_outcome_code ~ '^[A-Z][A-Z0-9_]{0,49}$'));
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE files DROP CONSTRAINT chk_files_reconciliation, DROP CONSTRAINT chk_files_deletion,
 DROP CONSTRAINT chk_files_provider_evidence, DROP CONSTRAINT chk_files_original_metadata;`);
  }
}
