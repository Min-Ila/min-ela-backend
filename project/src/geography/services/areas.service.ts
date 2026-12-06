import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, Repository } from 'typeorm';
import type { EntityManager } from 'typeorm';

import { userAuditContext } from '../../audit/audit-event.js';
import { AuditService } from '../../audit/audit.service.js';
import { PermissionRegistry as P } from '../../permissions/permission-registry.js';
import {
  GeographyAccessService,
  type GeographyMutationContext,
} from './geography-access.service.js';
import { BusinessException } from '../../common/exceptions/business.exception.js';

import { Area } from '../entities/area.entity.js';
import { Governorate } from '../entities/governorate.entity.js';
import { DeliveryZone } from '../entities/delivery-zone.entity.js';

import { AreaView } from '../dto/area-view.dto.js';
import { AdminAreaView } from '../dto/admin-area-view.dto.js';
import { AssignAreasToDeliveryZoneDto } from '../dto/assign-areas-to-delivery-zone.dto.js';

import { CoverageService } from './coverage.service.js';
import { GeographicValidator } from '../validators/geographic.validator.js';

import { ResolveLocationDto } from '../dto/resolve-location.dto.js';
import { ResolvedLocationView } from '../dto/resolved-location-view.dto.js';

@Injectable()
export class AreasService {
  constructor(
    @InjectRepository(Area)
    private readonly areaRepository: Repository<Area>,

    @InjectRepository(Governorate)
    private readonly governorateRepository: Repository<Governorate>,

    private readonly dataSource: DataSource,
    private readonly coverageService: CoverageService,
    private readonly geographicValidator: GeographicValidator,
    private readonly audit: AuditService,
    private readonly access: GeographyAccessService,
  ) {}

  // Get all areas belonging to a governorate.
  async findByGovernorate(governorateId: number): Promise<AreaView[]> {
    const exists = await this.governorateRepository.existsBy({
      id: governorateId,
    });

    if (!exists) {
      throw new BusinessException(
        'GOVERNORATE_NOT_FOUND',
        'Governorate not found',
        HttpStatus.NOT_FOUND,
      );
    }

    const areas = await this.areaRepository.find({
      where: { governorateId },
      relations: {
        governorate: true,
        deliveryZone: true,
      },
      order: { id: 'ASC' },
    });

    return areas.map((area) =>
      AreaView.from(area, this.coverageService.isCovered(area)),
    );
  }

  /** Read area coverage without resolving coordinates or changing coverage policy. */
  async findCoverageByAreaId(areaId: string): Promise<boolean | null> {
    const area = await this.areaRepository.findOne({
      where: { id: areaId },
      relations: { governorate: true, deliveryZone: true },
    });
    return area ? this.coverageService.isCovered(area) : null;
  }

  // Get all areas for administration.
  async findAllForAdmin(): Promise<AdminAreaView[]> {
    const areas = await this.areaRepository.find({
      relations: {
        governorate: true,
        deliveryZone: true,
      },
      order: {
        governorateId: 'ASC',
        id: 'ASC',
      },
    });

    return areas.map((area) =>
      AdminAreaView.from(area, this.coverageService.isCovered(area)),
    );
  }

  // Assign or unassign multiple areas to a delivery zone.
  async assignDeliveryZone(
    dto: AssignAreasToDeliveryZoneDto,
    context: GeographyMutationContext,
  ): Promise<AdminAreaView[]> {
    return this.dataSource.transaction('READ COMMITTED', async (manager) => {
      const actorId = await this.access.requireCurrentAdmin(
        manager,
        context.authentication,
        P.AREAS_UPDATE.code,
      );
      const areaRepository = manager.getRepository(Area);
      const zoneRepository = manager.getRepository(DeliveryZone);

      // Verify the target zone.
      if (dto.deliveryZoneId !== null) {
        const exists = await zoneRepository.existsBy({
          id: dto.deliveryZoneId,
        });

        if (!exists) {
          throw new BusinessException(
            'DELIVERY_ZONE_NOT_FOUND',
            'Delivery zone not found',
            HttpStatus.NOT_FOUND,
          );
        }
      }

      // Lock areas in numeric ID order, even when requests supply different orders.
      const areas = await areaRepository.find({
        where: { id: In(dto.areaIds) },
        order: { id: 'ASC' },
        lock: { mode: 'pessimistic_write' },
      });

      // All requested areas must exist.
      if (areas.length !== dto.areaIds.length) {
        const foundIds = new Set(areas.map((area) => area.id));

        const missingIds = dto.areaIds.filter((id) => !foundIds.has(id));

        throw new BusinessException(
          'AREAS_NOT_FOUND',
          'One or more areas were not found',
          HttpStatus.NOT_FOUND,
          [{ areaIds: missingIds }],
        );
      }

      const changedAreas = areas.filter(
        (area) => area.deliveryZoneId !== dto.deliveryZoneId,
      );

      if (changedAreas.length > 0) {
        await areaRepository.update(
          { id: In(changedAreas.map((area) => area.id)) },
          { deliveryZoneId: dto.deliveryZoneId },
        );

        for (const area of changedAreas) {
          await this.audit.append(manager, {
            ...userAuditContext(actorId, context.request),
            eventCategory: 'BUSINESS',
            action: 'AREA_DELIVERY_ZONE_ASSIGNMENT_CHANGED',
            entityType: 'area',
            entityId: area.id,
            beforeValue: { deliveryZoneId: area.deliveryZoneId },
            afterValue: { deliveryZoneId: dto.deliveryZoneId },
          });
        }
      }

      const updatedAreas = await areaRepository.find({
        where: { id: In(dto.areaIds) },
        relations: {
          governorate: true,
          deliveryZone: true,
        },
        order: { id: 'ASC' },
      });

      return updatedAreas.map((area) =>
        AdminAreaView.from(area, this.coverageService.isCovered(area)),
      );
    });
  }

