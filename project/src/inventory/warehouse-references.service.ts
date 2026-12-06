import {
  ConflictException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { QueryFailedError } from 'typeorm';
import type { EntityManager, Repository } from 'typeorm';
import type { z } from 'zod';
import { userAuditContext, type AuditRequest } from '../audit/audit-event.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthenticationContext } from '../auth/auth-request.interface.js';
import { lockAdminEligibility } from '../auth/staff-security/admin-eligibility-lock.js';
import {
  GeographyAccessService,
  requireGeographyStaffSession,
} from '../geography/services/geography-access.service.js';
import { Area } from '../geography/entities/area.entity.js';
import {
  IdempotencyService,
  WAREHOUSE_CREATE_SCOPE,
  WAREHOUSE_EDIT_SCOPE,
  WAREHOUSE_ELIGIBILITY_SCOPE,
} from '../idempotency/idempotency.service.js';
import { PermissionRegistry } from '../permissions/permission-registry.js';
import { StaffRecords } from '../staff-records/staff-records.module.js';
import type {
  warehouseCreate,
  warehouseEdit,
  warehouseEligibility,
  warehouseQuery,
} from './admin-warehouses.controller.js';
import { WarehouseEntity } from './entities/warehouse.entity.js';
import { BusinessException } from '../common/exceptions/business.exception.js';

function warehouseView(row: WarehouseEntity) {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    areaId: row.areaId,
    addressLine: row.addressLine,
    latitude: row.latitude === null ? null : Number(row.latitude),
    longitude: row.longitude === null ? null : Number(row.longitude),
    isActive: row.isActive,
    isStaffAssignmentEligible: row.isStaffAssignmentEligible,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
type WarehouseView = ReturnType<typeof warehouseView>;
type Scope =
  | typeof WAREHOUSE_CREATE_SCOPE
  | typeof WAREHOUSE_EDIT_SCOPE
  | typeof WAREHOUSE_ELIGIBILITY_SCOPE;
type Mutation = (
  manager: EntityManager,
  actorId: string,
  row: WarehouseEntity | null,
) => Promise<WarehouseView>;

@Injectable()
export class WarehouseReferences {
  constructor(
    @InjectRepository(WarehouseEntity)
    private readonly warehouses: Repository<WarehouseEntity>,
    private readonly idempotency: IdempotencyService,
    private readonly access: GeographyAccessService,
    private readonly audit: AuditService,
    private readonly staff: StaffRecords,
  ) {}

  async list({ page, limit, ...where }: z.infer<typeof warehouseQuery>) {
    const [rows, total] = await this.warehouses.findAndCount({
      where,
      order: { createdAt: 'DESC', id: 'DESC' },
      skip: (page - 1) * limit,
      take: limit,
    });
    return {
      items: rows.map(warehouseView),
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  async get(id: string) {
    const row = await this.warehouses.findOneBy({ id });
    if (!row) throw new NotFoundException('Warehouse was not found');
    return warehouseView(row);
  }

  async create(
    input: z.infer<typeof warehouseCreate>,
    key: string | undefined,
    authentication: AuthenticationContext | undefined,
    request: AuditRequest,
  ) {
    const { code, name, addressLine, areaId, latitude, longitude } = input;
    try {
      return await this.mutate(
        WAREHOUSE_CREATE_SCOPE,
        null,
        key,
        authentication,
        [
          code,
          name,
          addressLine,
          areaId,
          String(latitude ?? null),
          String(longitude ?? null),
        ],
        async (manager, actorId) => {
          await this.requireArea(manager, areaId);
          const row = await manager.save(WarehouseEntity, {
            code,
            name,
            addressLine,
            areaId,
            latitude: latitude == null ? null : latitude.toFixed(6),
            longitude: longitude == null ? null : longitude.toFixed(6),
            isActive: false,
            isStaffAssignmentEligible: false,
          });
          await this.audit.append(manager, {
            ...userAuditContext(actorId, request),
            eventCategory: 'BUSINESS',
            entityType: 'warehouse',
            entityId: row.id,
            action: 'WAREHOUSE_CREATED',
            afterValue: { isActive: false, isStaffAssignmentEligible: false },
          });
          return warehouseView(row);
        },
      );
    } catch (error) {
      if (
        error instanceof QueryFailedError &&
        (error.driverError as { constraint?: string }).constraint ===
          'UQ_warehouses_code'
      )
        throw new ConflictException('Warehouse code is already in use');
      throw error;
    }
  }

  edit(
    id: string,
    input: z.infer<typeof warehouseEdit>,
    key: string | undefined,
    authentication: AuthenticationContext | undefined,
    request: AuditRequest,
  ) {
    return this.mutate(
      WAREHOUSE_EDIT_SCOPE,
      id,
      key,
      authentication,
      [id, input.name ?? '', input.addressLine ?? ''],
      async (manager, actorId, row) => {
        if (!row) throw new NotFoundException('Warehouse was not found');
        const changedFields = (['name', 'addressLine'] as const).filter(
          (field) => input[field] !== undefined && input[field] !== row[field],
        );
        if (!changedFields.length) return warehouseView(row);
        await manager.update(WarehouseEntity, id, {
          ...input,
          updatedAt: () => 'greatest(clock_timestamp(), updated_at)',
        });
        await this.audit.append(manager, {
          ...userAuditContext(actorId, request),
          eventCategory: 'BUSINESS',
          entityType: 'warehouse',
          entityId: id,
          action: 'WAREHOUSE_DESCRIPTION_UPDATED',
          afterValue: { changedFields },
        });
        return warehouseView(
          await manager.findOneByOrFail(WarehouseEntity, { id }),
        );
      },
    );
  }

  setEligibility(
    id: string,
    input: z.infer<typeof warehouseEligibility>,
    key: string | undefined,
    authentication: AuthenticationContext | undefined,
    request: AuditRequest,
  ) {
    const { isStaffAssignmentEligible, reason } = input;
    return this.mutate(
      WAREHOUSE_ELIGIBILITY_SCOPE,
      id,
      key,
      authentication,
      [id, String(isStaffAssignmentEligible), reason],
      async (manager, actorId, row) => {
        if (!row) throw new NotFoundException('Warehouse was not found');
        if (row.isStaffAssignmentEligible === isStaffAssignmentEligible)
          return warehouseView(row);
        if (isStaffAssignmentEligible) {
          await this.assertAssignmentReference(manager, row);
        } else if (await this.staff.hasActiveAssignment(manager, id)) {
          throw new BusinessException(
            'WAREHOUSE_ASSIGNMENT_CONFLICT',
            'Warehouse has active Staff assignments',
            HttpStatus.CONFLICT,
          );
        }
        await manager.update(WarehouseEntity, id, {
          isStaffAssignmentEligible,
          updatedAt: () => 'greatest(clock_timestamp(), updated_at)',
        });
        await this.audit.append(manager, {
          ...userAuditContext(actorId, request),
          eventCategory: 'BUSINESS',
          entityType: 'warehouse',
          entityId: id,
          action: 'WAREHOUSE_ELIGIBILITY_CHANGED',
          reasonCode: 'ELIGIBILITY_CHANGE',
          beforeValue: {
            isStaffAssignmentEligible: row.isStaffAssignmentEligible,
          },
          afterValue: { isStaffAssignmentEligible, reason },
        });
        return warehouseView(
          await manager.findOneByOrFail(WarehouseEntity, { id }),
        );
      },
    );
  }

  async lockAssignmentRows(manager: EntityManager, ids: string[]) {
    if (ids.length)
      await manager.query(
        'SELECT id FROM warehouses WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE',
        [ids],
      );
  }

  // Assignment writers acquire this warehouse lock before onboarding and accounts.
  async lockAssignableWarehouse(manager: EntityManager, id: string) {
    const warehouse = await manager.findOne(WarehouseEntity, {
      where: { id },
      lock: { mode: 'pessimistic_write' },
    });
    if (!warehouse?.isStaffAssignmentEligible)
      throw new BusinessException(
        'WAREHOUSE_INELIGIBLE',
        'Warehouse is not eligible for Staff assignment',
        HttpStatus.CONFLICT,
      );
    await this.assertAssignmentReference(manager, warehouse);
    return warehouse.id;
  }

  private async assertAssignmentReference(
    manager: EntityManager,
    row: WarehouseEntity,
  ) {
    await this.requireArea(manager, row.areaId);
    if (
      row.latitude === null ||
      row.longitude === null ||
      !Number.isFinite(Number(row.latitude)) ||
      Math.abs(Number(row.latitude)) > 90 ||
      !Number.isFinite(Number(row.longitude)) ||
      Math.abs(Number(row.longitude)) > 180
    )
      throw new ConflictException(
        'Warehouse requires valid paired coordinates',
      );
  }

  private async mutate(
    scope: Scope,
    id: string | null,
    key: string | undefined,
    authentication: AuthenticationContext | undefined,
    fingerprint: string[],
    mutation: Mutation,
  ) {
    const session = requireGeographyStaffSession(authentication);
    const request = this.idempotency.identifyForUser(
      session.account.id,
      scope,
      key,
      fingerprint,
    );
    return this.warehouses.manager.transaction(
      'READ COMMITTED',
      async (manager) => {
        if (scope === WAREHOUSE_ELIGIBILITY_SCOPE)
          await lockAdminEligibility(manager);
        const receipt = await this.idempotency.begin(manager, request);
        const row =
          id === null
            ? null
            : await manager.getRepository(WarehouseEntity).findOne({
                where: { id },
                lock: { mode: 'pessimistic_write' },
              });
        if (id && row && scope === WAREHOUSE_ELIGIBILITY_SCOPE)
          await this.staff.lockAssignmentAccounts(
            manager,
            id,
            session.account.id,
          );
        const create = scope === WAREHOUSE_CREATE_SCOPE;
        const actorId = await this.access.requireCurrentAdmin(
          manager,
          authentication,
          create
            ? PermissionRegistry.WAREHOUSES_CREATE.code
            : PermissionRegistry.WAREHOUSES_UPDATE.code,
        );
        this.idempotency.assertMatchingRequest(receipt, request);
        const replay = this.idempotency.response<WarehouseView>(receipt);
        if (replay) return replay.body;
        const result = await mutation(manager, actorId, row);
        await this.idempotency.complete(
          manager,
          receipt.id,
          actorId,
          create ? 201 : 200,
          result,
        );
        return result;
      },
    );
  }

  private async requireArea(manager: EntityManager, id: string) {
    const area = await manager.getRepository(Area).findOne({
      where: { id },
      lock: { mode: 'for_key_share' },
    });
    if (!area) throw new NotFoundException('Area was not found');
  }
}
