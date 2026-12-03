import { randomUUID } from 'node:crypto';
import type { DataSource } from 'typeorm';
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import {
  AuditLogEntity,
  WorkflowActorType,
} from '../../../src/audit/audit-log.entity.js';
import { AuditService } from '../../../src/audit/audit.service.js';
import { Area } from '../../../src/geography/entities/area.entity.js';
import { DeliveryZone } from '../../../src/geography/entities/delivery-zone.entity.js';
import { Governorate } from '../../../src/geography/entities/governorate.entity.js';
import { AreasService } from '../../../src/geography/services/areas.service.js';
import { CoverageService } from '../../../src/geography/services/coverage.service.js';
import { DeliveryZonesService } from '../../../src/geography/services/delivery-zones.service.js';
import { GovernoratesService } from '../../../src/geography/services/governorates.service.js';
import { GeographicValidator } from '../../../src/geography/validators/geographic.validator.js';
import { RoleCode } from '../../../src/roles/role-code.enum.js';
import { RoleEntity } from '../../../src/roles/role.entity.js';
import { UserEntity } from '../../../src/users/user.entity.js';
import { migrateTestDatabase } from '../../support/postgres.js';

describe.skipIf(process.env.POSTGRES_TEST_PORT === undefined)(
  'Geography audit (PostgreSQL)',
  () => {
    let db: DataSource;
    let governorates: GovernoratesService;
    let zones: DeliveryZonesService;
    let areas: AreasService;
    const audit = new AuditService();
    const actorId = randomUUID();
    const context = () => ({ actorId, requestId: randomUUID() });
    let governorateCode = 65;
    let areaId = 9007199254740993n;

    const governorateRows = () => db.getRepository(Governorate);
    const zoneRows = () => db.getRepository(DeliveryZone);
    const areaRows = () => db.getRepository(Area);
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
      governorates = new GovernoratesService(governorateRows(), db, audit);
      zones = new DeliveryZonesService(zoneRows(), db, audit);
      areas = new AreasService(
        areaRows(),
        governorateRows(),
        db,
        new CoverageService(),
        new GeographicValidator(),
        audit,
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
      const metadata = { actorType: WorkflowActorType.USER, ipAddress: null };
      expect(await events(governorateRequest.requestId)).toMatchObject([
        {
          ...governorateRequest,
          ...metadata,
          action: 'GOVERNORATE_STATUS_CHANGED',
          entityType: 'governorate',
          entityId: String(governorate.id),
        },
      ]);
      expect(await events(createRequest.requestId)).toMatchObject([
        {
          ...createRequest,
          ...metadata,
          action: 'DELIVERY_ZONE_CREATED',
          entityType: 'delivery_zone',
          entityId: String(zone.id),
        },
      ]);
      expect(await events(zoneRequest.requestId)).toMatchObject([
        {
          ...zoneRequest,
          ...metadata,
          action: 'DELIVERY_ZONE_STATUS_CHANGED',
          entityType: 'delivery_zone',
          entityId: String(zone.id),
        },
      ]);
      for (const [requestId, beforeValue, afterValue] of [
        [governorateRequest.requestId, { isActive: false }, { isActive: true }],
        [createRequest.requestId, null, { name, isServiceable: false }],
        [
          zoneRequest.requestId,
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
      const assignmentEvents = await events(assignment.requestId);
      expect(
      assignmentEvents.map(({ id: _id, createdAt: _createdAt, ...event }) => event),
      ).toEqual([
        {
          ...assignment,
          actorType: WorkflowActorType.USER,
          ipAddress: null,
          action: 'AREA_DELIVERY_ZONE_ASSIGNMENT_CHANGED',
          entityType: 'area',
          entityId: first,
          beforeValue: { deliveryZoneId: null },
          afterValue: { deliveryZoneId: zone.id },
        },
        {
          ...assignment,
          actorType: WorkflowActorType.USER,
          ipAddress: null,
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
      expect(await events(detachment.requestId)).toMatchObject([
        {
          ...detachment,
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
      expect(await events(noOp.requestId)).toEqual([]);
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
      expect(await events(request.requestId)).toEqual([]);
    });

    it.each([
      'governorate status',
      'zone creation',
      'zone status',
      'bulk assignment',
    ] as const)(
      'rolls back %s and inserted audit rows when append throws',
      async (operation) => {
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
        let insertions = 0;
        vi.spyOn(audit, 'append').mockImplementation(async (manager, event) => {
          await append(manager, event);
          if (++insertions === failOnCall) throw failure;
        });

        await expect(mutations[operation]()).rejects.toBe(failure);
        expect(insertions).toBe(failOnCall);
        expect(await events(request.requestId)).toEqual([]);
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
        ...(await events(first.requestId)),
        ...(await events(second.requestId)),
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
      expect(await events(earlier.requestId)).toMatchObject(
        [first, second].map((entityId) => ({
          entityId,
          beforeValue: { deliveryZoneId: null },
          afterValue: { deliveryZoneId: earlierZoneId },
        })),
      );
      expect(await events(later.requestId)).toMatchObject(
        [first, second].map((entityId) => ({
          entityId,
          beforeValue: { deliveryZoneId: earlierZoneId },
          afterValue: { deliveryZoneId: lastZoneId },
        })),
      );
    });
  },
);
