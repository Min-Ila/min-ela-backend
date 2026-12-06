import type {
  MigrationInterface,
  QueryRunner,
} from 'typeorm';

export class CreateWarehouses1796219017809
  implements MigrationInterface
{
  name = 'CreateWarehouses1796219017809';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE warehouses (
        id uuid NOT NULL DEFAULT gen_random_uuid(),
        area_id bigint NOT NULL,
        code varchar(30) NOT NULL,
        name varchar(150) NOT NULL,
        address_line varchar(500) NOT NULL,
        latitude numeric(9,6),
        longitude numeric(9,6),
        is_active boolean NOT NULL DEFAULT false,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),

        CONSTRAINT "PK_warehouses"
          PRIMARY KEY (id),

        CONSTRAINT "UQ_warehouses_code"
          UNIQUE (code),

        CONSTRAINT "FK_warehouses_area_id"
          FOREIGN KEY (area_id)
          REFERENCES areas(id)
          ON UPDATE RESTRICT
          ON DELETE RESTRICT,

        CONSTRAINT "CHK_warehouses_code"
          CHECK (code ~ '^[A-Z][A-Z0-9]*(_[A-Z0-9]+)*$'),

        CONSTRAINT "CHK_warehouses_name"
          CHECK (name ~ '[^[:space:]]'),

        CONSTRAINT "CHK_warehouses_address"
          CHECK (address_line ~ '[^[:space:]]'),

        CONSTRAINT "CHK_warehouses_coordinates"
          CHECK (
            (latitude IS NULL AND longitude IS NULL)
            OR
            (
              latitude IS NOT NULL
              AND longitude IS NOT NULL
              AND latitude BETWEEN -90 AND 90
              AND longitude BETWEEN -180 AND 180
            )
          ),

        CONSTRAINT "CHK_warehouses_active_coordinates"
          CHECK (
            NOT is_active
            OR
            (latitude IS NOT NULL AND longitude IS NOT NULL)
          ),

        CONSTRAINT "CHK_warehouses_timestamps"
          CHECK (updated_at >= created_at)
      )
    `);

    await queryRunner.query(`
      CREATE INDEX "IDX_warehouses_area_id"
      ON warehouses (area_id)
    `);

    await queryRunner.query(`
      CREATE FUNCTION guard_warehouse_identity()
      RETURNS trigger
      LANGUAGE plpgsql
      AS $$
      BEGIN
        IF TG_OP = 'DELETE' THEN
          IF OLD.is_active THEN
            RAISE EXCEPTION
              'Active warehouse cannot be deleted'
              USING ERRCODE = '23514';
          END IF;

          RETURN OLD;
        END IF;

        IF NEW.code IS DISTINCT FROM OLD.code
          OR NEW.id IS DISTINCT FROM OLD.id
        THEN
          RAISE EXCEPTION
            'Warehouse identity is immutable'
            USING ERRCODE = '23514';
        END IF;

        RETURN NEW;
      END;
      $$
    `);

    await queryRunner.query(`
      CREATE TRIGGER "TRG_warehouses_identity"
      BEFORE UPDATE OR DELETE ON warehouses
      FOR EACH ROW
      EXECUTE FUNCTION guard_warehouse_identity()
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP TRIGGER "TRG_warehouses_identity"
      ON warehouses
    `);

    await queryRunner.query(`
      DROP FUNCTION guard_warehouse_identity()
    `);

    await queryRunner.query(`
      DROP TABLE warehouses
    `);
  }
}