import { HttpStatus, Injectable } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { QueryFailedError, Repository } from "typeorm";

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
  ) {}

  async findAll(): Promise<AdminDeliveryZoneView[]> {
    const zones = await this.deliveryZoneRepository.find({
      order: { id: "ASC" },
    });

    return zones.map((zone) => AdminDeliveryZoneView.from(zone));
  }

  async create(dto: CreateDeliveryZoneDto): Promise<AdminDeliveryZoneView> {
    const zone = this.deliveryZoneRepository.create({
      name: dto.name,
      isServiceable: false,
    });

    try {
      const savedZone = await this.deliveryZoneRepository.save(zone);

      return AdminDeliveryZoneView.from(savedZone);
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
  }

  async changeStatus(
    id: number,
    dto: UpdateDeliveryZoneStatusDto,
  ): Promise<AdminDeliveryZoneView> {
    const zone = await this.deliveryZoneRepository.findOne({
      where: { id },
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

    zone.isServiceable = dto.isServiceable;

    const savedZone = await this.deliveryZoneRepository.save(zone);

    return AdminDeliveryZoneView.from(savedZone);
  }
}
