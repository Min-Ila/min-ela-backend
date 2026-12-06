import { randomUUID } from 'node:crypto';
import type { DataSource, EntityManager } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { RoleCode } from '../../../project/src/roles/role-code.enum.js';
import { RoleEntity } from '../../../project/src/roles/role.entity.js';
import { UserEntity } from '../../../project/src/users/user.entity.js';
import { migrateTestDatabase } from '../../support/postgres.js';

interface InsertShape {
  actorType: string | null;
  actorId: string | null;
  actorRef: string | null;
  action: string | null;
  entityType: string | null;
  entityId: string | null;
  category: string | null;
  version: number | null;
  requestId: string | null;
  operationId: string | null;
  purposeCode: string | null;
}

const userId = randomUUID();
const operationId = randomUUID();
const requestId = randomUUID();
const system = {
  actorType: 'SYSTEM',
  actorId: null,
  actorRef: 'system:fixture',
};
const operational = { ...system, requestId: null, operationId };
const approval = {
  ...operational,
  category: 'SECURITY',
  action: 'ADMIN_RECOVERY_APPROVED',
};
const disclosures = [
  {
    action: 'CUSTOMER_CONTACT_SEARCHED',
    purposeCode: 'CUSTOMER_CONTACT_SEARCH',
  },
  {
    action: 'CUSTOMER_CONTACT_REVEALED',
    purposeCode: 'CUSTOMER_CONTACT_REVEAL',
  },
  {
    action: 'CUSTOMER_ADDRESSES_DISCLOSED',
    purposeCode: 'CUSTOMER_ADDRESS_READ',
  },
  { action: 'AUDIT_DETAILS_DISCLOSED', purposeCode: 'AUDIT_DETAIL_READ' },
];

async function insert(manager: EntityManager, overrides: Partial<InsertShape>) {
  const row: InsertShape = {
    actorType: 'USER',
    actorId: userId,
    actorRef: null,
    action: 'AUDIT_POLICY_FIXTURE',
    entityType: 'fixture',
    entityId: userId,
    category: 'BUSINESS',
    version: 1,
    requestId,
    operationId: null,
    purposeCode: null,
    ...overrides,
  };
  return manager.query(
    `INSERT INTO public.audit_logs
       (actor_type, actor_id, actor_ref, action, entity_type, entity_id,
        event_category, event_version, request_id, operation_id, purpose_code)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
     RETURNING id, entity_id`,
    [
      row.actorType,
      row.actorId,
      row.actorRef,
      row.action,
      row.entityType,
      row.entityId,
      row.category,
      row.version,
      row.requestId,
      row.operationId,
      row.purposeCode,
    ],
  );
}

