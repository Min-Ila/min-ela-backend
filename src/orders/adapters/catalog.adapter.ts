import { HttpStatus, Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';

import { BusinessException } from '../../common/exceptions/business.exception.js';
import { CatalogReader } from '../../modules/catalog/catalog-reader.js';
import type {
  CatalogPackageReadModel,
  CatalogReadOptions,
  CatalogServiceReadModel,
} from '../../modules/catalog/catalog-reader.js';
import {
  ServiceSlug,
  serviceComponentsBySlug,
} from '../../modules/catalog/constants/service-components-by-slug.js';
import { ServiceComponentCode as Component } from '../../modules/catalog/constants/service-component-code.js';
import type { DraftPropertyDetailsDto } from '../dto/draft-property-details.dto.js';
import type {
  OrderCatalogPort,
  OrderDraftPolicy,
} from '../services/order-catalog.port.js';
import type {
  DraftIssue,
  DraftServiceKind,
  FullMovingScope,
} from '../validators/draft-rules.types.js';

const SERVICE_KINDS = new Map<string, DraftServiceKind>([
  [ServiceSlug.BOX_RENTAL, 'BOX_RENTAL'],
  [ServiceSlug.BOX_RENTAL_MOVING, 'BOX_RENTAL_MOVING'],
  [ServiceSlug.FURNITURE_MOVING, 'FURNITURE_MOVING'],
  [ServiceSlug.FULL_MOVING, 'FULL_MOVING'],
]);

// Rental and moving are base services. Storage has its own DTO.
// Only supported optional work can be selected as extra components.
const OPTIONAL_WORK = [
  Component.PACKING,
  Component.DISASSEMBLY,
  Component.ASSEMBLY,
  Component.ARRANGEMENT,
] as const;

function readOptions(
  manager: EntityManager,
  mode: 'read' | 'write',
): CatalogReadOptions {
  if (!manager.queryRunner?.isTransactionActive) {
    throw new Error(
      'Orders Catalog integration requires an active transaction',
    );
  }
  return mode === 'write'
    ? { manager, lock: 'pessimistic_write' }
    : { manager };
}

function kindFor(service: CatalogServiceReadModel): DraftServiceKind {
  const kind = SERVICE_KINDS.get(service.slug);
  if (!kind) {
    throw new BusinessException(
      'SERVICE_NOT_SUPPORTED',
      'This service does not support order drafts.',
      HttpStatus.UNPROCESSABLE_ENTITY,
    );
  }
  return kind;
}

function extrasFor(
  slug: string,
  pkg?: CatalogPackageReadModel,
): readonly string[] {
  const supported = serviceComponentsBySlug.get(slug);
  if (!supported) throw new Error('Missing supported Catalog components');
  const included = new Set<Component>();
  if (pkg?.includesPacking) included.add(Component.PACKING);
  if (pkg?.includesDisassembly) included.add(Component.DISASSEMBLY);
  if (pkg?.includesAssembly) included.add(Component.ASSEMBLY);
  if (pkg?.includesArrangement) included.add(Component.ARRANGEMENT);
  return OPTIONAL_WORK.filter(
    (code) => supported.includes(code) && !included.has(code),
  );
}

function fullMovingScope(
  service: CatalogServiceReadModel,
  pkg: CatalogPackageReadModel,
): FullMovingScope {
  const boxesIncluded = pkg.includedBoxes > 0;
  // The fixed two-address workflow is an Orders rule. Package facts decide
  // whether the box phases are applicable, never where their addresses are.
  return {
    phases: boxesIncluded ? ['boxDelivery', 'moving', 'boxReturn'] : ['moving'],
    contacts: boxesIncluded
      ? ['boxDelivery', 'pickup', 'dropoff', 'boxReturnPickup']
      : ['pickup', 'dropoff'],
    allowsBoxQuantityUpdate: false,
    allowedExtraComponentCodes: extrasFor(service.slug, pkg),
  };
}

@Injectable()
export class OrdersCatalogAdapter implements OrderCatalogPort {
  constructor(private readonly catalog: CatalogReader) {}

  private async serviceById(
    id: number,
    options: CatalogReadOptions,
  ): Promise<CatalogServiceReadModel> {
    const service = await this.catalog.findServiceById(id, options);
    if (!service)
      throw new BusinessException(
        'SERVICE_NOT_FOUND',
        'Service not found.',
        HttpStatus.NOT_FOUND,
      );
    if (service.id !== id)
      throw new Error('Catalog returned a different service');
    return service;
  }

  private async packageById(
    id: number,
    options: CatalogReadOptions,
  ): Promise<CatalogPackageReadModel> {
    const pkg = await this.catalog.findPackageById(id, options);
    if (!pkg)
      throw new BusinessException(
        'PACKAGE_NOT_FOUND',
        'Package not found.',
        HttpStatus.NOT_FOUND,
      );
    if (pkg.id !== id) throw new Error('Catalog returned a different package');
    return pkg;
  }

  async assertServiceCanStartDraft(
    serviceId: number,
    manager: EntityManager,
  ): Promise<void> {
    const service = await this.serviceById(
      serviceId,
      readOptions(manager, 'write'),
    );
    kindFor(service);
    if (!service.isActive) {
      throw new BusinessException(
        'SERVICE_INACTIVE',
        'This service is currently inactive.',
        HttpStatus.CONFLICT,
      );
    }
  }

  async resolveDraftPolicy(
    serviceId: number,
    packageId: number | null,
    manager: EntityManager,
    mode: 'read' | 'write' = 'write',
  ): Promise<OrderDraftPolicy> {
    const options = readOptions(manager, mode);
    // Lock service first, then package, following CatalogReader's contract.
    const service = await this.serviceById(serviceId, options);
    const kind = kindFor(service);
    const policy: OrderDraftPolicy = {
      kind,
      serviceActive: service.isActive,
      packageActive: null,
      allowedExtraComponentCodes:
        kind === 'FULL_MOVING' ? [] : extrasFor(service.slug),
    };
    if (packageId === null) return policy;
    if (kind !== 'FULL_MOVING') {
      throw new BusinessException(
        'PACKAGE_NOT_APPLICABLE',
        'This service does not use packages.',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }
    const pkg = await this.packageById(packageId, options);
    if (pkg.serviceId !== serviceId) {
      throw new BusinessException(
        'PACKAGE_NOT_FOR_SERVICE',
        'The selected package does not belong to this service.',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }
    const scope = fullMovingScope(service, pkg);
    return {
      ...policy,
      packageActive: pkg.isActive,
      packageRequiresInspection: pkg.inspectionRequired,
      allowedExtraComponentCodes: scope.allowedExtraComponentCodes,
      fullMovingScope: scope,
      fullMovingPackage: {
        id: pkg.id,
        serviceId: pkg.serviceId,
        code: pkg.code,
        includedBoxes: pkg.includedBoxes,
        includedTrips: pkg.includedTrips,
        includedRentalDays: pkg.includedRentalDays,
        includesPacking: pkg.includesPacking,
        includesDisassembly: pkg.includesDisassembly,
        includesAssembly: pkg.includesAssembly,
        includesArrangement: pkg.includesArrangement,
      },
      ...(pkg.includedBoxes > 0
        ? {
            fullMovingBoxAddresses: {
              boxDelivery: 'originAddressId',
              boxReturn: 'destinationAddressId',
            },
          }
        : {}),
    };
  }

  async reviewPackageEligibility(
    packageId: number,
    _originSnapshot: Record<string, unknown> | null,
    property: DraftPropertyDetailsDto,
    manager: EntityManager,
  ): Promise<DraftIssue[]> {
    // Write caller has already locked the selected package. Read caller
    // uses a REPEATABLE READ transaction. No independent DB transaction.
    const pkg = await this.packageById(packageId, readOptions(manager, 'read'));
    const issues: DraftIssue[] = [];
    if (pkg.inspectionRequired) {
      issues.push({
        code: 'PACKAGE_CONFIGURATION_REVIEW_REQUIRED',
        field: 'packageId',
        message: 'This package needs a configuration review before submission.',
      });
    }

    // HOME/OFFICE is descriptive; neither type is a restriction on addresses.
    // Size ranges are advice, not hard eligibility rules or inspection triggers.
    const area = property.areaM2;
    if (
      area != null &&
      ((pkg.minAreaM2 !== null && area < Number(pkg.minAreaM2)) ||
        (pkg.maxAreaM2 !== null && area > Number(pkg.maxAreaM2)))
    ) {
      issues.push({
        code: 'PACKAGE_AREA_OUTSIDE_RANGE',
        field: 'propertyDetails.areaM2',
        message: 'The property area is outside the suggested package range.',
      });
    }
    const rooms = property.roomsCount;
    if (
      rooms != null &&
      ((pkg.minRooms !== null && rooms < pkg.minRooms) ||
        (pkg.maxRooms !== null && rooms > pkg.maxRooms))
    ) {
      issues.push({
        code: 'PACKAGE_ROOMS_OUTSIDE_RANGE',
        field: 'propertyDetails.roomsCount',
        message: 'The room count is outside the suggested package range.',
      });
    }
    return issues;
  }
}
