import { isDeepStrictEqual } from 'node:util';
import { HttpStatus } from '@nestjs/common';
import type { EntityManager } from 'typeorm';

import { BusinessException } from '../../common/exceptions/business.exception.js';
import type { UpdateDraftOrderDto } from '../dto/update-draft-order.dto.js';
import { OrderBoxDetailsEntity } from '../entities/order-box-details.entity.js';
import { OrderEntity } from '../entities/order.entity.js';
import { OrderPropertyDetailsEntity } from '../entities/order-property-details.entity.js';
import { OrderStopEntity } from '../entities/order-stop.entity.js';
import { OrderTransportDetailsEntity } from '../entities/order-transport-details.entity.js';
import { OrderStatus } from '../enums/order-status.enum.js';
import { TransportMode } from '../enums/transport-mode.enum.js';
import {
  mergeDraftStorage,
  projectDraftStorage,
} from '../validators/draft-storage.js';
import type { DraftStorageResponseDto } from '../dto/draft-storage.dto.js';
import { validateDraftPatch } from '../validators/draft-rules.js';
import type {
  EvaluatedDraftRequirements,
  DraftRuleState,
} from '../validators/draft-rules.types.js';
import { makeBoxCalculatorSnapshot } from '../box-calculator/box-calculator-estimator.js';
import { readDraftConfig } from './draft-request-config.js';
import {
  getStopPlan,
  planDraftStops,
  readPhaseWindows,
} from './draft-stops.js';
import type { OrderCatalogPort } from './order-catalog.port.js';
import type { OrderGeographyPort } from './order-geography.port.js';
import { reviewDraftRequirements } from './draft-requirements.js';

interface DraftCustomer {
  id: string;
  contactName: string | null;
  contactPhone: string | null;
}

export interface DraftUpdateResult {
  order: OrderEntity;
  changed: boolean;
  requirements: EvaluatedDraftRequirements;
  temporaryStorage: DraftStorageResponseDto;
}

export function versionConflict(): BusinessException {
  return new BusinessException(
    'ORDER_VERSION_CONFLICT',
    'The order has changed. Refresh it before trying again.',
    HttpStatus.CONFLICT,
  );
}

/**
 * Called ONLY by OrdersService after authorization, loading the owned DRAFT
 * with a row lock, and checking expectedVersion. All writes use this manager.
 * The controller must have applied the existing global DTO validation.
 */
