import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateUsersTable1796071285071 implements MigrationInterface {
  name = 'CreateUsersTable1796071285071';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TYPE "public"."user_status_enum" AS ENUM('ACTIVE', 'SUSPENDED', 'DEACTIVATED')`,
    );
    await queryRunner.query(
      `CREATE TABLE "users" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "auth0_id" character varying(255) NOT NULL, "email" character varying(254) NOT NULL, "phone" character varying(16) NOT NULL, "first_name" character varying(100) NOT NULL, "last_name" character varying(100) NOT NULL, "role_id" integer NOT NULL, "status" "public"."user_status_enum" NOT NULL DEFAULT 'ACTIVE', "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "UQ_2356e187b2a6e1490e4f06f7508" UNIQUE ("auth0_id"), CONSTRAINT "UQ_a000cca60bcf04454e727699490" UNIQUE ("phone"), CONSTRAINT "CHK_users_phone_e164" CHECK ("phone" ~ '^[+][1-9][0-9]{1,14}$'), CONSTRAINT "CHK_users_last_name" CHECK ("last_name" ~ '[^[:space:]]'), CONSTRAINT "CHK_users_first_name" CHECK ("first_name" ~ '[^[:space:]]'), CONSTRAINT "PK_a3ffb1c0c8416b9fc6f907b7433" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(`
  CREATE UNIQUE INDEX "UQ_users_email_lower"
  ON "users" (LOWER("email"))
`);
    await queryRunner.query(
      `CREATE INDEX "IDX_users_role_id" ON "users"  ("role_id") `,
    );
    await queryRunner.query(
      `ALTER TABLE "users" ADD CONSTRAINT "FK_a2cecd1a3531c0b041e29ba46e1" FOREIGN KEY ("role_id") REFERENCES "roles"("id") ON DELETE RESTRICT ON UPDATE RESTRICT`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
  DROP INDEX "UQ_users_email_lower"
`);
    await queryRunner.query(
      `ALTER TABLE "users" DROP CONSTRAINT "FK_a2cecd1a3531c0b041e29ba46e1"`,
    );
    await queryRunner.query(`DROP INDEX "public"."IDX_users_role_id"`);
    await queryRunner.query(`DROP TABLE "users"`);
    await queryRunner.query(`DROP TYPE "public"."user_status_enum"`);
  }
}
