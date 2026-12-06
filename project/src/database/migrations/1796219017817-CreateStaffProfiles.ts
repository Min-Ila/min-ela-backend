import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateStaffProfiles1796219017817 implements MigrationInterface {
  name = 'CreateStaffProfiles1796219017817';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
CREATE TABLE staff_profiles (
 user_id uuid PRIMARY KEY,
 employee_no bigint GENERATED ALWAYS AS IDENTITY (NO CYCLE) UNIQUE,
 warehouse_id uuid,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 CONSTRAINT fk_staff_profiles_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 CONSTRAINT fk_staff_profiles_warehouse FOREIGN KEY (warehouse_id) REFERENCES warehouses(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 CONSTRAINT chk_staff_profiles_1 CHECK (employee_no > 0 AND updated_at >= created_at)
);
CREATE INDEX idx_staff_profiles_warehouse ON staff_profiles(warehouse_id) WHERE warehouse_id IS NOT NULL;
CREATE FUNCTION guard_staff_profile_identity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF (NEW.user_id, NEW.employee_no, NEW.created_at) IS DISTINCT FROM
    (OLD.user_id, OLD.employee_no, OLD.created_at) THEN
   RAISE EXCEPTION 'Staff profile identity is immutable' USING ERRCODE = '23514';
 END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER guard_staff_profile_identity BEFORE UPDATE ON staff_profiles
 FOR EACH ROW EXECUTE FUNCTION guard_staff_profile_identity();
    `);
  }

  down(): Promise<void> {
    throw new Error('Retain durable state during containment');
  }
}
