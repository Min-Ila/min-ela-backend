import type { MigrationInterface, QueryRunner } from 'typeorm';

const roleCode = 'ADMIN';
const permissionCode = 'catalog.components.update';
const scope = 'ALL';

interface GrantRow {
  role_id: number;
  scope: string;
}

export class GrantAdminCatalogComponentUpdate1796219017813 implements MigrationInterface {
  name = 'GrantAdminCatalogComponentUpdate1796219017813';

  async up(runner: QueryRunner): Promise<void> {
    const { adminId, permissionId, grants } = await this.lockAndRead(runner);
    if (grants.length !== 0) {
      throw new Error('Unexpected RBAC state before Admin component grant');
    }

    const inserted = await runner.query(
      `INSERT INTO "role_permissions" ("role_id", "permission_id", "scope")
       VALUES ($1, $2, $3)`,
      [adminId, permissionId, scope],
      true,
    );
    if (inserted.affected !== 1) {
      throw new Error('Admin component grant insertion count mismatch');
    }
  }

  async down(runner: QueryRunner): Promise<void> {
    // Keep component-edit admission closed during deployment mismatch and
    // rollback. Use this reversal only after pre-release review. After release,
    // contain access at the application layer and use a forward correction.
    const { adminId, permissionId, grants } = await this.lockAndRead(runner);
    const [grant] = grants;
    if (
      grants.length !== 1 ||
      grant.role_id !== adminId ||
      grant.scope !== scope
    ) {
      throw new Error(
        'Admin component grant rollback blocked by RBAC state drift',
      );
    }

    const dependencies: { conname: string }[] = await runner.query(`
      SELECT conname FROM pg_constraint
      WHERE contype = 'f' AND confrelid = '"role_permissions"'::regclass
    `);
    if (dependencies.length !== 0) {
      throw new Error(
        'Admin component grant rollback blocked by RBAC dependencies',
      );
    }

    const deleted = await runner.query(
      `DELETE FROM "role_permissions"
       WHERE "role_id" = $1 AND "permission_id" = $2 AND "scope" = $3`,
      [adminId, permissionId, scope],
      true,
    );
    if (deleted.affected !== 1) {
      throw new Error('Admin component grant deletion count mismatch');
    }
  }

  private async lockAndRead(runner: QueryRunner) {
    if (!runner.isTransactionActive) {
      throw new Error('Admin component grant migration requires a transaction');
    }
    await runner.query(
      'LOCK TABLE "roles", "permissions", "role_permissions" IN SHARE ROW EXCLUSIVE MODE',
    );
    const [admin]: { id: number }[] = await runner.query(
      'SELECT "id" FROM "roles" WHERE "code" = $1',
      [roleCode],
    );
    if (!admin) {
      throw new Error(
        'Admin component grant migration requires the ADMIN role',
      );
    }
    const [permission]: { id: number }[] = await runner.query(
      'SELECT "id" FROM "permissions" WHERE "code" = $1',
      [permissionCode],
    );
    if (!permission) {
      throw new Error(
        `Admin component grant migration requires ${permissionCode}`,
      );
    }
    const grants: GrantRow[] = await runner.query(
      `SELECT "role_id", "scope" FROM "role_permissions"
       WHERE "permission_id" = $1`,
      [permission.id],
    );
    return { adminId: admin.id, permissionId: permission.id, grants };
  }
}
