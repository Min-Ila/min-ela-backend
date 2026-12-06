import type { MigrationInterface, QueryRunner } from 'typeorm';

export class GrantOrderDraftDelete1796342400000 implements MigrationInterface {
  name = 'GrantOrderDraftDelete1796342400000';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query('INSERT INTO permissions (code, name) VALUES ($1, $2)', [
      'orders.draft.delete',
      'حذف مسودة طلب',
    ]);
    await runner.query(`
      INSERT INTO role_permissions (role_id, permission_id, scope)
      VALUES ((SELECT id FROM roles WHERE code = 'CUSTOMER'),
              (SELECT id FROM permissions WHERE code = 'orders.draft.delete'), 'OWN')
    `);
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(`
      DELETE FROM role_permissions WHERE permission_id =
        (SELECT id FROM permissions WHERE code = 'orders.draft.delete')
        AND role_id = (SELECT id FROM roles WHERE code = 'CUSTOMER')
    `);
    await runner.query(
      "DELETE FROM permissions WHERE code = 'orders.draft.delete'",
    );
  }
}
