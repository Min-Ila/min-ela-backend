import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateFilesTable1796160304912 implements MigrationInterface {
  name = 'CreateFilesTable1796160304912';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TYPE "public"."file_status_enum"
      AS ENUM ('PENDING', 'READY', 'REJECTED', 'DELETED')
    `);

    await queryRunner.query(`
      CREATE TABLE "files" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "uploaded_by" uuid,
        "storage_key" character varying(500) NOT NULL,
        "mime_type" character varying(100) NOT NULL,
        "size_bytes" bigint NOT NULL,
        "checksum" character(64) NOT NULL,
        "purpose" character varying(50) NOT NULL,
        "status" "public"."file_status_enum" NOT NULL DEFAULT 'PENDING',
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "uploaded_at" TIMESTAMP WITH TIME ZONE,
        "deleted_at" TIMESTAMP WITH TIME ZONE,
        CONSTRAINT "PK_6c16b9093a142e0e7613b04a3d9" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_e916afbf2015d561fd0842ff898" UNIQUE ("storage_key"),
        CONSTRAINT "FK_63c92c51cd7fd95c2d79d709b61"
          FOREIGN KEY ("uploaded_by") REFERENCES "users" ("id")
          ON DELETE NO ACTION ON UPDATE NO ACTION
      )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE "files"');
    await queryRunner.query('DROP TYPE "public"."file_status_enum"');
  }
}
