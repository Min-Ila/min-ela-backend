import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateIdempotencyKeys1796071285072 implements MigrationInterface {
  name = 'CreateIdempotencyKeys1796071285072';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`
      CREATE TYPE "public"."idempotency_status_enum" AS ENUM ('IN_PROGRESS', 'COMPLETED');
      CREATE TABLE "idempotency_keys" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "user_id" uuid,
        "actor_key" varchar(120) NOT NULL,
        "scope" varchar(100) NOT NULL,
        "request_key" varchar(200) NOT NULL,
        "request_hash" char(64) NOT NULL,
        "status" "public"."idempotency_status_enum" NOT NULL DEFAULT 'IN_PROGRESS',
        "response_status" integer,
        "response_body" jsonb,
        "expires_at" timestamptz NOT NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "completed_at" timestamptz,
        CONSTRAINT "PK_idempotency_keys" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_idempotency_actor_scope_request" UNIQUE ("actor_key", "scope", "request_key"),
        CONSTRAINT "FK_idempotency_user" FOREIGN KEY ("user_id") REFERENCES "users" ("id")
      );
    `);
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(`
      DROP TABLE "idempotency_keys";
      DROP TYPE "public"."idempotency_status_enum";
    `);
  }
}