  // Validate coordinates against the selected area.
  async validateLocation(
    areaId: string,
    latitude: number,
    longitude: number,
    manager?: EntityManager,
  ) {
    if (
      typeof areaId !== 'string' ||
      !/^[1-9]\d{0,18}$/.test(areaId) ||
      BigInt(areaId) > 9223372036854775807n
    ) {
      throw new BusinessException(
        'INVALID_AREA_ID',
        'Invalid area ID',
        HttpStatus.BAD_REQUEST,
      );
    }

    const area = manager
      ? await this.loadLockedArea(areaId, manager)
      : await this.areaRepository.findOne({
          where: { id: areaId },
          relations: {
            governorate: true,
            deliveryZone: true,
          },
        });

    if (!area) {
      throw new BusinessException(
        'AREA_NOT_FOUND',
        'Area not found',
        HttpStatus.NOT_FOUND,
      );
    }

    this.geographicValidator.assertPointInArea(area.id, latitude, longitude);

    return {
      areaId: area.id,
      governorateId: area.governorateId,
      deliveryZoneId: area.deliveryZoneId,
      isCovered: this.coverageService.isCovered(area),
    };
  }
  async requireCoveredLocation(
    areaId: string,
    latitude: number,
    longitude: number,
    manager?: EntityManager,
  ) {
    const location = manager
      ? await this.validateLocation(areaId, latitude, longitude, manager)
      : await this.validateLocation(areaId, latitude, longitude);

    if (!location.isCovered || location.deliveryZoneId === null) {
      throw new BusinessException(
        'LOCATION_NOT_COVERED',
        'Service is not available at this location',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    return {
      ...location,
      deliveryZoneId: location.deliveryZoneId,
      isCovered: true as const,
    };
  }
  /** Lock each geographic fact separately; PostgreSQL cannot lock the
   * nullable side of an outer join. Keep locks until the caller commits. */
  private async loadLockedArea(
    areaId: string,
    manager: EntityManager,
  ): Promise<Area | null> {
    if (!manager.queryRunner?.isTransactionActive) {
      throw new Error('An active Geography transaction is required');
    }
    const lock = { mode: 'pessimistic_read' as const };
    const area = await manager.getRepository(Area).findOne({
      where: { id: areaId },
      lock,
    });
    if (!area) return null;

    const governorate = await manager.getRepository(Governorate).findOne({
      where: { id: area.governorateId },
      lock,
    });
    if (!governorate) {
      throw new Error('Area governorate relation is missing');
    }
    area.governorate = governorate;

    area.deliveryZone =
      area.deliveryZoneId === null
        ? null
        : await manager.getRepository(DeliveryZone).findOne({
            where: { id: area.deliveryZoneId },
            lock,
          });

    if (area.deliveryZoneId !== null && !area.deliveryZone) {
      throw new Error('Area delivery zone relation is missing');
    }
    return area;
  }

  async resolveLocation(
    dto: ResolveLocationDto,
  ): Promise<ResolvedLocationView> {
    const areaIds = this.geographicValidator.findAreaIdsForPoint(
      dto.latitude,
      dto.longitude,
    );

    if (areaIds.length === 0) {
      throw new BusinessException(
        'LOCATION_OUTSIDE_KNOWN_AREAS',
        'Location is outside known areas',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    const areas = await this.areaRepository.find({
      where: { id: In(areaIds) },
      relations: {
        governorate: true,
        deliveryZone: true,
      },
      order: { id: 'ASC' },
    });

    if (areas.length !== areaIds.length) {
      throw new BusinessException(
        'LOCATION_DATA_INCONSISTENT',
        'Location data is inconsistent',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }

    const matches = areas.map((area) =>
      ResolvedLocationView.from(area, this.coverageService.isCovered(area)),
    );

    if (matches.length > 1) {
      throw new BusinessException(
        'LOCATION_AMBIGUOUS',
        'Location belongs to multiple areas',
        HttpStatus.CONFLICT,
        matches.map((match) => ({ ...match })),
      );
    }

    return matches[0]!;
  }
}
