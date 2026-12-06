import { isDeepStrictEqual } from 'node:util';
import { HttpStatus } from '@nestjs/common';
import type { EntityManager } from 'typeorm';

import { BusinessException } from '../../common/exceptions/business.exception.js';
import type {
  DraftContactsDto,
  DraftContactDto,
} from '../dto/draft-contacts.dto.js';
import type { DraftTimeWindowDto } from '../dto/draft-time-window.dto.js';
import type { UpdateDraftOrderDto } from '../dto/update-draft-order.dto.js';
import type { OrderStopEntity } from '../entities/order-stop.entity.js';
import { OrderStopType } from '../enums/order-stop-type.enum.js';
import type {
  DraftAddressField,
  DraftIssue,
  DraftPhase,
} from '../validators/draft-rules.types.js';
import { normalizeWindow } from './draft-request-config.js';
import type { DraftRequestConfig } from './draft-request-config.js';
import type { OrderDraftPolicy } from './order-catalog.port.js';
import type {
  OrderGeographyPort,
  ResolvedOrderAddress,
} from './order-geography.port.js';

type ContactField = keyof DraftContactsDto;
type StopFields = Pick<
  OrderStopEntity,
  | 'orderId'
  | 'sequenceNo'
  | 'stopType'
  | 'addressId'
  | 'addressSnapshot'
  | 'contactName'
  | 'contactPhone'
  | 'windowStartAt'
  | 'windowEndAt'
> & { id?: string };

interface StopDefinition {
  stopType: OrderStopType;
  address: DraftAddressField;
  phase: DraftPhase;
  contact: ContactField;
  sequenceNo: number;
}

const delivery = (address: DraftAddressField): StopDefinition => ({
  stopType: OrderStopType.BOX_DELIVERY,
  address,
  phase: 'boxDelivery',
  contact: 'boxDelivery',
  sequenceNo: 1,
});
const pickup: StopDefinition = {
  stopType: OrderStopType.PICKUP,
  address: 'originAddressId',
  phase: 'moving',
  contact: 'pickup',
  sequenceNo: 2,
};
const dropoff: StopDefinition = {
  stopType: OrderStopType.DROPOFF,
  address: 'destinationAddressId',
  phase: 'moving',
  contact: 'dropoff',
  sequenceNo: 3,
};
const returning = (address: DraftAddressField): StopDefinition => ({
  stopType: OrderStopType.BOX_RETURN_PICKUP,
  address,
  phase: 'boxReturn',
  contact: 'boxReturnPickup',
  sequenceNo: 4,
});

export function getStopPlan(policy: OrderDraftPolicy): StopDefinition[] {
  switch (policy.kind) {
    case 'BOX_RENTAL':
      return [
        delivery('boxDeliveryAddressId'),
        returning('boxReturnAddressId'),
      ];
    case 'BOX_RENTAL_MOVING':
      return [
        delivery('originAddressId'),
        pickup,
        dropoff,
        returning('destinationAddressId'),
      ];
    case 'FURNITURE_MOVING':
      return [pickup, dropoff];
    case 'FULL_MOVING': {
      const plan = [pickup, dropoff];
      const scope = policy.fullMovingScope;
      if (!scope) return plan;
      const hasDelivery = scope.phases.includes('boxDelivery');
      const hasReturn = scope.phases.includes('boxReturn');
      if (
        hasDelivery !== scope.contacts.includes('boxDelivery') ||
        hasReturn !== scope.contacts.includes('boxReturnPickup')
      ) {
        throw new Error('Inconsistent Full Moving scope');
      }
      if (hasDelivery) {
        const address = policy.fullMovingBoxAddresses?.boxDelivery;
        if (!address)
          throw new Error('Full Moving delivery mapping is unresolved');
        plan.unshift(delivery(address));
      }
      if (hasReturn) {
        const address = policy.fullMovingBoxAddresses?.boxReturn;
        if (!address)
          throw new Error('Full Moving return mapping is unresolved');
        plan.push(returning(address));
      }
      return plan;
    }
  }
}

function fields(stop: OrderStopEntity): StopFields {
  const {
    id,
    orderId,
    sequenceNo,
    stopType,
    addressId,
    addressSnapshot,
    contactName,
    contactPhone,
    windowStartAt,
    windowEndAt,
  } = stop;
  return {
    id,
    orderId,
    sequenceNo,
    stopType,
    addressId,
    addressSnapshot,
    contactName,
    contactPhone,
    windowStartAt,
    windowEndAt,
  };
}

function snapshotUsable(value: Record<string, unknown>): boolean {
  return (
    !!value &&
    Number.isSafeInteger(value.schema_version) &&
    Number(value.schema_version) > 0
  );
}

