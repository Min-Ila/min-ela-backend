import type { MigrationInterface, QueryRunner } from 'typeorm';

export class ExpandAuditEvents1796219017810 implements MigrationInterface {
  name = 'ExpandAuditEvents1796219017810';

  async up(runner: QueryRunner): Promise<void> {
    // Deploy typed writers after this migration commits. New enum values
    // must not be used in the transaction that adds them.
    await runner.query(`
      ALTER TYPE "public"."workflow_actor_type_enum" ADD VALUE 'WORKER';
      ALTER TYPE "public"."workflow_actor_type_enum" ADD VALUE 'BOOTSTRAP';
      ALTER TABLE "audit_logs"
        ADD COLUMN "actor_ref" varchar(200),
        ADD COLUMN "event_category" varchar(16),
        ADD COLUMN "event_version" smallint,
        ADD COLUMN "operation_id" uuid,
        ADD COLUMN "reason_code" varchar(50),
        ADD COLUMN "purpose_code" varchar(50),
        ADD CONSTRAINT "CHK_audit_logs_event_category"
          CHECK ("event_category" IN ('BUSINESS', 'SECURITY')),
        ADD CONSTRAINT "CHK_audit_logs_event_version"
          CHECK ("event_version" > 0);
    `);
  }

  async down(_runner: QueryRunner): Promise<void> {
    throw new Error(
      'Retain the expanded audit schema during application rollback to preserve audit evidence',
    );
  }
}
