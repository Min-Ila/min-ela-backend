import type { MigrationInterface, QueryRunner } from "typeorm";

export class SeedGovernorates1796053563563 implements MigrationInterface {
  name = "SeedGovernorates1796053563563";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      INSERT INTO "governorates" ("name", "code", "is_active")
      VALUES
        ('دمشق', 'SY-DI', false),
        ('ريف دمشق', 'SY-RD', false),
        ('حلب', 'SY-HL', false),
        ('حمص', 'SY-HI', false),
        ('حماة', 'SY-HM', false),
        ('اللاذقية', 'SY-LA', false),
        ('طرطوس', 'SY-TA', false),
        ('إدلب', 'SY-ID', false),
        ('درعا', 'SY-DR', false),
        ('السويداء', 'SY-SU', false),
        ('القنيطرة', 'SY-QU', false),
        ('دير الزور', 'SY-DY', false),
        ('الرقة', 'SY-RA', false),
        ('الحسكة', 'SY-HA', false)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DELETE FROM "governorates"
      WHERE "code" IN (
        'SY-DI', 'SY-RD', 'SY-HL', 'SY-HI',
        'SY-HM', 'SY-LA', 'SY-TA', 'SY-ID',
        'SY-DR', 'SY-SU', 'SY-QU', 'SY-DY',
        'SY-RA', 'SY-HA'
      )
    `);
  }
}