export async function updateDraftAggregate(
  manager: EntityManager,
  order: OrderEntity,
  customer: DraftCustomer,
  patch: UpdateDraftOrderDto,
  catalog: OrderCatalogPort,
  geography: OrderGeographyPort,
  now: Date,
  calculatorEnabled = false,
): Promise<DraftUpdateResult> {
  const packageId =
    patch.packageId === undefined ? order.packageId : patch.packageId;
  // The order is already owner/version checked and locked by OrdersService.
  // A selected package is immutable, including attempts to clear it with null.
  if (order.packageId !== null && packageId !== order.packageId) {
    throw new BusinessException(
      'PACKAGE_LOCKED',
      'The selected package cannot be changed. Restart the draft to choose another package.',
      HttpStatus.CONFLICT,
      [
        {
          code: 'PACKAGE_LOCKED',
          field: 'packageId',
          message: 'Restart the draft to choose another package.',
        },
      ],
    );
  }
  const packageChanging = packageId !== order.packageId;
  const previousPolicy = await catalog.resolveDraftPolicy(
    order.serviceId,
    order.packageId,
    manager,
  );
  // Reject a package field for non-Full Moving before resolving a foreign package.
  if (patch.packageId !== undefined && previousPolicy.kind !== 'FULL_MOVING') {
    throw new BusinessException(
      'DRAFT_VALIDATION_FAILED',
      'This service does not use packages',
      HttpStatus.UNPROCESSABLE_ENTITY,
      [
        {
          code: 'FIELD_NOT_APPLICABLE',
          field: 'packageId',
          message: 'This service does not use packages.',
        },
      ],
    );
  }
  const policy = packageChanging
    ? await catalog.resolveDraftPolicy(order.serviceId, packageId, manager)
    : previousPolicy;
  if (policy.kind !== previousPolicy.kind)
    throw new Error('Service kind changed');
  if (packageChanging && packageId !== null && policy.packageActive !== true) {
    throw new BusinessException(
      'PACKAGE_INACTIVE',
      'Choose an active package',
      HttpStatus.CONFLICT,
    );
  }

  if (packageChanging && policy.packageRequiresInspection === true) {
    throw new BusinessException(
      'PACKAGE_CONFIGURATION_REVIEW_REQUIRED',
      'This package is not configured for the current Full Moving service. Contact support.',
      HttpStatus.CONFLICT,
      [
        {
          code: 'PACKAGE_CONFIGURATION_REVIEW_REQUIRED',
          field: 'packageId',
          message: 'This package is currently unavailable for selection.',
        },
      ],
    );
  }

  const stopRepo = manager.getRepository(OrderStopEntity);
  const stops = await stopRepo.find({ where: { orderId: order.id } });
  // First package selection must not discard or remap already-saved stop data.
  // Subsequent package changes have already been rejected above.
  if (packageChanging) {
    const oldPlan = getStopPlan(previousPolicy);
    const newPlan = getStopPlan(policy);
    if (
      stops.some((stop) => {
        const before = oldPlan.find((def) => def.stopType === stop.stopType);
        const after = newPlan.find((def) => def.stopType === stop.stopType);
        return !before || !after || before.address !== after.address;
      })
    ) {
      throw new BusinessException(
        'PACKAGE_SCOPE_REVIEW_REQUIRED',
        'Existing stop data needs review before changing package scope.',
        HttpStatus.CONFLICT,
      );
    }
  }

  const boxRepo = manager.getRepository(OrderBoxDetailsEntity);
  const propertyRepo = manager.getRepository(OrderPropertyDetailsEntity);
  const transportRepo = manager.getRepository(OrderTransportDetailsEntity);
  const boxService =
    policy.kind === 'BOX_RENTAL' ||
    policy.kind === 'BOX_RENTAL_MOVING' ||
    policy.kind === 'FULL_MOVING';
  const propertyService = policy.kind === 'FULL_MOVING';
  const furnitureService = policy.kind === 'FURNITURE_MOVING';
  const box = boxService
    ? await boxRepo.findOneBy({ orderId: order.id })
    : null;
  const property = propertyService
    ? await propertyRepo.findOneBy({ orderId: order.id })
    : null;
  const transport = furnitureService
    ? await transportRepo.findOneBy({ orderId: order.id })
    : null;
  if (transport && transport.transportMode !== TransportMode.TRIP_BASED) {
    throw new Error('Unexpected Furniture Moving transport mode');
  }

  const currentConfig = readDraftConfig(order.requestConfig);
  const config = readDraftConfig(order.requestConfig);
  const current: DraftRuleState = {
    addressFields: [],
    packageId: order.packageId,
    propertyDetails: property
      ? {
          areaM2: property.areaM2 === null ? null : Number(property.areaM2),
          roomsCount: property.roomsCount,
        }
      : undefined,
    boxQuantity: box?.quantity,
    tripCount: transport?.tripCount,
    windows: readPhaseWindows(getStopPlan(policy), stops, config),
    inspectionRequested: config.inspectionRequested,
    extraComponentCodes: config.extraComponentCodes,
    temporaryStorage: config.temporaryStorage,
  };
  const invalid = validateDraftPatch(
    policy.kind,
    current,
    patch,
    now,
    policy.fullMovingScope,
    policy.allowedExtraComponentCodes,
  );
  if (invalid.length) {
    throw new BusinessException(
      'DRAFT_VALIDATION_FAILED',
      'Invalid draft changes',
      HttpStatus.UNPROCESSABLE_ENTITY,
      invalid.map(({ code, field, message }) => ({ code, field, message })),
    );
  }

  const boxQuantity = patch.boxQuantity ?? box?.quantity;
  if (patch.boxCalculator === null) {
    delete config.boxCalculator;
  } else if (patch.boxCalculator !== undefined) {
    if (!calculatorEnabled) {
      throw new BusinessException(
        'BOX_CALCULATOR_UNAVAILABLE',
        'The box calculator is unavailable.',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
    if (patch.boxQuantity === undefined) {
      throw new BusinessException(
        'BOX_CALCULATOR_SELECTION_REQUIRED',
        'Choose the box quantity when saving the estimate.',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }
    if (!policy.serviceActive) {
      throw new BusinessException(
        'SERVICE_INACTIVE',
        'Service is inactive.',
        HttpStatus.CONFLICT,
      );
    }
    config.boxCalculator = makeBoxCalculatorSnapshot(
      patch.boxCalculator,
      patch.boxQuantity,
    );
  } else if (config.boxCalculator && patch.boxQuantity !== undefined) {
    // The quantity is always the customer's effective selection, never the
    // estimate. Do not recalculate historical inputs when only quantity changes.
    config.boxCalculator = {
      ...config.boxCalculator,
      selectedQuantity: patch.boxQuantity,
    };
  }

  if (patch.inspectionRequested !== undefined)
    config.inspectionRequested = patch.inspectionRequested;
  if (patch.extraComponentCodes !== undefined) {
    // Treat extra codes as a set; an empty selection removes the stored entry.
    if (patch.extraComponentCodes.length)
      config.extraComponentCodes = [...patch.extraComponentCodes].sort();
    else delete config.extraComponentCodes;
  }
  if (patch.temporaryStorage !== undefined) {
    const storage = mergeDraftStorage(
      config.temporaryStorage,
      patch.temporaryStorage,
    );
    if (storage) {
      config.temporaryStorage = storage;
      // Legacy windows remain version 1 until the user chooses date-based storage.
      if (
        !storage.period &&
        !isDeepStrictEqual(storage, currentConfig.temporaryStorage)
      )
        config.schema_version = 2;
    } else {
      delete config.temporaryStorage;
    }
  }
  const temporaryStorage = projectDraftStorage(config.temporaryStorage);

  const stopChanges = await planDraftStops(
    order.id,
    customer,
    policy,
    stops,
    config,
    patch,
    geography,
    manager,
    packageChanging,
  );
  const areaM2 =
    patch.propertyDetails?.areaM2 === undefined
      ? (current.propertyDetails?.areaM2 ?? null)
      : patch.propertyDetails.areaM2;
  const roomsCount =
    patch.propertyDetails?.roomsCount === undefined
      ? (current.propertyDetails?.roomsCount ?? null)
      : patch.propertyDetails.roomsCount;
  const propertyDetails = { areaM2, roomsCount };
  const hasProperty = areaM2 !== null || roomsCount !== null;
  // The customer owns only the inspection choice. The backend derives the
  // count for the draft and keeps the transport row synchronized with it.
  const hasTransport =
    furnitureService && config.inspectionRequested !== undefined;
  const tripCount =
    hasTransport && config.inspectionRequested === false ? 1 : null;
  const customerNotes =
    patch.customerNotes === undefined
      ? order.customerNotes
      : patch.customerNotes;

  const requirements = await reviewDraftRequirements(
    manager,
    catalog,
    policy,
    {
      addressFields: stopChanges.addressFields,
      packageId,
      propertyDetails,
      boxQuantity,
      tripCount,
      windows: stopChanges.windows,
      inspectionRequested: config.inspectionRequested,
      extraComponentCodes: config.extraComponentCodes,
      temporaryStorage: config.temporaryStorage,
    },
    stopChanges.issues,
    stopChanges.originSnapshot,
    now,
  );

  const boxChanged = boxQuantity !== undefined && boxQuantity !== box?.quantity;
  const propertyChanged =
    propertyService &&
    (hasProperty !== (property !== null) ||
      (hasProperty &&
        (areaM2 !== (current.propertyDetails?.areaM2 ?? null) ||
          roomsCount !== (current.propertyDetails?.roomsCount ?? null))));
  const transportChanged =
    furnitureService &&
    (hasTransport
      ? !transport || tripCount !== transport.tripCount
      : transport !== null);
  const changed =
    packageChanging ||
    customerNotes !== order.customerNotes ||
    !isDeepStrictEqual(config, currentConfig) ||
    stopChanges.changed.length > 0 ||
    boxChanged ||
    propertyChanged ||
    transportChanged;

  // Empty/no-op patches preserve version and timestamps, including stale data
  // that was only reported for review. The parent version was already checked.
  if (!changed)
    return { order, changed: false, requirements, temporaryStorage };
  if (order.version >= 2147483647) {
    throw new BusinessException(
      'ORDER_VERSION_LIMIT',
      'Order version cannot be incremented',
      HttpStatus.CONFLICT,
    );
  }

  // Compare-and-swap is an actual SQL predicate, not an earlier in-memory
  // comparison followed by an unconditional save. Parent is the lock anchor.
  const orders = manager.getRepository(OrderEntity);
  const result = await orders
    .createQueryBuilder()
    .update()
    .set({
      packageId,
      customerNotes,
      requestConfig: () => 'CAST(:draftConfig AS jsonb)',
      version: order.version + 1,
    })
    .where({
      id: order.id,
      customerId: customer.id,
      status: OrderStatus.DRAFT,
      version: patch.expectedVersion,
    })
    .setParameter('draftConfig', JSON.stringify(config))
    .execute();
  if (result.affected !== 1) throw versionConflict();

  // Any failure here rolls back the CAS and ALL child writes.
  if (stopChanges.changed.length)
    await stopRepo.save(stopRepo.create(stopChanges.changed));
  if (boxChanged)
    await boxRepo.save({ orderId: order.id, quantity: boxQuantity });
  if (propertyChanged) {
    if (hasProperty)
      await propertyRepo.save({
        orderId: order.id,
        areaM2: areaM2 === null ? null : areaM2.toFixed(2),
        roomsCount,
      });
    else await propertyRepo.delete({ orderId: order.id });
  }
  if (transportChanged) {
    if (hasTransport) {
      await transportRepo.save({
        orderId: order.id,
        transportMode: TransportMode.TRIP_BASED,
        tripCount,
      });
    } else {
      // Remove any stale transport detail if a draft has no customer choice.
      await transportRepo.delete({ orderId: order.id });
    }
  }

  const saved = await orders.findOneBy({
    id: order.id,
    customerId: customer.id,
  });
  if (!saved) throw new Error('Updated order could not be loaded');
  return { order: saved, changed: true, requirements, temporaryStorage };
}
