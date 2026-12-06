import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, QueryFailedError } from 'typeorm';
import type { EntityManager, Repository } from 'typeorm';

import { userAuditContext } from '../../audit/audit-event.js';
import {
  DELIVERY_ZONE_RENAME_SCOPE,
  IdempotencyService,
} from '../../idempotency/idempotency.service.js';
import { AuditService } from '../../audit/audit.service.js';
import { PermissionRegistry as P } from '../../permissions/permission-registry.js';
import {
  GeographyAccessService,
  requireGeographyStaffSession,
  type GeographyMutationContext,
} from './geography-access.service.js';
import { BusinessException } from '../../common/exceptions/business.exception.js';

import { DeliveryZone } from '../entities/delivery-zone.entity.js';

import { CreateDeliveryZoneDto } from '../dto/create-delivery-zone.dto.js';
import { UpdateDeliveryZoneStatusDto } from '../dto/update-delivery-zone-status.dto.js';
import { RenameDeliveryZoneDto } from '../dto/rename-delivery-zone.dto.js';
import { AdminDeliveryZoneView } from '../dto/admin-delivery-zone-view.dto.js';

type RenameReceipt = Omit<AdminDeliveryZoneView, 'createdAt' | 'updatedAt'> & {
  createdAt: string;
  updatedAt: string;
};

@Injectable()
export class DeliveryZonesService {
  constructor(
    @InjectRepository(DeliveryZone)
    private readonly deliveryZoneRepository: Repository<DeliveryZone>,
    private readonly dataSource: DataSource,
    private readonly audit: AuditService,
    private readonly access: GeographyAccessService,
    private readonly idempotency: IdempotencyService,
  ) {}

  async findAll(): Promise<AdminDeliveryZoneView[]> {
    const zones = await this.deliveryZoneRepository.find({
      order: { id: 'ASC' },
    });

    return zones.map((zone) => AdminDeliveryZoneView.from(zone));
  }

  async findById(
    id: number,
    manager?: EntityManager,
  ): Promise<Pick<DeliveryZone, 'id' | 'isServiceable'> | null> {
    const repository = manager
      ? manager.getRepository(DeliveryZone)
      : this.deliveryZoneRepository;
    const zone = await repository.findOne({
      where: { id },
      select: { id: true, isServiceable: true },
    });

    return zone ? { id: zone.id, isServiceable: zone.isServiceable } : null;
  }

  async create(
    dto: CreateDeliveryZoneDto,
    context: GeographyMutationContext,
  ): Promise<AdminDeliveryZoneView> {
    return this.dataSource.transaction('READ COMMITTED', async (manager) => {
      const actorId = await this.access.requireCurrentAdmin(
        manager,
        context.authentication,
        P.DELIVERY_ZONES_CREATE.code,
      );
      const repository = manager.getRepository(DeliveryZone);
      const zone = repository.create({
        name: dto.name,
        isServiceable: false,
      });

      const savedZone = await this.saveUniqueName(repository, zone);

      await this.audit.append(manager, {
        ...userAuditContext(actorId, context.request),
        eventCategory: 'BUSINESS',
        action: 'DELIVERY_ZONE_CREATED',
        entityType: 'delivery_zone',
        entityId: String(savedZone.id),
        afterValue: {
          name: savedZone.name,
          isServiceable: savedZone.isServiceable,
        },
      });

      return AdminDeliveryZoneView.from(savedZone);
    });
  }