function stopWindow(stop: StopFields): DraftTimeWindowDto | undefined {
  if (stop.windowStartAt && stop.windowEndAt)
    return {
      startAt: stop.windowStartAt.toISOString(),
      endAt: stop.windowEndAt.toISOString(),
    };
  if (stop.windowStartAt || stop.windowEndAt)
    throw new Error('Incomplete persisted stop window');
  return undefined;
}

function byType(stops: StopFields[]): Map<OrderStopType, StopFields> {
  const map = new Map(stops.map((stop) => [stop.stopType, stop]));
  if (map.size !== stops.length) throw new Error('Duplicate draft stop type');
  return map;
}

/** One logical phase window; never use pending JSON as a second source. */
export function readPhaseWindows(
  plan: StopDefinition[],
  stops: StopFields[],
  config: DraftRequestConfig,
) {
  const windows: Partial<Record<DraftPhase, DraftTimeWindowDto>> = {
    ...config.pendingWindows,
  };
  const existing = byType(stops);
  const seen = new Set<DraftPhase>();
  for (const definition of plan) {
    const stop = existing.get(definition.stopType);
    if (!stop) continue;
    const value = stopWindow(stop);
    if (!seen.has(definition.phase)) {
      if (windows[definition.phase] !== undefined)
        throw new Error('Duplicate window source');
      if (value) windows[definition.phase] = value;
      seen.add(definition.phase);
    } else if (!isDeepStrictEqual(windows[definition.phase], value)) {
      throw new Error('Inconsistent windows for one moving phase');
    }
  }
  return windows;
}

export interface DraftStopState {
  addressFields: DraftAddressField[];
  windows: Partial<Record<DraftPhase, DraftTimeWindowDto>>;
  originSnapshot: Record<string, unknown> | null;
  issues: DraftIssue[];
  selectedAddresses: Map<DraftAddressField, StopFields>;
}

export interface DraftStopChanges extends DraftStopState {
  changed: StopFields[];
}

function hasObsoleteStopData(
  plan: StopDefinition[],
  stops: StopFields[],
  config: DraftRequestConfig,
): boolean {
  return (
    stops.some((stop) => !plan.some((def) => def.stopType === stop.stopType)) ||
    Object.keys(config.pendingWindows ?? {}).some(
      (phase) => !plan.some((def) => def.phase === phase),
    ) ||
    Object.keys(config.pendingContacts ?? {}).some(
      (contact) => !plan.some((def) => def.contact === contact),
    )
  );
}

/** Read the persisted logical selections with no mutations or provider calls. */
export function inspectDraftStops(
  policy: OrderDraftPolicy,
  stops: StopFields[],
  config: DraftRequestConfig,
): DraftStopState {
  const plan = getStopPlan(policy);
  const existing = byType(stops);
  const windows = readPhaseWindows(plan, stops, config);
  const issues: DraftIssue[] = [];
  if (hasObsoleteStopData(plan, stops, config)) {
    issues.push({
      code: 'STOP_SCOPE_REVIEW_REQUIRED',
      field: 'packageId',
      message:
        'Existing stop data no longer matches the current package scope.',
    });
  }
  for (const stop of stops) {
    if (!snapshotUsable(stop.addressSnapshot))
      throw new Error('Invalid persisted stop snapshot');
    const def = plan.find((item) => item.stopType === stop.stopType);
    if (def && config.pendingContacts?.[def.contact])
      throw new Error('Duplicate contact source');
  }

  const addressFields: DraftAddressField[] = [];
  const selectedAddresses = new Map<DraftAddressField, StopFields>();
  for (const address of new Set(plan.map((def) => def.address))) {
    const group = plan
      .filter((def) => def.address === address)
      .map((def) => existing.get(def.stopType));
    const present = group.filter(
      (stop): stop is StopFields => stop !== undefined,
    );
    const first = present[0];
    if (!first) continue;
    if (
      present.every((stop) =>
        isDeepStrictEqual(stop.addressSnapshot, first.addressSnapshot),
      )
    ) {
      selectedAddresses.set(address, first);
      if (present.length === group.length) addressFields.push(address);
    } else {
      issues.push({
        code: 'ADDRESS_MAPPING_REVIEW_REQUIRED',
        field: 'addresses.' + address,
        message: 'Select the logical address again to reconcile its stops.',
      });
    }
  }
  return {
    addressFields,
    windows,
    selectedAddresses,
    issues,
    originSnapshot: existing.get(OrderStopType.PICKUP)?.addressSnapshot ?? null,
  };
}

/**
 * Prepare stop rows without writing anything. Known layouts use fixed sequence
 * ranks (gaps are intentional) so adding a phase never renumbers another stop.
 */
