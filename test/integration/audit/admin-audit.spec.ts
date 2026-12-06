import { randomUUID } from 'node:crypto';
import type { DataSource } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { AdminAuditQueryService } from '../../../project/src/audit/admin-audit-query.service.js';
import {
  AuditCorrelation,
  userAuditContext,
} from '../../../project/src/audit/audit-event.js';
import {
  AuditLogEntity,
  WorkflowActorType,
} from '../../../project/src/audit/audit-log.entity.js';
import { projectAuditEvent } from '../../../project/src/audit/audit-projections.js';
import { AuditService } from '../../../project/src/audit/audit.service.js';
import { auditQuerySchema } from '../../../project/src/audit/dto/admin-audit.dto.js';
import type { AuthenticationContext } from '../../../project/src/auth/auth-request.interface.js';
import { StaffSessionRevalidator } from '../../../project/src/auth/staff-session-revalidator.js';
import { AdminCustomerDisclosureService } from '../../../project/src/customer/admin-customer-disclosure.service.js';
import { AdminAddressReader } from '../../../project/src/geography/services/admin-address-reader.js';
import { CoverageService } from '../../../project/src/geography/services/coverage.service.js';
import { PermissionEntity } from '../../../project/src/permissions/permission.entity.js';
import { PermissionScope } from '../../../project/src/roles/permission-scope.enum.js';
import { RolePermissionEntity } from '../../../project/src/roles/role-permission.entity.js';
import { RoleEntity } from '../../../project/src/roles/role.entity.js';
import { RolesService } from '../../../project/src/roles/roles.service.js';
import { UserEntity } from '../../../project/src/users/user.entity.js';
import { UserStatus } from '../../../project/src/users/user-status.enum.js';
import {
  directoryFixtures as fixture,
  prepareAdminCustomerDatabase,
} from '../../support/admin-customer-fixtures.js';

const auditRequest = () => {
  const id = randomUUID();
  return AuditCorrelation.fromResponse({ getHeader: () => id });
};
const listFilter = {
  from: '2026-04-01T00:00:00Z',
  to: '2026-04-02T00:00:00Z',
  category: 'BUSINESS',
  action: 'DELIVERY_ZONE_STATUS_CHANGED',
  entityType: 'delivery_zone',
  entityId: '23',
  actorId: fixture.admin.id,
};
const targetId = '20000000-0000-4000-8000-000000000001';
const tiedLow = '20000000-0000-4000-8000-000000000011';
const tiedHigh = '20000000-0000-4000-8000-000000000012';
const start = '20000000-0000-4000-8000-000000000019';
const inside = '20000000-0000-4000-8000-000000000020';
const purpose = { purpose: 'AUDIT_REVIEW' } as const;

