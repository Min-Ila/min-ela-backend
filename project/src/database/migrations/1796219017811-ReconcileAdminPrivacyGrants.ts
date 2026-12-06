import type { MigrationInterface, QueryRunner } from 'typeorm';

const areaCode = 'areas.create';
const newPermissions = [
  { code: 'customers.contacts.search', name: 'البحث في بيانات اتصال العملاء' },
  { code: 'customers.contacts.reveal', name: 'كشف بيانات اتصال العميل' },
  { code: 'customers.addresses.read', name: 'عرض عناوين العميل' },
  { code: 'audit.details.read', name: 'عرض تفاصيل سجل التدقيق' },
] as const;

interface PermissionRow {
  id: number;
  code: string;
  name: string;
}

interface GrantRow {
  role_id: number;
  permission_id: number;
  scope: string;
}

export class ReconcileAdminPrivacyGrants1796219017811 implements MigrationInterface {
  name = 'ReconcileAdminPrivacyGrants1796219017811';

  async up(runner: QueryRunner): Promise<void> {
    const { adminId, area, privacy, areaGrants } =
      await this.lockAndRead(runner);
    const [areaGrant] = areaGrants;
    if (
      privacy.length !== 0 ||
      areaGrants.length !== 1 ||
      areaGrant.role_id !== adminId ||
      areaGrant.scope !== 'ALL'
    ) {
      throw new Error(
        'Unexpected RBAC state before admin privacy reconciliation',
      );
    }

    const inserted: { id: number }[] = await runner.query(
      `INSERT INTO "permissions" ("code", "name")
       SELECT p.code, p.name
       FROM jsonb_to_recordset($1::jsonb) AS p(code text, name text)
       RETURNING "id"`,
      [JSON.stringify(newPermissions)],
    );
    if (inserted.length !== newPermissions.length) {
      throw new Error('Admin privacy permission insertion count mismatch');
    }
    await this.insertAdminGrants(
      runner,
      adminId,
      inserted.map(({ id }) => id),
    );
    await this.deleteAdminGrants(runner, adminId, [area.id]);
  }

  async down(runner: QueryRunner): Promise<void> {
    // After dependent routes are released, contain access at the application
    // layer and use a forward correction to preserve their history.
    const { adminId, area, privacy, areaGrants, privacyGrants } =
      await this.lockAndRead(runner);
    if (
      areaGrants.length !== 0 ||
      privacy.length !== newPermissions.length ||
      !newPermissions.every(({ code, name }) =>
        privacy.some((row) => row.code === code && row.name === name),
      ) ||
      privacyGrants.length !== newPermissions.length ||
      !privacyGrants.every(
        (grant) => grant.role_id === adminId && grant.scope === 'ALL',
      )
    ) {
      throw new Error(
        'Admin privacy rollback blocked by affected RBAC state drift',
      );
    }

    // Refuse unfamiliar dependencies, including FKs that could cascade on delete.
    const dependencies: { conname: string }[] = await runner.query(`
      SELECT conname FROM pg_constraint
      WHERE contype = 'f'
        AND confrelid IN ('"permissions"'::regclass, '"role_permissions"'::regclass)
        AND NOT (
          confrelid = '"permissions"'::regclass
          AND conrelid = '"role_permissions"'::regclass
          AND conname = 'FK_17022daf3f885f7d35423e9971e'
          AND confdeltype = 'r'
        )
    `);
    if (dependencies.length !== 0) {
      throw new Error(
        'Admin privacy rollback blocked by additional RBAC dependencies',
      );
    }

    const ids = privacy.map(({ id }) => id);
    await this.deleteAdminGrants(runner, adminId, ids);
    const deleted = await runner.query(
      `DELETE FROM "permissions" WHERE "id" = ANY($1::integer[])`,
      [ids],
      true,
    );
    if (deleted.affected !== ids.length) {
      throw new Error('Admin privacy permission deletion count mismatch');
    }
    await this.insertAdminGrants(runner, adminId, [area.id]);
  }

  private async lockAndRead(runner: QueryRunner) {
    if (!runner.isTransactionActive) {
      throw new Error('Admin privacy reconciliation requires a transaction');
    }
    await runner.query(
      'LOCK TABLE "roles", "permissions", "role_permissions" IN SHARE ROW EXCLUSIVE MODE',
    );
    const [admin]: { id: number }[] = await runner.query(
      'SELECT "id" FROM "roles" WHERE "code" = $1',
      ['ADMIN'],
    );
    const definitions: PermissionRow[] = await runner.query(
      `SELECT "id", "code", "name" FROM "permissions"
       WHERE "code" = $1 OR "code" = ANY($2::text[]) OR "name" = ANY($3::text[])`,
      [
        areaCode,
        newPermissions.map(({ code }) => code),
        newPermissions.map(({ name }) => name),
      ],
    );
    const area = definitions.find(({ code }) => code === areaCode);
    if (!admin || !area) {
      throw new Error(
        'Admin privacy reconciliation requires ADMIN and areas.create',
      );
    }
    const grants: GrantRow[] = await runner.query(
      `SELECT "role_id", "permission_id", "scope" FROM "role_permissions"
       WHERE "permission_id" = ANY($1::integer[])`,
      [definitions.map(({ id }) => id)],
    );
    return {
      adminId: admin.id,
      area,
      privacy: definitions.filter(({ id }) => id !== area.id),
      areaGrants: grants.filter(
        ({ permission_id }) => permission_id === area.id,
      ),
      privacyGrants: grants.filter(
        ({ permission_id }) => permission_id !== area.id,
      ),
    };
  }

  private async insertAdminGrants(
    runner: QueryRunner,
    adminId: number,
    ids: number[],
  ) {
    const inserted = await runner.query(
      `INSERT INTO "role_permissions" ("role_id", "permission_id", "scope")
       SELECT $1::integer, id, 'ALL'::permission_scope_enum FROM unnest($2::integer[]) AS p(id)`,
      [adminId, ids],
      true,
    );
    if (inserted.affected !== ids.length) {
      throw new Error('Admin privacy grant insertion count mismatch');
    }
  }

  private async deleteAdminGrants(
    runner: QueryRunner,
    adminId: number,
    ids: number[],
  ) {
    const deleted = await runner.query(
      `DELETE FROM "role_permissions"
       WHERE "role_id" = $1 AND "permission_id" = ANY($2::integer[]) AND "scope" = 'ALL'`,
      [adminId, ids],
      true,
    );
    if (deleted.affected !== ids.length) {
      throw new Error('Admin privacy grant deletion count mismatch');
    }
  }
}