  async changeStatus(
    id: number,
    dto: UpdateDeliveryZoneStatusDto,
    context: GeographyMutationContext,
  ): Promise<AdminDeliveryZoneView> {
    return this.dataSource.transaction('READ COMMITTED', async (manager) => {
      const actorId = await this.access.requireCurrentAdmin(
        manager,
        context.authentication,
        P.DELIVERY_ZONES_UPDATE.code,
      );
      const repository = manager.getRepository(DeliveryZone);
      const zone = await this.lockZone(repository, id);

      if (zone.isServiceable === dto.isServiceable) {
        return AdminDeliveryZoneView.from(zone);
      }

      const beforeValue = { isServiceable: zone.isServiceable };
      zone.isServiceable = dto.isServiceable;
      const savedZone = await repository.save(zone);

      await this.audit.append(manager, {
        ...userAuditContext(actorId, context.request),
        eventCategory: 'BUSINESS',
        action: 'DELIVERY_ZONE_STATUS_CHANGED',
        entityType: 'delivery_zone',
        entityId: String(savedZone.id),
        beforeValue,
        afterValue: { isServiceable: savedZone.isServiceable },
      });

      return AdminDeliveryZoneView.from(savedZone);
    });
  }

  async renameDeliveryZone(
    id: number,
    { name }: RenameDeliveryZoneDto,
    key: string | undefined,
    { authentication, request }: GeographyMutationContext,
  ): Promise<AdminDeliveryZoneView> {
    const session = requireGeographyStaffSession(authentication);
    const intent = this.idempotency.identifyForUser(
      session.account.id,
      DELIVERY_ZONE_RENAME_SCOPE,
      key,
      [String(id), name],
    );

    return this.dataSource.transaction('READ COMMITTED', async (manager) => {
      // Public request reservations precede actor and domain locks.
      const record = await this.idempotency.begin(manager, intent);
      const actorId = await this.access.requireCurrentAdmin(
        manager,
        session,
        P.DELIVERY_ZONES_UPDATE.code,
      );

      this.idempotency.assertMatchingRequest(record, intent);
      const replay = this.idempotency.response<RenameReceipt>(record);
      if (replay) {
        if (record.userId !== actorId || replay.status !== HttpStatus.OK) {
          throw new Error('Invalid delivery zone rename receipt');
        }
        return {
          ...replay.body,
          createdAt: new Date(replay.body.createdAt),
          updatedAt: new Date(replay.body.updatedAt),
        };
      }

      const repository = manager.getRepository(DeliveryZone);
      let zone = await this.lockZone(repository, id);
      if (zone.name !== name) {
        const beforeValue = { name: zone.name };
        zone.name = name;
        zone = await this.saveUniqueName(repository, zone);
        await this.audit.append(manager, {
          ...userAuditContext(actorId, request),
          eventCategory: 'BUSINESS',
          action: 'DELIVERY_ZONE_RENAMED',
          entityType: 'delivery_zone',
          entityId: String(zone.id),
          beforeValue,
          afterValue: { name: zone.name },
        });
      }

      const view = AdminDeliveryZoneView.from(zone);
      await this.idempotency.complete(
        manager,
        record.id,
        actorId,
        HttpStatus.OK,
        {
          ...view,
          createdAt: view.createdAt.toISOString(),
          updatedAt: view.updatedAt.toISOString(),
        } satisfies RenameReceipt,
      );
      return view;
    });
  }

  private async lockZone(repository: Repository<DeliveryZone>, id: number) {
    const zone = await repository.findOne({
      where: { id },
      lock: { mode: 'pessimistic_write' },
    });
    if (!zone) {
      throw new BusinessException(
        'DELIVERY_ZONE_NOT_FOUND',
        'Delivery zone not found',
        HttpStatus.NOT_FOUND,
      );
    }
    return zone;
  }

  private async saveUniqueName(
    repository: Repository<DeliveryZone>,
    zone: DeliveryZone,
  ) {
    try {
      return await repository.save(zone);
    } catch (error) {
      if (error instanceof QueryFailedError) {
        const driverError = error.driverError as {
          code?: string;
          constraint?: string;
        };
        if (
          driverError.code === '23505' &&
          driverError.constraint === 'UQ_03aaaa541dc091f178fcc2124d7'
        ) {
          throw new BusinessException(
            'DELIVERY_ZONE_NAME_ALREADY_EXISTS',
            'A delivery zone with this name already exists',
            HttpStatus.CONFLICT,
          );
        }
      }
      throw error;
    }
  }
}