describe.skipIf(process.env.POSTGRES_TEST_PORT === undefined)(
  'Administrative Audit reads (PostgreSQL)',
  () => {
    let db: DataSource;
    let audit: AdminAuditQueryService;
    let roles: RolesService;
    let staff: Extract<AuthenticationContext, { kind: 'staff-session' }>;
    const writer = new AuditService();
    const sessions = new StaffSessionRevalidator();
    const logs = () => db.getRepository(AuditLogEntity);
    const grants = () => db.getRepository(RolePermissionEntity);
    const list = (filter: object = {}) =>
      audit.listAuditEvents(
        staff,
        auditQuerySchema.parse({ ...listFilter, ...filter }),
      );
    const read = (id: string = targetId, request = auditRequest()) =>
      audit.readAuditDetails(staff, request, id, purpose);

    function zoneEvent(id: string, time: string) {
      return {
        id,
        createdAt: new Date(time),
        action: listFilter.action,
        entityType: 'delivery_zone',
        entityId: '23',
        actorId: fixture.admin.id,
        actorType: WorkflowActorType.USER,
        eventCategory: 'BUSINESS' as const,
        eventVersion: 1,
        requestId: randomUUID(),
        beforeValue: { isServiceable: false },
        afterValue: { isServiceable: true },
      };
    }

    async function grantKey(code: string) {
      const permission = await db
        .getRepository(PermissionEntity)
        .findOneByOrFail({ code });
      return { roleId: staff.account.roleId, permissionId: permission.id };
    }

    beforeAll(async () => {
      const tie = '2026-04-01T15:00:00Z';
      db = await prepareAdminCustomerDatabase(
        'min_ela_admin_audit_test',
        async (historical) => {
          await historical.getRepository(AuditLogEntity).insert({
            id: targetId,
            actorId: fixture.active.id,
            actorType: WorkflowActorType.USER,
            action: 'USER_PROFILE_UPDATED',
            entityType: 'user',
            entityId: fixture.active.id,
            createdAt: new Date(tie),
            afterValue: { changedFields: ['lastName', 'firstName'] },
            actorRef: 'private:actor',
            reasonCode: 'ROLE_CHANGE',
            ipAddress: '192.0.2.12',
          });
        },
      );
      roles = new RolesService(db.getRepository(RoleEntity), grants());
      staff = {
        kind: 'staff-session',
        sessionId: randomUUID(),
        account: await db
          .getRepository(UserEntity)
          .findOneByOrFail({ id: fixture.admin.id }),
      };
      vi.spyOn(sessions, 'assertCurrent').mockImplementation(
        async (manager, authentication) => {
          expect(manager.queryRunner?.isTransactionActive).toBe(true);
          expect(authentication).toBe(staff);
        },
      );
      audit = new AdminAuditQueryService(db, roles, sessions, writer);
      await logs().insert([
        zoneEvent(tiedLow, tie),
        zoneEvent(tiedHigh, tie),
        zoneEvent(start, listFilter.from),
        zoneEvent(randomUUID(), listFilter.to),
        zoneEvent(randomUUID(), '2026-03-31T23:59:59.999Z'),
        { ...zoneEvent(randomUUID(), tie), actorId: fixture.staff.id },
        { ...zoneEvent(randomUUID(), tie), entityId: '24' },
        { ...zoneEvent(randomUUID(), tie), entityType: 'other' },
        { ...zoneEvent(randomUUID(), tie), action: 'OTHER' },
        { ...zoneEvent(randomUUID(), tie), eventCategory: 'SECURITY' },
      ]);
      // Retain the last microsecond inside the exclusive upper bound.
      await logs().insert({
        ...zoneEvent(inside, listFilter.to),
        createdAt: () => "'2026-04-01T23:59:59.999999Z'::timestamptz",
      });
    });

    afterAll(async () => {
      if (db?.isInitialized) await db.destroy();
    });

    it('selects only approved columns and applies the same exact filters and time bounds to count and items', async () => {
      const query = vi.spyOn(db.logger, 'logQuery');
      try {
        const report = await list({ page: 2, limit: 2 });
        expect(report).toMatchObject({
          total: 4,
          page: 2,
          limit: 2,
          totalPages: 2,
        });
        expect(report.items.map(({ id }) => id)).toEqual([tiedLow, start]);
        expect((await list({ limit: 2 })).items.map(({ id }) => id)).toEqual([
          inside,
          tiedHigh,
        ]);
        expect(await list({ page: 1000 })).toMatchObject({
          total: 4,
          items: [],
        });
        expect(await list({ action: '%STATUS_CHANGED' })).toMatchObject({
          total: 0,
          items: [],
        });
        const statements = query.mock.calls.filter(([sql]) =>
          sql.includes('FROM "audit_logs"'),
        );
        const [items, count] = statements;
        const [projection] = items[0].split(' FROM "audit_logs"');
        expect(
          projection
            .replace(/^SELECT /, '')
            .split(', ')
            .sort(),
        ).toEqual([
          '"event"."action" AS "event_action"',
          '"event"."actor_id" AS "event_actor_id"',
          '"event"."actor_type" AS "event_actor_type"',
          '"event"."created_at" AS "event_created_at"',
          '"event"."entity_id" AS "event_entity_id"',
          '"event"."entity_type" AS "event_entity_type"',
          '"event"."event_category" AS "event_event_category"',
          '"event"."event_version" AS "event_event_version"',
          '"event"."id" AS "event_id"',
          '"event"."operation_id" AS "event_operation_id"',
          '"event"."request_id" AS "event_request_id"',
        ]);
        const ordering = items[0].split(' ORDER BY ')[1]?.split(' LIMIT ')[0];
        expect([
          '"event"."created_at" DESC, "event"."id" DESC',
          '"event_created_at" DESC, "event_id" DESC',
        ]).toContain(ordering);
        expect(items[0]).not.toMatch(
          /before_value|after_value|ip_address|actor_ref|reason_code|purpose_code/,
        );
        expect(count[0]).toMatch(/COUNT\(/i);
        expect(count[0].split(' WHERE ')[1]).toBe(
          items[0].split(' WHERE ')[1].split(' ORDER BY ')[0],
        );
        expect(count[1]).toEqual(items[1]);
        expect(Object.keys(report.items[0]).sort()).toEqual([
          'action',
          'actorId',
          'actorType',
          'category',
          'createdAt',
          'entityId',
          'entityType',
          'eventVersion',
          'id',
          'operationId',
          'requestId',
        ]);
      } finally {
        query.mockRestore();
      }
    });

    it('preserves historical null facts, withholds unverified attribution and reason, and commits an independently typed event', async () => {
      const request = auditRequest();
      const original = await logs().findOneByOrFail({ id: targetId });
      const detail = await read(targetId, request);
      expect(detail).toMatchObject({
        event: {
          id: targetId,
          category: null,
          eventVersion: null,
          requestId: null,
          operationId: null,
        },
        actorRef: null,
        reasonCode: null,
        purposeCode: null,
        changes: [{ field: 'changedFields', after: 'firstName,lastName' }],
      });
      const written = await logs().findOneByOrFail({ requestId: request.id });
      expect(written).toMatchObject({
        action: 'AUDIT_DETAILS_DISCLOSED',
        entityType: 'audit_event',
        entityId: targetId,
        actorId: staff.account.id,
        eventVersion: 1,
        eventCategory: 'SECURITY',
        purposeCode: 'AUDIT_DETAIL_READ',
        afterValue: purpose,
        beforeValue: null,
        reasonCode: null,
        actorRef: null,
        ipAddress: null,
      });
      expect(await logs().findOneByOrFail({ id: targetId })).toEqual(original);
      const reread = auditRequest();
      expect(await read(written.id, reread)).toMatchObject({
        purposeCode: 'AUDIT_REVIEW',
        changes: [{ field: 'purpose', after: 'AUDIT_REVIEW' }],
      });
      expect(
        await logs().countBy({ requestId: reread.id, entityId: written.id }),
      ).toBe(1);
    });

    it('uses separate persisted permissions with exact ALL scope', async () => {
      const metadata = await grantKey('audit.read');
      const details = await grantKey('audit.details.read');
      const denied = auditRequest();
      try {
        await grants().delete(metadata);
        await expect(list()).rejects.toMatchObject({ status: 403 });
        await expect(read()).resolves.toMatchObject({
          event: { id: targetId },
        });
        await grants().insert({ ...metadata, scope: PermissionScope.ALL });
        await grants().update(details, { scope: PermissionScope.OWN });
        await expect(read(targetId, denied)).rejects.toMatchObject({
          status: 403,
        });
        expect(await logs().countBy({ requestId: denied.id })).toBe(0);
        await expect(list()).resolves.toMatchObject({ total: 4 });
      } finally {
        await grants().upsert({ ...metadata, scope: PermissionScope.ALL }, [
          'roleId',
          'permissionId',
        ]);
        await grants().update(details, { scope: PermissionScope.ALL });
      }
    });

    it('denies stale actor and session state and distinguishes a missing target after revalidation', async () => {
      const request = auditRequest();
      const users = db.getRepository(UserEntity);
      try {
        await users.update(staff.account.id, { status: UserStatus.SUSPENDED });
        await expect(read(targetId, request)).rejects.toMatchObject({
          status: 403,
        });
        await expect(list()).rejects.toMatchObject({ status: 403 });
      } finally {
        await users.update(staff.account.id, { status: UserStatus.ACTIVE });
      }
      const revalidator = new StaffSessionRevalidator();
      const readCurrent = vi.spyOn(revalidator, 'readCurrent');
      const query = vi.spyOn(db.logger, 'logQuery');
      try {
        vi.spyOn(sessions, 'assertCurrent').mockImplementationOnce(
          (manager, session) => revalidator.assertCurrent(manager, session),
        );
        await expect(read(targetId, request)).rejects.toMatchObject({
          status: 403,
        });
        expect(readCurrent).toHaveBeenCalledTimes(1);
        expect(
          query.mock.calls.some(([sql]) => sql.includes('"audit_logs"')),
        ).toBe(false);
      } finally {
        query.mockRestore();
      }
      await expect(read(randomUUID(), request)).rejects.toMatchObject({
        status: 404,
      });
      expect(await logs().countBy({ requestId: request.id })).toBe(0);
    });

    it.each(['foreign key', 'insert guard'] as const)(
      'withholds details and rolls back the successful insert on a real Audit %s failure',
      async (failure) => {
        const request = auditRequest();
        const original = writer.append.bind(writer);
        const insert = vi
          .spyOn(writer, 'append')
          .mockImplementationOnce(async (manager, event) => {
            await original(manager, event);
            if (failure === 'insert guard') {
              await manager.insert(AuditLogEntity, {
                ...projectAuditEvent(event),
                purposeCode: null,
              });
              return;
            }
            if (event.action !== 'AUDIT_DETAILS_DISCLOSED')
              throw new Error('Expected a USER audit fixture');
            await original(manager, {
              ...event,
              ...userAuditContext(randomUUID(), request),
            });
          });
        try {
          await expect(read(targetId, request)).rejects.toMatchObject({
            driverError: {
              code: failure === 'insert guard' ? '23514' : '23503',
            },
          });
          expect(await logs().countBy({ requestId: request.id })).toBe(0);
        } finally {
          insert.mockRestore();
        }
      },
    );

    it('holds current actor and exact permission locks while the disclosure transaction runs', async () => {
      const grant = await grantKey('audit.details.read');
      vi.mocked(sessions.assertCurrent).mockImplementationOnce(async () => {
        const fixtures = [
          (manager: DataSource['manager']) =>
            manager
              .getRepository(UserEntity)
              .createQueryBuilder('account')
              .where({ id: staff.account.id }),
          (manager: DataSource['manager']) =>
            manager
              .getRepository(RolePermissionEntity)
              .createQueryBuilder('grant')
              .where(grant),
        ];
        for (const lookup of fixtures) {
          await expect(
            db.transaction(async (manager) => {
              await lookup(manager)
                .setLock('pessimistic_write')
                .setOnLocked('nowait')
                .getOne();
            }),
          ).rejects.toMatchObject({ driverError: { code: '55P03' } });
        }
      });
      await expect(read()).resolves.toMatchObject({ event: { id: targetId } });
    });

    it('remains compatible with typed Customer disclosure and keeps the public classification', async () => {
      const customer = new AdminCustomerDisclosureService(
        db,
        roles,
        sessions,
        new AdminAddressReader(new CoverageService()),
        writer,
      );
      const request = auditRequest();
      await expect(
        customer.revealCustomerContact(staff, request, fixture.active.id, {
          purpose: 'CUSTOMER_SUPPORT',
        }),
      ).resolves.toMatchObject({ email: fixture.active.email });
      const stored = await logs().findOneByOrFail({ requestId: request.id });
      expect(stored.purposeCode).toBe('CUSTOMER_CONTACT_REVEAL');
      expect(await read(stored.id)).toMatchObject({
        reasonCode: null,
        purposeCode: 'CUSTOMER_SUPPORT',
        changes: [{ field: 'purpose', after: 'CUSTOMER_SUPPORT' }],
      });
    });

    it('documents how a write from another connection shifts adjacent offset pages', async () => {
      const first = await list({ limit: 2 });
      await logs().insert({
        ...zoneEvent(randomUUID(), listFilter.to),
        createdAt: () => "'2026-04-01T23:59:59.999999Z'::timestamptz",
        id: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
      });
      const second = await list({ page: 2, limit: 2 });
      expect(first.items.map(({ id }) => id)).toEqual([inside, tiedHigh]);
      expect(second.items.map(({ id }) => id)).toEqual([tiedHigh, tiedLow]);
      expect(second.total).toBe(first.total + 1);
    });
  },
);
