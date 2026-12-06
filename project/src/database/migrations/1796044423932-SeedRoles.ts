import { MigrationInterface, QueryRunner } from 'typeorm';

export class SeedRoles1796044423932 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
    INSERT INTO "roles" ("code", "name")
    VALUES
      ('ADMIN', 'مدير النظام'),
      ('CUSTOMER', 'العميل'),
      ('OPERATIONS', 'موظف العمليات'),
      ('INVENTORY', 'موظف المخزون'),
      ('FIELD_TEAM_LEADER', 'قائد الفريق الميداني')
    ON CONFLICT ("code") DO NOTHING;
  `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
    DELETE FROM "roles"
    WHERE "code" IN (
      'ADMIN',
      'CUSTOMER',
      'OPERATIONS',
      'INVENTORY',
      'FIELD_TEAM_LEADER'
    );
  `);
  }
}
