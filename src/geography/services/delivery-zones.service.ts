import { HttpStatus, Injectable } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { DataSource, QueryFailedError } from "typeorm";
import type { EntityManager, Repository } from "typeorm";

import { AuditService, type AuditContext } from "../../audit/audit.service.js";
import { BusinessException } from "../../common/exceptions/business.exception.js";

import { DeliveryZone } from "../entities/delivery-zone.entity.js";

import { CreateDeliveryZoneDto } from "../dto/create-delivery-zone.dto.js";
import { UpdateDeliveryZoneStatusDto } from "../dto/update-delivery-zone-status.dto.js";
import { AdminDeliveryZoneView } from "../dto/admin-delivery-zone-view.dto.js";

@Injectable()
export class DeliveryZonesService {
  constructor(
    @InjectRepository(DeliveryZone)
    private readonly deliveryZoneRepository: Repository<DeliveryZone>,
    private readonly dataSource: DataSource,
    private readonly audit: AuditService,
  ) {}

  async findAll(): Promise<AdminDeliveryZoneView[]> {
    const zones = await this.deliveryZoneRepository.find({
      order: { id: "ASC" },
    });

    return zones.map((zone) => AdminDeliveryZoneView.from(zone));
  }

  async findById(
    id: number,
    manager?: EntityManager,
  ): Promise<Pick<DeliveryZone, "id" | "isServiceable"> | null> {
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
    context: AuditContext,
  ): Promise<AdminDeliveryZoneView> {
    return this.dataSource.transaction(async (manager) => {
      const repository = manager.getRepository(DeliveryZone);
      const zone = repository.create({
        name: dto.name,
        isServiceable: false,
      });

      let savedZone: DeliveryZone;
      try {
        savedZone = await repository.save(zone);
      } catch (error) {
        if (error instanceof QueryFailedError) {
          const driverError = error.driverError as {
            code?: string;
            constraint?: string;
          };

          if (
            driverError.code === "23505" &&
            driverError.constraint === "UQ_03aaaa541dc091f178fcc2124d7"
          ) {
            throw new BusinessException(
              "DELIVERY_ZONE_NAME_ALREADY_EXISTS",
              "A delivery zone with this name already exists",
              HttpStatus.CONFLICT,
            );
          }
        }

        throw error;
      }

      await this.audit.append(manager, {
        ...context,
        action: "DELIVERY_ZONE_CREATED",
        entityType: "delivery_zone",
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
    context: AuditContext,
  ): Promise<AdminDeliveryZoneView> {
    return this.dataSource.transaction(async (manager) => {
      const repository = manager.getRepository(DeliveryZone);
      const zone = await repository.findOne({
        where: { id },
        lock: { mode: "pessimistic_write" },
      });

      if (!zone) {
        throw new BusinessException(
          "DELIVERY_ZONE_NOT_FOUND",
          "Delivery zone not found",
          HttpStatus.NOT_FOUND,
        );
      }

      if (zone.isServiceable === dto.isServiceable) {
        return AdminDeliveryZoneView.from(zone);
      }

      const beforeValue = { isServiceable: zone.isServiceable };
      zone.isServiceable = dto.isServiceable;
      const savedZone = await repository.save(zone);

      await this.audit.append(manager, {
        ...context,
        action: "DELIVERY_ZONE_STATUS_CHANGED",
        entityType: "delivery_zone",
        entityId: String(savedZone.id),
        beforeValue,
        afterValue: { isServiceable: savedZone.isServiceable },
      });

      return AdminDeliveryZoneView.from(savedZone);
    });
  }
}
