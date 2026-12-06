import { ForbiddenException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { DataSource, EntityManager } from 'typeorm';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import {
  AuditLogEntity,
  WorkflowActorType,
} from '../../../project/src/audit/audit-log.entity.js';
import { AuditCorrelation } from '../../../project/src/audit/audit-event.js';
import { projectAuditEvent } from '../../../project/src/audit/audit-projections.js';
import { StaffSessionRevalidator } from '../../../project/src/auth/staff-session-revalidator.js';
import type { AuthenticationContext } from '../../../project/src/auth/auth-request.interface.js';
import { AuditService } from '../../../project/src/audit/audit.service.js';
import { Area } from '../../../project/src/geography/entities/area.entity.js';
import { DeliveryZone } from '../../../project/src/geography/entities/delivery-zone.entity.js';
import { Governorate } from '../../../project/src/geography/entities/governorate.entity.js';
import { IdempotencyKeyEntity } from '../../../project/src/idempotency/idempotency-key.entity.js';
import {
  DELIVERY_ZONE_RENAME_SCOPE,
  IdempotencyService,
} from '../../../project/src/idempotency/idempotency.service.js';
import { PermissionEntity } from '../../../project/src/permissions/permission.entity.js';
import { PermissionScope } from '../../../project/src/roles/permission-scope.enum.js';
import { RolePermissionEntity } from '../../../project/src/roles/role-permission.entity.js';
import { RolesService } from '../../../project/src/roles/roles.service.js';
import type { UsersService } from '../../../project/src/users/users.service.js';
import { UserStatus } from '../../../project/src/users/user-status.enum.js';
import { GeographyAccessService } from '../../../project/src/geography/services/geography-access.service.js';
import { AreasService } from '../../../project/src/geography/services/areas.service.js';
import { CoverageService } from '../../../project/src/geography/services/coverage.service.js';
import { DeliveryZonesService } from '../../../project/src/geography/services/delivery-zones.service.js';
import { GovernoratesService } from '../../../project/src/geography/services/governorates.service.js';
import { GeographicValidator } from '../../../project/src/geography/validators/geographic.validator.js';
import { RoleCode } from '../../../project/src/roles/role-code.enum.js';
import { RoleEntity } from '../../../project/src/roles/role.entity.js';
import { UserEntity } from '../../../project/src/users/user.entity.js';
import { migrateTestDatabase } from '../../support/postgres.js';

describe.skipIf(process.env.POSTGRES_TEST_PORT === undefined)(
  'Geography audit (PostgreSQL)',
  () => {
    let db: DataSource;
    let governorates: GovernoratesService;
    let zones: DeliveryZonesService;
    let areas: AreasService;
    const audit = new AuditService();
    const idempotency = new IdempotencyService();
    const sessions = new StaffSessionRevalidator();
    const actorId = randomUUID();
    const sessionId = randomUUID();
    let admin: UserEntity;
    const context = () => ({
      authentication: {
        kind: 'staff-session',
        sessionId,
        account: admin,
      } as const,
      request: AuditCorrelation.fromResponse({ getHeader: () => randomUUID() }),
    });
    let governorateCode = 65;
    let areaId = 9007199254740993n;

    const governorateRows = () => db.getRepository(Governorate);
    const zoneRows = () => db.getRepository(DeliveryZone);
    const areaRows = () => db.getRepository(Area);
    const metadata = {
      actorType: WorkflowActorType.USER,
      actorRef: null,
      eventCategory: 'BUSINESS',
      eventVersion: 1,
      operationId: null,
      reasonCode: null,
      purposeCode: null,
      ipAddress: null,
    };
    const events = (requestId: string) =>
      db.getRepository(AuditLogEntity).find({
        where: { requestId },
        order: { entityId: 'ASC' },
      });

    beforeAll(async () => {
      ({ db } = await migrateTestDatabase('min_ela_geography_audit_test'));
      const role = await db
        .getRepository(RoleEntity)
        .findOneByOrFail({ code: RoleCode.ADMIN });
      await db.getRepository(UserEntity).insert({
        id: actorId,
        roleId: role.id,
        auth0Id: 'auth0|geography-audit-fixture',
        email: 'geography-audit@example.test',
        phone: '+963940000001',
        firstName: 'Audit',
        lastName: 'Fixture',
      });
      admin = await db.getRepository(UserEntity).findOneOrFail({
        where: { id: actorId },
        relations: { role: true },
      });
      const roles = new RolesService(
        db.getRepository(RoleEntity),
        db.getRepository(RolePermissionEntity),
      );
      const access = new GeographyAccessService(
        {} as UsersService,
        roles,
        sessions,
      );
      governorates = new GovernoratesService(
        governorateRows(),
        db,
        audit,
        access,
      );
      zones = new DeliveryZonesService(
        zoneRows(),
        db,
        audit,
        access,
        idempotency,
      );
      areas = new AreasService(
        areaRows(),
        governorateRows(),
        db,
        new CoverageService(),
        new GeographicValidator(),
        audit,
        access,
      );
    });

    beforeEach(() => {
      vi.spyOn(sessions, 'assertCurrent').mockImplementation(
        async (
          manager: EntityManager,
          session: Extract<AuthenticationContext, { kind: 'staff-session' }>,
        ) => {
          expect(manager.queryRunner?.isTransactionActive).toBe(true);
          expect(session.sessionId).toBe(sessionId);
          expect(session.account.id).toBe(actorId);
        },
      );
    });
    afterEach(() => vi.restoreAllMocks());

    afterAll(async () => {
      if (db?.isInitialized) await db.destroy();
    });

    const newGovernorate = (isActive = false) =>
      governorateRows().save({
        name: randomUUID(),
        code: `SY-Z${String.fromCharCode(governorateCode++)}`,
        isActive,
      });
    const newZone = (isServiceable = false) =>
      zoneRows().save({ name: randomUUID(), isServiceable });
    async function newArea(
      governorateId: number,
      deliveryZoneId: number | null = null,
    ) {
      const id = String(areaId++);
      await areaRows().insert({
        id,
        name: randomUUID(),
        governorateId,
        deliveryZoneId,
      });
      return id;
    }

    it('persists the three governorate and zone events with allowlisted snapshots', async () => {
      const governorate = await newGovernorate();
      const governorateRequest = context();
      expect(
        await governorates.changeStatus(
          governorate.id,
          { isActive: true },
          governorateRequest,
        ),
      ).toMatchObject({ id: governorate.id, isActive: true });
      const createRequest = context();
      const name = 'Audited zone';
      const zone = await zones.create({ name }, createRequest);
      expect(zone.isServiceable).toBe(false);
      const zoneRequest = context();
      expect(
        await zones.changeStatus(zone.id, { isServiceable: true }, zoneRequest),
      ).toMatchObject({ id: zone.id, isServiceable: true });

      expect(
        await governorateRows().findOneByOrFail({ id: governorate.id }),
      ).toMatchObject({ isActive: true });
      expect(await zoneRows().findOneByOrFail({ id: zone.id })).toMatchObject({
        name,
        isServiceable: true,
      });
      expect(await events(governorateRequest.request.id)).toMatchObject([
        {
          actorId,
          requestId: governorateRequest.request.id,
          ...metadata,
          action: 'GOVERNORATE_STATUS_CHANGED',
          entityType: 'governorate',
          entityId: String(governorate.id),
        },
      ]);
      expect(await events(createRequest.request.id)).toMatchObject([
        {
          actorId,
          requestId: createRequest.request.id,
          ...metadata,
          action: 'DELIVERY_ZONE_CREATED',
          entityType: 'delivery_zone',
          entityId: String(zone.id),
        },
      ]);
      expect(await events(zoneRequest.request.id)).toMatchObject([
        {
          actorId,
          requestId: zoneRequest.request.id,
          ...metadata,
          action: 'DELIVERY_ZONE_STATUS_CHANGED',
          entityType: 'delivery_zone',
          entityId: String(zone.id),
        },
      ]);
      for (const [requestId, beforeValue, afterValue] of [
        [
          governorateRequest.request.id,
          { isActive: false },
          { isActive: true },
        ],
        [createRequest.request.id, null, { name, isServiceable: false }],
        [
          zoneRequest.request.id,
          { isServiceable: false },
          { isServiceable: true },
        ],
      ] as const) {
        const [event] = await events(requestId);
        expect(event.beforeValue).toEqual(beforeValue);
        expect(event.afterValue).toEqual(afterValue);
      }
    });

    it('audits each changed bigint area, including unassignment, and skips unchanged areas', async () => {
      const governorate = await newGovernorate(true);
      const zone = await newZone(true);
      const otherZone = await newZone(true);
      const first = await newArea(governorate.id);
      const second = await newArea(governorate.id, zone.id);
      const third = await newArea(governorate.id, otherZone.id);
      const assignment = context();
      const result = await areas.assignDeliveryZone(
        { areaIds: [third, second, first], deliveryZoneId: zone.id },
        assignment,
      );
      expect(
        result.map(({ id, deliveryZoneId, isCovered }) => [
          id,
          deliveryZoneId,
          isCovered,
        ]),
      ).toEqual([
        [first, zone.id, true],
        [second, zone.id, true],
        [third, zone.id, true],
      ]);
      const assignmentEvents = await events(assignment.request.id);
      expect(
        assignmentEvents.map(
          ({ id: _id, createdAt: _createdAt, ...event }) => event,
        ),
      ).toEqual([
        {
          actorId,
          requestId: assignment.request.id,
          ...metadata,
          action: 'AREA_DELIVERY_ZONE_ASSIGNMENT_CHANGED',
          entityType: 'area',
          entityId: first,
          beforeValue: { deliveryZoneId: null },
          afterValue: { deliveryZoneId: zone.id },
        },
        {
          actorId,
          requestId: assignment.request.id,
          ...metadata,
          action: 'AREA_DELIVERY_ZONE_ASSIGNMENT_CHANGED',
          entityType: 'area',
          entityId: third,
          beforeValue: { deliveryZoneId: otherZone.id },
          afterValue: { deliveryZoneId: zone.id },
        },
      ]);

      const detachment = context();
      expect(
        await areas.assignDeliveryZone(
          { areaIds: [first], deliveryZoneId: null },
          detachment,
        ),
      ).toMatchObject([{ id: first, deliveryZoneId: null, isCovered: false }]);
      expect(await areaRows().findOneByOrFail({ id: first })).toMatchObject({
        deliveryZoneId: null,
      });
      expect(await events(detachment.request.id)).toMatchObject([
        {
          actorId,
          requestId: detachment.request.id,
          entityId: first,
          beforeValue: { deliveryZoneId: zone.id },
          afterValue: { deliveryZoneId: null },
        },
      ]);

      const noOp = context();
      await governorates.changeStatus(governorate.id, { isActive: true }, noOp);
      await zones.changeStatus(zone.id, { isServiceable: true }, noOp);
      await areas.assignDeliveryZone(
        { areaIds: [first], deliveryZoneId: null },
        noOp,
      );
      expect(await events(noOp.request.id)).toEqual([]);
    });

    it('rejects missing records and database-invalid writes without auditing or partially updating areas', async () => {
      const request = context();
      const governorate = await newGovernorate();
      const zone = await newZone();
      const area = await newArea(governorate.id);
      const missingId = 2147483647;
      const missingArea = '9223372036854775807';
      await expect(
        governorates.changeStatus(missingId, { isActive: true }, request),
      ).rejects.toMatchObject({ code: 'GOVERNORATE_NOT_FOUND' });
      await expect(
        zones.changeStatus(missingId, { isServiceable: true }, request),
      ).rejects.toMatchObject({ code: 'DELIVERY_ZONE_NOT_FOUND' });
      await expect(
        areas.assignDeliveryZone(
          { areaIds: [area], deliveryZoneId: missingId },
          request,
        ),
      ).rejects.toMatchObject({ code: 'DELIVERY_ZONE_NOT_FOUND' });
      await expect(
        areas.assignDeliveryZone(
          { areaIds: [area, missingArea], deliveryZoneId: zone.id },
          request,
        ),
      ).rejects.toMatchObject({
        code: 'AREAS_NOT_FOUND',
        details: [{ areaIds: [missingArea] }],
      });
      await expect(
        zones.create({ name: zone.name }, request),
      ).rejects.toMatchObject({ code: 'DELIVERY_ZONE_NAME_ALREADY_EXISTS' });
      await expect(zones.create({ name: ' ' }, request)).rejects.toMatchObject({
        code: '23514',
      });
      expect(await areaRows().findOneByOrFail({ id: area })).toMatchObject({
        deliveryZoneId: null,
      });
      expect(await zoneRows().countBy({ name: zone.name })).toBe(1);
      expect(await events(request.request.id)).toEqual([]);
    });

    it.each(
      (
        [
          'governorate status',
          'zone creation',
          'zone status',
          'bulk assignment',
        ] as const
      ).flatMap((operation) => [
        { operation, fault: 'database FK failure' },
        { operation, fault: 'insert guard rejection' },
        { operation, fault: 'error after insert' },
      ]),
    )(
      'rolls back $operation and any inserted audit rows on $fault',
      async ({ operation, fault }) => {
        const request = context();
        const governorate = await newGovernorate();
        const zone = await newZone();
        const first = await newArea(governorate.id);
        const second = await newArea(governorate.id);
        const name = randomUUID();
        const mutations = {
          'governorate status': () =>
            governorates.changeStatus(
              governorate.id,
              { isActive: true },
              request,
            ),
          'zone creation': () => zones.create({ name }, request),
          'zone status': () =>
            zones.changeStatus(zone.id, { isServiceable: true }, request),
          'bulk assignment': () =>
            areas.assignDeliveryZone(
              { areaIds: [second, first], deliveryZoneId: zone.id },
              request,
            ),
        };
        const append = audit.append.bind(audit);
        const failure = new Error('Injected audit failure after insert');
        const failOnCall = operation === 'bulk assignment' ? 2 : 1;
        let attempts = 0;
        vi.spyOn(audit, 'append').mockImplementation(async (manager, event) => {
          const failing = ++attempts === failOnCall;
          if (failing && fault === 'database FK failure') {
            if (
              event.action !== 'GOVERNORATE_STATUS_CHANGED' &&
              event.action !== 'DELIVERY_ZONE_CREATED' &&
              event.action !== 'DELIVERY_ZONE_STATUS_CHANGED' &&
              event.action !== 'AREA_DELIVERY_ZONE_ASSIGNMENT_CHANGED'
            )
              throw new Error('Expected a USER audit fixture');
            return append(manager, {
              ...event,
              principal: {
                type: WorkflowActorType.USER,
                actorId: randomUUID(),
              },
            });
          }
          if (failing && fault === 'insert guard rejection') {
            await manager.insert(AuditLogEntity, {
              ...projectAuditEvent(event),
              requestId: null,
            });
            return;
          }
          await append(manager, event);
          if (failing) throw failure;
        });

        const mutation = mutations[operation]();
        if (fault === 'database FK failure') {
          await expect(mutation).rejects.toMatchObject({
            code: '23503',
            constraint: 'FK_audit_actor',
          });
        } else if (fault === 'insert guard rejection') {
          await expect(mutation).rejects.toMatchObject({
            driverError: {
              code: '23514',
              message: 'Invalid audit correlation',
            },
          });
        } else {
          await expect(mutation).rejects.toBe(failure);
        }
        expect(attempts).toBe(failOnCall);
        expect(await events(request.request.id)).toEqual([]);
        expect(
          await governorateRows().findOneByOrFail({ id: governorate.id }),
        ).toMatchObject({ isActive: false });
        expect(await zoneRows().findOneByOrFail({ id: zone.id })).toMatchObject(
          { isServiceable: false },
        );
        expect(await zoneRows().existsBy({ name })).toBe(false);
        expect(await areaRows().findOneByOrFail({ id: first })).toMatchObject({
          deliveryZoneId: null,
        });
        expect(await areaRows().findOneByOrFail({ id: second })).toMatchObject({
          deliveryZoneId: null,
        });
      },
    );

    it('audits only one change when concurrent requests set the same governorate and zone statuses', async () => {
      const governorate = await newGovernorate();
      const zone = await newZone();
      const first = context();
      const second = context();
      await Promise.all([
        governorates.changeStatus(governorate.id, { isActive: true }, first),
        governorates.changeStatus(governorate.id, { isActive: true }, second),
        zones.changeStatus(zone.id, { isServiceable: true }, first),
        zones.changeStatus(zone.id, { isServiceable: true }, second),
      ]);
      const audits = [
        ...(await events(first.request.id)),
        ...(await events(second.request.id)),
      ];
      expect(audits).toHaveLength(2);
      expect(audits).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            action: 'GOVERNORATE_STATUS_CHANGED',
            beforeValue: { isActive: false },
            afterValue: { isActive: true },
          }),
          expect.objectContaining({
            action: 'DELIVERY_ZONE_STATUS_CHANGED',
            beforeValue: { isServiceable: false },
            afterValue: { isServiceable: true },
          }),
        ]),
      );
    });

    it('serializes competing assignments submitted in opposite area orders', async () => {
      const governorate = await newGovernorate();
      const firstZone = await newZone();
      const secondZone = await newZone();
      const first = await newArea(governorate.id);
      const second = await newArea(governorate.id);
      const firstRequest = context();
      const secondRequest = context();
      await Promise.all([
        areas.assignDeliveryZone(
          { areaIds: [first, second], deliveryZoneId: firstZone.id },
          firstRequest,
        ),
        areas.assignDeliveryZone(
          { areaIds: [second, first], deliveryZoneId: secondZone.id },
          secondRequest,
        ),
      ]);
      const { deliveryZoneId: lastZoneId } = await areaRows().findOneByOrFail({
        id: first,
      });
      expect([firstZone.id, secondZone.id]).toContain(lastZoneId);
      expect(await areaRows().findOneByOrFail({ id: second })).toMatchObject({
        deliveryZoneId: lastZoneId,
      });
      const lastIsFirstRequest = lastZoneId === firstZone.id;
      const [earlier, later] = lastIsFirstRequest
        ? [secondRequest, firstRequest]
        : [firstRequest, secondRequest];
      const earlierZoneId = lastIsFirstRequest ? secondZone.id : firstZone.id;
      expect(await events(earlier.request.id)).toMatchObject(
        [first, second].map((entityId) => ({
          entityId,
          beforeValue: { deliveryZoneId: null },
          afterValue: { deliveryZoneId: earlierZoneId },
        })),
      );
      expect(await events(later.request.id)).toMatchObject(
        [first, second].map((entityId) => ({
          entityId,
          beforeValue: { deliveryZoneId: earlierZoneId },
          afterValue: { deliveryZoneId: lastZoneId },
        })),
      );
    });

    const receiptCount = (key: string, id: number, name: string) => {
      const { requestHash: _requestHash, ...identity } =
        idempotency.identifyForUser(actorId, DELIVERY_ZONE_RENAME_SCOPE, key, [
          String(id),
          name,
        ]);
      return db.getRepository(IdempotencyKeyEntity).countBy(identity);
    };

    it('commits effective rename and one versioned event across concurrent same-key requests, then replays', async () => {
      const previous = await newZone(true);
      const governorate = await newGovernorate(true);
      const area = await newArea(governorate.id, previous.id);
      const name = '\u062f\u0645\u0634\u0642\n\u{1F4E6}';
      const key = randomUUID();
      const first = context();
      const second = context();
      const [result, other] = await Promise.all([
        zones.renameDeliveryZone(previous.id, { name }, key, first),
        zones.renameDeliveryZone(previous.id, { name }, key, second),
      ]);

      expect(result).toEqual(other);
      expect(result).toMatchObject({
        id: previous.id,
        name,
        isServiceable: true,
      });
      expect(
        await zoneRows().findOneByOrFail({ id: previous.id }),
      ).toMatchObject(result);
      expect(await areaRows().findOneByOrFail({ id: area })).toMatchObject({
        deliveryZoneId: previous.id,
        governorateId: governorate.id,
      });
      expect([
        ...(await events(first.request.id)),
        ...(await events(second.request.id)),
      ]).toMatchObject([
        {
          ...metadata,
          action: 'DELIVERY_ZONE_RENAMED',
          actorId,
          entityType: 'delivery_zone',
          entityId: String(previous.id),
          beforeValue: { name: previous.name },
          afterValue: { name },
        },
      ]);
      expect(await receiptCount(key, previous.id, name)).toBe(1);
      await expect(
        zones.renameDeliveryZone(previous.id, { name }, key, context()),
      ).resolves.toEqual(result);
      const different = await newZone();
      await expect(
        zones.renameDeliveryZone(different.id, { name }, key, context()),
      ).rejects.toMatchObject({ code: 'IDEMPOTENCY_KEY_CONFLICT' });

      const noOp = context();
      const noOpKey = randomUUID();
      await expect(
        zones.renameDeliveryZone(previous.id, { name }, noOpKey, noOp),
      ).resolves.toEqual(result);
      expect(await events(noOp.request.id)).toEqual([]);
      expect(await receiptCount(noOpKey, previous.id, name)).toBe(1);
    });

    it('expires completed rename receipts after the existing replay window and permits key reuse', async () => {
      const zone = await newZone();
      const key = randomUUID();
      const name = randomUUID();
      const records = db.getRepository(IdempotencyKeyEntity);
      const { actorKey, scope, requestKey } = idempotency.identifyForUser(
        actorId,
        DELIVERY_ZONE_RENAME_SCOPE,
        key,
        [String(zone.id), name],
      );

      await zones.renameDeliveryZone(zone.id, { name }, key, context());
      const receipt = await records.findOneByOrFail({
        actorKey,
        scope,
        requestKey,
      });
      const day = 24 * 60 * 60 * 1000;
      expect(
        Math.abs(
          receipt.expiresAt.getTime() - receipt.createdAt.getTime() - day,
        ),
      ).toBeLessThan(10_000);

      await records.update(receipt.id, { expiresAt: new Date('2000-01-01') });
      expect(await idempotency.cleanupExpiredRequests(db.manager)).toBe(1);
      const replacement = randomUUID();
      await expect(
        zones.renameDeliveryZone(
          zone.id,
          { name: replacement },
          key,
          context(),
        ),
      ).resolves.toMatchObject({ name: replacement });
      expect(
        await records.findOneByOrFail({ actorKey, scope, requestKey }),
      ).toMatchObject({
        userId: actorId,
        responseStatus: 200,
        responseBody: { name: replacement },
      });
    });

    it('lets the unique constraint choose the winner of a concurrent duplicate name', async () => {
      const [first, second] = await Promise.all([newZone(), newZone()]);
      const name = randomUUID();
      const zoneRequests = [first, second].map((zone) => ({
        zone,
        key: randomUUID(),
        request: context(),
      }));
      const results = await Promise.allSettled(
        zoneRequests.map(({ zone, key, request }) =>
          zones.renameDeliveryZone(zone.id, { name }, key, request),
        ),
      );
      expect(
        results.filter(({ status }) => status === 'fulfilled'),
      ).toHaveLength(1);
      expect(results.find(({ status }) => status === 'rejected')).toMatchObject(
        {
          reason: { code: 'DELIVERY_ZONE_NAME_ALREADY_EXISTS' },
        },
      );
      expect(await zoneRows().countBy({ name })).toBe(1);
      const logs = await Promise.all(
        zoneRequests.map(({ request }) => events(request.request.id)),
      );
      const receipts = await Promise.all(
        zoneRequests.map(({ zone, key }) => receiptCount(key, zone.id, name)),
      );
      expect(logs.flat()).toHaveLength(1);
      expect(receipts.sort((a, b) => a - b)).toEqual([0, 1]);
    });

    it('rolls back rename and receipt after the real M02 Audit trigger rejects the insert', async () => {
      const zone = await newZone();
      const name = randomUUID();
      const key = randomUUID();
      const request = context();
      vi.spyOn(audit, 'append').mockImplementationOnce(
        async (manager, event) => {
          await manager.insert(AuditLogEntity, {
            ...projectAuditEvent(event),
            requestId: null,
          });
        },
      );
      await expect(
        zones.renameDeliveryZone(zone.id, { name }, key, request),
      ).rejects.toMatchObject({
        driverError: { code: '23514', message: 'Invalid audit correlation' },
      });
      expect(await zoneRows().findOneByOrFail({ id: zone.id })).toEqual(zone);
      expect(await events(request.request.id)).toEqual([]);
      expect(await receiptCount(key, zone.id, name)).toBe(0);

      await expect(
        zones.renameDeliveryZone(zone.id, { name }, key, context()),
      ).resolves.toMatchObject({ name });
      expect(await receiptCount(key, zone.id, name)).toBe(1);
    });

    it.each([
      'account inactive',
      'role changed',
      'grant missing',
      'grant scope changed',
      'Staff session revoked',
    ])(
      'denies replay after %s with the original Staff admission',
      async (change) => {
        const request = context();
        const zone = await newZone();
        const name = randomUUID();
        const key = randomUUID();
        await zones.renameDeliveryZone(zone.id, { name }, key, request);
        const users = db.getRepository(UserEntity);
        const grants = db.getRepository(RolePermissionEntity);
        const permission = await db
          .getRepository(PermissionEntity)
          .findOneByOrFail({ code: 'delivery_zones.update' });
        const grant = { roleId: admin.roleId, permissionId: permission.id };
        const customer = await db
          .getRepository(RoleEntity)
          .findOneByOrFail({ code: RoleCode.CUSTOMER });
        const denied = context();
        try {
          switch (change) {
            case 'account inactive':
              await users.update(actorId, { status: UserStatus.SUSPENDED });
              break;
            case 'role changed':
              await users.update(actorId, { roleId: customer.id });
              break;
            case 'grant missing':
              await grants.delete(grant);
              break;
            case 'grant scope changed':
              await grants.update(grant, { scope: PermissionScope.OWN });
              break;
            case 'Staff session revoked':
              vi.mocked(sessions.assertCurrent).mockRejectedValueOnce(
                new ForbiddenException(),
              );
          }
          await expect(
            zones.renameDeliveryZone(zone.id, { name }, key, denied),
          ).rejects.toBeInstanceOf(ForbiddenException);
          expect(await events(denied.request.id)).toEqual([]);
          expect(await receiptCount(key, zone.id, name)).toBe(1);
        } finally {
          await users.update(actorId, {
            status: UserStatus.ACTIVE,
            roleId: admin.roleId,
          });
          await grants.upsert({ ...grant, scope: PermissionScope.ALL }, [
            'roleId',
            'permissionId',
          ]);
        }
      },
    );

    it('holds actor and exact grant locks before attempting a blocked domain row lock', async () => {
      const zone = await newZone();
      const blocker = db.createQueryRunner();
      await blocker.connect();
      await blocker.startTransaction();
      let rename: Promise<unknown> | undefined;
      let timer: ReturnType<typeof setTimeout> | undefined;

      try {
        await blocker.manager.findOneOrFail(DeliveryZone, {
          where: { id: zone.id },
          lock: { mode: 'pessimistic_write' },
        });
        const entered = new Promise<void>((resolve, reject) => {
          timer = setTimeout(
            () =>
              reject(
                new Error(
                  'Staff revalidation did not run while the zone was locked',
                ),
              ),
            2000,
          );
          vi.mocked(sessions.assertCurrent).mockImplementationOnce(async () =>
            resolve(),
          );
        });
        rename = zones.renameDeliveryZone(
          zone.id,
          { name: randomUUID() },
          randomUUID(),
          context(),
        );
        await Promise.race([entered, rename]);
        await expect(
          db.transaction(async (manager) =>
            manager.findOneOrFail(UserEntity, {
              where: { id: actorId },
              lock: { mode: 'pessimistic_write', onLocked: 'nowait' },
            }),
          ),
        ).rejects.toMatchObject({ driverError: { code: '55P03' } });
        const permission = await db
          .getRepository(PermissionEntity)
          .findOneByOrFail({ code: 'delivery_zones.update' });
        await expect(
          db.transaction(async (manager) =>
            manager.findOneOrFail(RolePermissionEntity, {
              where: { roleId: admin.roleId, permissionId: permission.id },
              lock: { mode: 'pessimistic_write', onLocked: 'nowait' },
            }),
          ),
        ).rejects.toMatchObject({ driverError: { code: '55P03' } });
      } finally {
        clearTimeout(timer);
        await blocker.rollbackTransaction();
        await blocker.release();
        await rename;
      }
    });
  },
);
