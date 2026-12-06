import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateAuditLogs1796071285073 implements MigrationInterface {
  name = 'CreateAuditLogs1796071285073';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`
      CREATE TYPE "public"."workflow_actor_type_enum" AS ENUM ('USER', 'SYSTEM');
      CREATE TABLE "audit_logs" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "actor_id" uuid,
        "actor_type" "public"."workflow_actor_type_enum" NOT NULL,
        "action" varchar(100) NOT NULL,
        "entity_type" varchar(100) NOT NULL,
        "entity_id" varchar(200),
        "before_value" jsonb,
        "after_value" jsonb,
        "ip_address" inet,
        "request_id" varchar(100),
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_audit_logs" PRIMARY KEY ("id"),
        CONSTRAINT "FK_audit_actor" FOREIGN KEY ("actor_id") REFERENCES "users" ("id")
      );
    `);
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(`
      DROP TABLE "audit_logs";
      DROP TYPE "public"."workflow_actor_type_enum";
    `);
  }
}