export async function planDraftStops(
  orderId: string,
  customer: {
    id: string;
    contactName: string | null;
    contactPhone: string | null;
  },
  policy: OrderDraftPolicy,
  currentStops: OrderStopEntity[],
  config: DraftRequestConfig,
  patch: UpdateDraftOrderDto,
  geography: OrderGeographyPort,
  manager: EntityManager,
  packageChanging: boolean,
): Promise<DraftStopChanges> {
  const plan = getStopPlan(policy);
  const existing = byType(currentStops.map(fields));
  const windows = readPhaseWindows(plan, [...existing.values()], config);
  if (
    packageChanging &&
    hasObsoleteStopData(plan, [...existing.values()], config)
  ) {
    throw new BusinessException(
      'PACKAGE_SCOPE_REVIEW_REQUIRED',
      'The existing stop data needs review before changing package scope.',
      HttpStatus.CONFLICT,
    );
  }

  for (const phase of new Set(plan.map((def) => def.phase))) {
    const supplied = patch.windows?.[phase];
    if (supplied === null) delete windows[phase];
    else if (supplied !== undefined) windows[phase] = normalizeWindow(supplied);
  }

  const selected = new Map<DraftAddressField, ResolvedOrderAddress>();
  const resolvedById = new Map<string, ResolvedOrderAddress>();
  for (const address of new Set(plan.map((def) => def.address))) {
    const id = patch.addresses?.[address];
    if (id === undefined) continue;
    let resolved = resolvedById.get(id.toLowerCase());
    if (!resolved) {
      resolved = await geography.resolveOwnedCoveredAddress(
        id,
        customer.id,
        manager,
      );
      if (
        resolved.addressId.toLowerCase() !== id.toLowerCase() ||
        !snapshotUsable(resolved.snapshot)
      ) {
        throw new Error('Invalid Geography snapshot contract');
      }
      resolvedById.set(id.toLowerCase(), resolved);
    }
    selected.set(address, resolved);
  }

  const pendingWindows = { ...config.pendingWindows };
  const pendingContacts = { ...config.pendingContacts };
  const changed: StopFields[] = [];
  const projected = new Map(existing);
  for (const def of plan) {
    const old = existing.get(def.stopType);
    if (old && !snapshotUsable(old.addressSnapshot))
      throw new Error('Invalid persisted stop snapshot');
    if (old && pendingContacts[def.contact])
      throw new Error('Duplicate contact source');

    // With no new selection, preserve existing snapshots. For a newly needed
    // sibling stop, reuse the already-saved snapshot of the same logical address.
    const sibling = plan
      .filter((candidate) => candidate.address === def.address)
      .map((candidate) => existing.get(candidate.stopType))
      .find(
        (candidate) => candidate && snapshotUsable(candidate.addressSnapshot),
      );
    const chosen = selected.get(def.address);
    const previousAddress = old ?? (packageChanging ? sibling : undefined);
    const addressId = chosen
      ? chosen.addressId
      : (previousAddress?.addressId ?? null);
    const addressSnapshot =
      chosen?.snapshot ?? previousAddress?.addressSnapshot;
    const overrides: DraftContactDto = {
      ...pendingContacts[def.contact],
      ...Object.fromEntries(
        Object.entries(patch.contacts?.[def.contact] ?? {}).filter(
          ([, value]) => value !== undefined,
        ),
      ),
    };

    if (!addressSnapshot) {
      if (Object.keys(overrides).length > 0)
        pendingContacts[def.contact] = overrides;
      continue;
    }
    delete pendingContacts[def.contact];
    const phaseWindow = windows[def.phase];
    const next: StopFields = {
      ...(old ? { id: old.id } : {}),
      orderId,
      sequenceNo: old?.sequenceNo ?? def.sequenceNo,
      stopType: def.stopType,
      addressId,
      addressSnapshot,
      contactName:
        overrides.contactName !== undefined
          ? overrides.contactName
          : old
            ? old.contactName
            : customer.contactName,
      contactPhone:
        overrides.contactPhone !== undefined
          ? overrides.contactPhone
          : old
            ? old.contactPhone
            : customer.contactPhone,
      windowStartAt: phaseWindow ? new Date(phaseWindow.startAt) : null,
      windowEndAt: phaseWindow ? new Date(phaseWindow.endAt) : null,
    };
    projected.set(def.stopType, next);
    if (!old || !isDeepStrictEqual(old, next)) changed.push(next);
  }

  for (const phase of new Set(plan.map((def) => def.phase))) {
    if (plan.some((def) => def.phase === phase && projected.has(def.stopType)))
      delete pendingWindows[phase];
    else if (windows[phase]) pendingWindows[phase] = windows[phase];
    else delete pendingWindows[phase];
  }
  if (Object.keys(pendingWindows).length)
    config.pendingWindows = pendingWindows;
  else delete config.pendingWindows;
  if (Object.keys(pendingContacts).length)
    config.pendingContacts = pendingContacts;
  else delete config.pendingContacts;

  return {
    changed,
    ...inspectDraftStops(policy, [...projected.values()], config),
  };
}
