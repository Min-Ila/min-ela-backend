import { Injectable } from '@nestjs/common';
import { InjectEntityManager } from '@nestjs/typeorm';
import { EntityManager } from 'typeorm';

import { Package } from './entities/package.entity.js';
import type { PackagePropertyCategory } from './entities/package.entity.js';
import { ServiceComponent } from './entities/service-component.entity.js';
import { Service } from './entities/service.entity.js';

export interface CatalogServiceReadModel {
  id: number;
  slug: string;
  nameAr: string;
  nameEn: string;
  isActive: boolean;
}

export interface CatalogPackageReadModel {
  id: number;
  serviceId: number;
  code: string;
  nameAr: string;
  nameEn: string;
  description: string;
  isActive: boolean;
  propertyCategory: PackagePropertyCategory | null;
  minAreaM2: string | null;
  maxAreaM2: string | null;
  minRooms: number | null;
  maxRooms: number | null;
  inspectionRequired: boolean;
  includedBoxes: number;
  includedTrips: number;
  includedRentalDays: number;
  includesPacking: boolean;
  includesDisassembly: boolean;
  includesAssembly: boolean;
  includesArrangement: boolean;
}

export type CatalogComponentReadModel = Pick<ServiceComponent, 'id' | 'code'>;

export type CatalogReadOptions =
  | { manager?: EntityManager; lock?: false }
  | { manager: EntityManager; lock: 'pessimistic_write' };

/**
 * When locking an order selection, read the selected service first, then the
 * package, using the same transaction manager for both reads and the write.
 */
@Injectable()
export class CatalogReader {
  constructor(@InjectEntityManager() private readonly manager: EntityManager) {}

  async findServiceById(
    serviceId: number,
    options: CatalogReadOptions = {},
  ): Promise<CatalogServiceReadModel | null> {
    const service = await this.managerFor(options).findOne(Service, {
      where: { id: serviceId },
      ...(options.lock && { lock: { mode: options.lock } }),
    });

    if (!service) return null;

    return {
      id: service.id,
      slug: service.slug,
      nameAr: service.nameAr,
      nameEn: service.nameEn,
      isActive: service.isActive,
    };
  }

  async findPackageById(
    packageId: number,
    options: CatalogReadOptions = {},
  ): Promise<CatalogPackageReadModel | null> {
    const item = await this.managerFor(options).findOne(Package, {
      where: { id: packageId },
      ...(options.lock && { lock: { mode: options.lock } }),
    });

    if (!item) return null;

    return {
      id: item.id,
      serviceId: item.serviceId,
      code: item.code,
      nameAr: item.nameAr,
      nameEn: item.nameEn,
      description: item.description,
      isActive: item.isActive,
      propertyCategory: item.propertyCategory,
      minAreaM2: item.minAreaM2,
      maxAreaM2: item.maxAreaM2,
      minRooms: item.minRooms,
      maxRooms: item.maxRooms,
      inspectionRequired: item.inspectionRequired,
      includedBoxes: item.includedBoxes,
      includedTrips: item.includedTrips,
      includedRentalDays: item.includedRentalDays,
      includesPacking: item.includesPacking,
      includesDisassembly: item.includesDisassembly,
      includesAssembly: item.includesAssembly,
      includesArrangement: item.includesArrangement,
    };
  }

  async findComponentById(
    id: number,
    options: CatalogReadOptions = {},
  ): Promise<CatalogComponentReadModel | null> {
    const component = await this.managerFor(options).findOne(ServiceComponent, {
      where: { id },
      select: { id: true, code: true },
      ...(options.lock && { lock: { mode: options.lock } }),
    });

    return component ? { id: component.id, code: component.code } : null;
  }

  private managerFor(options: CatalogReadOptions): EntityManager {
    if (options.lock && !options.manager?.queryRunner?.isTransactionActive) {
      throw new Error(
        'Catalog row locking requires an active transaction manager',
      );
    }

    return options.manager ?? this.manager;
  }
}
