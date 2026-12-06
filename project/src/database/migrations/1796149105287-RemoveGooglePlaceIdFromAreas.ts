import type { MigrationInterface, QueryRunner } from "typeorm";

export class RemoveGooglePlaceIdFromAreas1796149105287 implements MigrationInterface {
  name = "RemoveGooglePlaceIdFromAreas1796149105287";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      LOCK TABLE "areas" IN ACCESS EXCLUSIVE MODE
    `);

    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (
          SELECT 1 FROM "areas"
          WHERE "google_place_id" IS NOT NULL
        ) THEN
          RAISE EXCEPTION 'Google Place ID contains existing data';
        END IF;
      END $$;
    `);

    await queryRunner.query(`
      ALTER TABLE "areas"
      DROP CONSTRAINT "CHK_areas_google_place_id"
    `);

    await queryRunner.query(`
      ALTER TABLE "areas"
      DROP CONSTRAINT "UQ_1e5772f2a0f9a8101f9e5873b2f"
    `);

    await queryRunner.query(`
      ALTER TABLE "areas"
      DROP COLUMN "google_place_id"
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "areas"
      ADD COLUMN "google_place_id" text
    `);

    await queryRunner.query(`
      ALTER TABLE "areas"
      ADD CONSTRAINT "UQ_1e5772f2a0f9a8101f9e5873b2f"
      UNIQUE ("google_place_id")
    `);

    await queryRunner.query(`
      ALTER TABLE "areas"
      ADD CONSTRAINT "CHK_areas_google_place_id"
      CHECK (
        google_place_id IS NULL
        OR btrim(google_place_id) <> ''
      )
    `);
  }
}
