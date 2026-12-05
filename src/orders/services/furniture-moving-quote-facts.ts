import { projectStorageQuoteSelection } from './storage-quote-selection.js';
import { HttpStatus } from '@nestjs/common';

import { BusinessException } from '../../common/exceptions/business.exception.js';
import { ElevatorType } from '../../geography/constants/address.enums.js';
import { ServiceSlug } from '../../modules/catalog/constants/service-components-by-slug.js';
import type {
  DraftAddressSelectionResponseDto,
  DraftDetailsResponseDto,
} from '../dto/draft-details-response.dto.js';
import {
  DraftPendingCheck,
  DraftValidationSeverity,
} from '../dto/draft-readiness-response.dto.js';

export interface FurnitureMovingLocationFacts {
  readonly latitude: number;
  readonly longitude: number;
  readonly floorNo: number;
  readonly elevatorType: ElevatorType;
}

/** Internal, server-owned facts for Quotes' Single Trip workflow. */
export interface FurnitureMovingSingleTripFacts {
  readonly orderId: string;
  readonly orderVersion: number;
  readonly serviceId: number;
  readonly serviceSlug: typeof ServiceSlug.FURNITURE_MOVING;
  readonly trips: { readonly flow: 'SINGLE_TRIP'; readonly count: 1 };
  readonly origin: FurnitureMovingLocationFacts;
  readonly destination: FurnitureMovingLocationFacts;
}

export function toLocationFacts(
  selection: DraftAddressSelectionResponseDto | undefined,
): FurnitureMovingLocationFacts {
  if (!selection || !selection.addressId) {
    throw new Error('Expected a revalidated moving address');
  }
  const { latitude, longitude, floorNo, elevatorType } = selection.snapshot;
  const elevator = Object.values(ElevatorType).find(
    (value) => value === elevatorType,
  );
  if (
    !Number.isFinite(latitude) ||
    latitude < -90 ||
    latitude > 90 ||
    !Number.isFinite(longitude) ||
    longitude < -180 ||
    longitude > 180 ||
    !Number.isInteger(floorNo) ||
    floorNo < -10 ||
    floorNo > 200 ||
    elevator === undefined
  ) {
    throw new Error('Invalid trusted moving address facts');
  }
  return { latitude, longitude, floorNo, elevatorType: elevator };
}

/** Call only with the authoritative result of Orders' quote preparation.
 * This is not an HTTP DTO and must never be constructed from client data.
 */
export function assertFurnitureMovingQuoteReadiness(
  draft: DraftDetailsResponseDto,
): void {
  const report = draft.requirements.validation;
  if (!report.localChecksPassed) {
    throw new BusinessException(
      'DRAFT_VALIDATION_FAILED',
      'Complete and review the order before requesting a quote.',
      HttpStatus.UNPROCESSABLE_ENTITY,
      report.issues
        .filter((issue) => issue.severity === DraftValidationSeverity.BLOCKING)
        .map(({ code, field, message }) => ({ code, field, message })),
    );
  }

  if (
    report.pendingChecks.includes(DraftPendingCheck.CATALOG_RECHECK) ||
    report.pendingChecks.includes(DraftPendingCheck.GEOGRAPHY_COVERAGE)
  ) {
    throw new Error('Catalog and Geography must be revalidated before pricing');
  }
}

export function toFurnitureMovingSingleTripFacts(
  draft: DraftDetailsResponseDto,
  allowDemoStorage = false,
): FurnitureMovingSingleTripFacts {
  assertFurnitureMovingQuoteReadiness(draft);
  if (draft.inspectionRequested === true) {
    throw new BusinessException(
      'ASSESSMENT_REQUIRED',
      'An approved inspection report is required before final pricing.',
      HttpStatus.UNPROCESSABLE_ENTITY,
    );
  }
  if (draft.inspectionRequested !== false || draft.tripCount !== 1) {
    throw new Error('Expected an explicit Single Trip with one persisted trip');
  }

  return toFurnitureMovingBaseFacts(
    draft,
    { flow: 'SINGLE_TRIP', count: 1 },
    allowDemoStorage,
  );
}

export function toFurnitureMovingBaseFacts<T>(
  draft: DraftDetailsResponseDto,
  trips: T,
  allowDemoStorage = false,
) {
  // Storage is manually priced under the current MVP policy. Never present
  // a movement-only calculation as the full price of a storage order.
  projectStorageQuoteSelection(draft.temporaryStorage, allowDemoStorage);

  return {
    orderId: draft.id,
    orderVersion: draft.version,
    serviceId: draft.serviceId,
    serviceSlug:
      ServiceSlug.FURNITURE_MOVING as typeof ServiceSlug.FURNITURE_MOVING,
    trips,
    origin: toLocationFacts(draft.addresses.origin),
    destination: toLocationFacts(draft.addresses.destination),
  };
}