describe.skipIf(process.env.POSTGRES_TEST_PORT === undefined)(
  'Audit write policy (isolated PostgreSQL)',
  () => {
    let db: DataSource;

    beforeAll(async () => {
      ({ db } = await migrateTestDatabase('min_ela_audit_write_policy_test'));
      const role = await db
        .getRepository(RoleEntity)
        .findOneByOrFail({ code: RoleCode.CUSTOMER });
      await db.getRepository(UserEntity).insert({
        id: userId,
        roleId: role.id,
        auth0Id: 'auth0|audit-write-policy-fixture',
        email: 'audit-write-policy@example.test',
        phone: '+963940000001',
        firstName: 'Audit',
        lastName: 'Fixture',
      });
    });

    afterAll(async () => {
      if (db?.isInitialized) await db.destroy();
    });

    it('installs an enabled invoker row insert guard and the exact B-tree index', async () => {
      expect(
        await db.query(`
          SELECT t.tgtype = 7 AS before_each_insert, t.tgenabled,
                 p.prosecdef, p.pronamespace = 'public'::regnamespace AS public_schema,
                 p.proname
          FROM pg_catalog.pg_trigger t
          JOIN pg_catalog.pg_proc p ON p.oid = t.tgfoid
          WHERE t.tgrelid = 'public.audit_logs'::regclass AND NOT t.tgisinternal
        `),
      ).toEqual([
        {
          before_each_insert: true,
          tgenabled: 'O',
          prosecdef: false,
          public_schema: true,
          proname: 'validate_audit_insert',
        },
      ]);
      expect(
        await db.query(`
          SELECT i.indisvalid, pg_catalog.pg_get_indexdef(i.indexrelid) AS definition
          FROM pg_catalog.pg_index i
          WHERE i.indrelid = 'public.audit_logs'::regclass AND NOT i.indisprimary
        `),
      ).toEqual([
        {
          indisvalid: true,
          definition:
            'CREATE INDEX idx_audit_logs_created_at_id ON public.audit_logs USING btree (created_at DESC, id DESC)',
        },
      ]);
    });

    it.each<[string, Partial<InsertShape>]>([
      [
        'USER with a request and a future compatible action/version',
        { version: 2 },
      ],
      [
        'USER with operation correlation only',
        { operationId, requestId: null },
      ],
      ['SYSTEM with request correlation only', system],
      ['SYSTEM with both correlations', { ...system, operationId }],
      [
        'WORKER with operation correlation only',
        { ...operational, actorType: 'WORKER' },
      ],
      [
        'BOOTSTRAP with operation correlation only',
        { ...operational, actorType: 'BOOTSTRAP' },
      ],
      ['recovery approval', approval],
      [
        'recovery execution',
        {
          ...approval,
          actorRef: 'system:executor',
          action: 'ADMIN_RECOVERY_EXECUTED',
        },
      ],
      [
        'recovery reenrollment',
        {
          action: 'ADMIN_RECOVERY_REENROLLED',
          category: 'SECURITY',
          operationId,
        },
      ],
    ])('accepts %s', async (_label, shape) => {
      await expect(insert(db.manager, shape)).resolves.toHaveLength(1);
    });

    it.each(disclosures)(
      'accepts the physical purpose for $action',
      async (disclosure) => {
        const search = disclosure.action === 'CUSTOMER_CONTACT_SEARCHED';
        const [row] = await insert(db.manager, {
          ...disclosure,
          category: 'SECURITY',
          entityType: search ? 'customer_contact_search' : 'fixture',
          entityId: search ? null : userId,
        });
        expect(row.entity_id).toBe(search ? null : userId);
      },
    );

    it.each(
      disclosures.flatMap(({ action, purposeCode }) =>
        [
          null,
          'SECURITY_REVIEW',
          ...disclosures
            .map((row) => row.purposeCode)
            .filter((code) => code !== purposeCode),
        ].map((invalid) => ({ action, purposeCode: invalid })),
      ),
    )('rejects $action with physical purpose $purposeCode', async (shape) => {
      await expect(
        insert(db.manager, { ...shape, category: 'SECURITY' }),
      ).rejects.toMatchObject({
        driverError: {
          code: '23514',
          message: 'Invalid audit disclosure purpose',
        },
      });
    });

    it.each<[string, Partial<InsertShape>, string]>([
      ['missing category', { category: null }, 'event fields'],
      ['invalid category', { category: 'OTHER' }, 'event fields'],
      ['missing version', { version: null }, 'event fields'],
      ['zero version', { version: 0 }, 'event fields'],
      ['negative version', { version: -1 }, 'event fields'],
      ['null action', { action: null }, 'event fields'],
      ['blank action', { action: ' \n\t ' }, 'event fields'],
      ['null entity type', { entityType: null }, 'event fields'],
      ['blank entity type', { entityType: '' }, 'event fields'],
      ['missing actor type', { actorType: null }, 'actor'],
      ['USER without a local actor', { actorId: null }, 'actor'],
      [
        'USER with an operational reference',
        { actorRef: 'actor:fixture' },
        'actor',
      ],
      ['SYSTEM with a local actor', { ...system, actorId: userId }, 'actor'],
      [
        'SYSTEM without an operational reference',
        { ...system, actorRef: null },
        'actor',
      ],
      [
        'WORKER with a blank reference',
        { ...operational, actorType: 'WORKER', actorRef: '\t' },
        'actor',
      ],
      [
        'BOOTSTRAP with a malformed reference',
        { ...operational, actorType: 'BOOTSTRAP', actorRef: 'private value' },
        'actor',
      ],
      ['missing correlation', { requestId: null }, 'correlation'],
      [
        'malformed request even with valid operation',
        { requestId: 'not-a-uuid', operationId },
        'correlation',
      ],
      [
        'request ID with a wrong UUID version',
        { requestId: '00000000-0000-7000-8000-000000000001' },
        'correlation',
      ],
      [
        'operation ID with an unsupported UUID variant',
        { operationId: '00000000-0000-4000-0000-000000000001' },
        'correlation',
      ],
      [
        'WORKER without operation correlation',
        { ...system, actorType: 'WORKER' },
        'correlation',
      ],
      [
        'BOOTSTRAP without operation correlation',
        { ...system, actorType: 'BOOTSTRAP' },
        'correlation',
      ],
      [
        'recovery approval with only a request',
        { ...approval, requestId, operationId: null },
        'recovery attribution',
      ],
      [
        'recovery execution attributed to a USER',
        {
          action: 'ADMIN_RECOVERY_EXECUTED',
          operationId,
          category: 'SECURITY',
        },
        'recovery attribution',
      ],
      [
        'recovery reenrollment attributed to SYSTEM',
        { ...approval, action: 'ADMIN_RECOVERY_REENROLLED' },
        'recovery attribution',
      ],
      [
        'recovery approval classified as BUSINESS',
        { ...approval, category: 'BUSINESS' },
        'recovery attribution',
      ],
    ])(
      'rejects %s with a fixed trigger error',
      async (_label, shape, message) => {
        await expect(insert(db.manager, shape)).rejects.toMatchObject({
          driverError: { code: '23514', message: `Invalid audit ${message}` },
        });
      },
    );

    it.each<[string, Partial<InsertShape>, string]>([
      [
        'an unknown actor enum label',
        { actorType: 'RECOVERY_EXECUTOR' },
        '22P02',
      ],
      ['non-UUID operation text', { operationId: 'not-a-uuid' }, '22P02'],
      ['a non-existent local actor', { actorId: randomUUID() }, '23503'],
    ])(
      'preserves PostgreSQL type and FK rejection of %s',
      async (_label, shape, code) => {
        await expect(insert(db.manager, shape)).rejects.toMatchObject({
          driverError:
            code === '23503'
              ? { code, constraint: 'FK_audit_actor' }
              : { code },
        });
      },
    );

    it('enforces the runtime boundary and detects inherited and SET-only privileges', async () => {
      // Generated SQL identifiers contain only a fixed prefix and hex digits.
      // All roles, memberships, grants and ownership changes roll back together.
      const suffix = randomUUID().replaceAll('-', '');
      const owner = `audit_owner_${suffix}`;
      const runtime = `audit_runtime_${suffix}`;
      const inherited = `audit_inherited_${suffix}`;
      const setOnly = `audit_set_only_${suffix}`;
      const rollback = new Error('Roll back isolated Audit privilege fixtures');
      await expect(
        db.transaction(async (manager) => {
          await manager.query(`
          CREATE ROLE "${owner}" NOLOGIN;
          CREATE ROLE "${runtime}" NOLOGIN;
          CREATE ROLE "${inherited}" NOLOGIN;
          CREATE ROLE "${setOnly}" NOLOGIN;
          ALTER TABLE public.audit_logs OWNER TO "${owner}";
          ALTER FUNCTION public.validate_audit_insert() OWNER TO "${owner}";
          REVOKE ALL ON public.audit_logs FROM PUBLIC;
          GRANT USAGE ON SCHEMA public TO "${runtime}";
          GRANT SELECT, INSERT ON public.audit_logs TO "${runtime}";
        `);
          // SET ROLE would retain the test superuser as session_user.
          await manager.query(`SET LOCAL SESSION AUTHORIZATION "${runtime}"`);
          expect(
            await manager.query('SELECT current_user, session_user'),
          ).toEqual([{ current_user: runtime, session_user: runtime }]);
          const [written] = await insert(manager, {});
          expect(
            await manager.query(
              'SELECT id FROM public.audit_logs WHERE id = $1',
              [written.id],
            ),
          ).toEqual([{ id: written.id }]);
          await expect(
            manager.transaction((savepoint) =>
              insert(savepoint, { category: null }),
            ),
          ).rejects.toMatchObject({
            driverError: {
              code: '23514',
              message: 'Invalid audit event fields',
            },
          });
          for (const sql of [
            'UPDATE public.audit_logs SET action = action',
            'DELETE FROM public.audit_logs',
            'TRUNCATE public.audit_logs',
            `ALTER TABLE public.audit_logs OWNER TO "${runtime}"`,
            'ALTER TABLE public.audit_logs DISABLE TRIGGER trg_validate_audit_insert',
            'DROP TRIGGER trg_validate_audit_insert ON public.audit_logs',
            'DROP FUNCTION public.validate_audit_insert()',
            "SET LOCAL session_replication_role = 'replica'",
            `SET LOCAL ROLE "${owner}"`,
            'SET LOCAL ROLE min_ela_test',
          ]) {
            await expect(
              manager.transaction((savepoint) => savepoint.query(sql)),
            ).rejects.toMatchObject({ driverError: { code: '42501' } });
          }

          await manager.query('RESET SESSION AUTHORIZATION');
          await manager.query(`
          GRANT DELETE, UPDATE (action) ON public.audit_logs TO "${inherited}";
          GRANT "${inherited}" TO "${runtime}" WITH INHERIT TRUE, SET FALSE;
          GRANT TRUNCATE ON public.audit_logs TO "${setOnly}";
          GRANT "${setOnly}" TO "${runtime}" WITH INHERIT FALSE, SET TRUE;
        `);
          await manager.query(`SET LOCAL SESSION AUTHORIZATION "${runtime}"`);
          expect(
            await manager.query(
              `
          SELECT has_table_privilege(current_user, 'public.audit_logs', 'DELETE') AS inherited_delete,
                 has_table_privilege(current_user, 'public.audit_logs', 'UPDATE') AS table_update,
                 has_any_column_privilege(current_user, 'public.audit_logs', 'UPDATE') AS column_update,
                 has_table_privilege(current_user, 'public.audit_logs', 'TRUNCATE') AS immediate_truncate,
                 pg_has_role(session_user, $1::name, 'SET') AS can_set,
                 has_table_privilege($1::name, 'public.audit_logs', 'TRUNCATE') AS set_role_truncate
        `,
              [setOnly],
            ),
          ).toEqual([
            {
              inherited_delete: true,
              table_update: false,
              column_update: true,
              immediate_truncate: false,
              can_set: true,
              set_role_truncate: true,
            },
          ]);
          await manager.query(`SET LOCAL ROLE "${setOnly}"`);
          expect(
            await manager.query(
              "SELECT has_table_privilege(current_user, 'public.audit_logs', 'TRUNCATE') AS permitted",
            ),
          ).toEqual([{ permitted: true }]);
          throw rollback;
        }),
      ).rejects.toBe(rollback);
    });
  },
);
