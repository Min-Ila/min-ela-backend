import { MigrationInterface, QueryRunner } from "typeorm";

export class CreateAddresses1796151644664 implements MigrationInterface {
  name = "CreateAddresses1796151644664";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TYPE "public"."address_elevator_type_enum"
      AS ENUM('NONE', 'PASSENGER', 'FREIGHT')
    `);

    await queryRunner.query(`
      CREATE TYPE "public"."address_property_type_enum"
      AS ENUM(
        'APARTMENT',
        'HOUSE',
        'VILLA',
        'OFFICE',
        'WAREHOUSE',
        'SHOP',
        'OTHER'
      )
    `);

    await queryRunner.query(`
      CREATE TABLE "addresses" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "user_id" uuid NOT NULL,
        "area_id" bigint NOT NULL,
        "label" character varying(50) NOT NULL,
        "address_line" character varying(500) NOT NULL,
        "building" character varying(100),
        "floor_no" smallint NOT NULL,
        "elevator_type" "public"."address_elevator_type_enum" NOT NULL,
        "property_type" "public"."address_property_type_enum" NOT NULL,
        "latitude" numeric(9,6) NOT NULL,
        "longitude" numeric(9,6) NOT NULL,
        "access_notes" text,
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
        "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),

        CONSTRAINT "CHK_addresses_access_notes"
          CHECK (
            access_notes IS NULL OR
            (
              btrim(access_notes) <> ''
              AND char_length(access_notes) <= 1000
            )
          ),

        CONSTRAINT "CHK_addresses_building"
          CHECK (building IS NULL OR btrim(building) <> ''),

        CONSTRAINT "CHK_addresses_longitude"
          CHECK (longitude BETWEEN -180 AND 180),

        CONSTRAINT "CHK_addresses_latitude"
          CHECK (latitude BETWEEN -90 AND 90),

        CONSTRAINT "CHK_addresses_floor_no"
          CHECK (floor_no BETWEEN -10 AND 200),

        CONSTRAINT "CHK_addresses_address_line"
          CHECK (btrim(address_line) <> ''),

        CONSTRAINT "CHK_addresses_label"
          CHECK (btrim(label) <> ''),

        CONSTRAINT "PK_745d8f43d3af10ab8247465e450"
          PRIMARY KEY ("id")
      )
    `);

    await queryRunner.query(`
      CREATE INDEX "IDX_addresses_area_id"
      ON "addresses" ("area_id")
    `);

    await queryRunner.query(`
      CREATE INDEX "IDX_addresses_user_id"
      ON "addresses" ("user_id")
    `);

    await queryRunner.query(`
      ALTER TABLE "addresses"
      ADD CONSTRAINT "FK_16aac8a9f6f9c1dd6bcb75ec023"
      FOREIGN KEY ("user_id")
      REFERENCES "users"("id")
      ON DELETE RESTRICT
      ON UPDATE RESTRICT
    `);

    await queryRunner.query(`
      ALTER TABLE "addresses"
      ADD CONSTRAINT "FK_9745bf67ca9cb4a4244e90fb7a0"
      FOREIGN KEY ("area_id")
      REFERENCES "areas"("id")
      ON DELETE RESTRICT
      ON UPDATE RESTRICT
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "addresses"
      DROP CONSTRAINT "FK_9745bf67ca9cb4a4244e90fb7a0"
    `);

    await queryRunner.query(`
      ALTER TABLE "addresses"
      DROP CONSTRAINT "FK_16aac8a9f6f9c1dd6bcb75ec023"
    `);

    await queryRunner.query(`
      DROP INDEX "public"."IDX_addresses_user_id"
    `);

    await queryRunner.query(`
      DROP INDEX "public"."IDX_addresses_area_id"
    `);

    await queryRunner.query(`
      DROP TABLE "addresses"
    `);

    await queryRunner.query(`
      DROP TYPE "public"."address_property_type_enum"
    `);

    await queryRunner.query(`
      DROP TYPE "public"."address_elevator_type_enum"
    `);
  }
}
