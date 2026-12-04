import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddWarehouseAssignmentEligibility1796219017816 implements MigrationInterface {
  name = 'AddWarehouseAssignmentEligibility1796219017816';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
ALTER TABLE warehouses ADD COLUMN is_staff_assignment_eligible boolean NOT NULL DEFAULT false,
 ADD CONSTRAINT "CHK_warehouses_eligibility_coordinates" CHECK (
   NOT is_staff_assignment_eligible OR (latitude IS NOT NULL AND longitude IS NOT NULL));
    `);
  }

  down(): Promise<void> {
    throw new Error('Retain durable state during containment');
  }
}
