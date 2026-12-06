import { isFutureBookableWindow } from '../../common/time/bookable-window.js';
import {
  checkStorageRequirements,
  validateStoragePatch,
} from './draft-storage.js';
import type { DraftContactsDto } from '../dto/draft-contacts.dto.js';
import type { UpdateDraftOrderDto } from '../dto/update-draft-order.dto.js';
import type {
  DraftAddressField,
  DraftIssue,
  DraftPhase,
  DraftRequirements,
  DraftRuleState,
  DraftServiceKind,
  DraftTimeWindowState,
  DraftWindowsState,
  FullMovingScope,
} from './draft-rules.types.js';

type ContactField = keyof DraftContactsDto;
interface ServiceRules {
  addresses: readonly DraftAddressField[];
  phases: readonly DraftPhase[];
  contacts: readonly ContactField[];
  package: boolean;
  property: boolean;
  boxQuantity: boolean;
  inspection: boolean;
  extras: readonly string[];
}

const RENTAL_ADDRESSES = [
  'boxDeliveryAddressId',
  'boxReturnAddressId',
] as const;
const MOVING_ADDRESSES = ['originAddressId', 'destinationAddressId'] as const;
const RENTAL_PHASES = ['boxDelivery', 'boxReturn'] as const;
const MOVING_PHASES = ['moving'] as const;
const ALL_PHASES = ['boxDelivery', 'moving', 'boxReturn'] as const;
const RENTAL_CONTACTS = ['boxDelivery', 'boxReturnPickup'] as const;
const MOVING_CONTACTS = ['pickup', 'dropoff'] as const;
const ALL_CONTACTS = [
  'boxDelivery',
  'pickup',
  'dropoff',
  'boxReturnPickup',
] as const;

const RULES: Record<DraftServiceKind, ServiceRules> = {
  BOX_RENTAL: {
    addresses: RENTAL_ADDRESSES,
    phases: RENTAL_PHASES,
    contacts: RENTAL_CONTACTS,
    package: false,
    property: false,
    boxQuantity: true,
    inspection: false,
    extras: [],
  },
  BOX_RENTAL_MOVING: {
    addresses: MOVING_ADDRESSES,
    phases: ALL_PHASES,
    contacts: ALL_CONTACTS,
    package: false,
    property: false,
    boxQuantity: true,
    inspection: false,
    extras: ['PACKING'],
  },
  FURNITURE_MOVING: {
    addresses: MOVING_ADDRESSES,
    phases: MOVING_PHASES,
    contacts: MOVING_CONTACTS,
    package: false,
    property: false,
    boxQuantity: false,
    inspection: true,
    extras: [],
  },
  FULL_MOVING: {
    addresses: MOVING_ADDRESSES,
    phases: MOVING_PHASES,
    contacts: MOVING_CONTACTS,
    package: true,
    property: true,
    boxQuantity: false,
    inspection: false,
    extras: [],
  },
};

function rulesFor(
  kind: DraftServiceKind,
  scope?: FullMovingScope,
  allowedExtras?: readonly string[],
): ServiceRules {
  const rules = RULES[kind];
  if (kind !== 'FULL_MOVING' || !scope) {
    return { ...rules, extras: allowedExtras ?? rules.extras };
  }
  return {
    ...rules,
    phases: ALL_PHASES.filter(
      (phase) => phase === 'moving' || scope.phases.includes(phase),
    ),
    contacts: ALL_CONTACTS.filter(
      (contact) =>
        contact === 'pickup' ||
        contact === 'dropoff' ||
        scope.contacts.includes(contact),
    ),
    boxQuantity: scope.allowsBoxQuantityUpdate,
    extras: scope.allowedExtraComponentCodes,
  };
}

function issue(code: string, field: string, message: string): DraftIssue {
  return { code, field, message };
}

function rejectField(field: string): DraftIssue {
  return issue(
    'FIELD_NOT_APPLICABLE',
    field,
    'This field is not applicable to the selected service or package.',
  );
}

function checkFields<T extends object>(
  value: T | undefined,
  prefix: string,
  allowed: readonly (keyof T)[],
): DraftIssue[] {
  if (!value) return [];
  const issues: DraftIssue[] = [];
  for (const key of Object.keys(value) as (keyof T)[]) {
    if (value[key] !== undefined && !allowed.includes(key)) {
      issues.push(rejectField(prefix + '.' + String(key)));
    }
  }
  return issues;
}

// Same eligibility as Scheduling, Booking and Order Recovery: now < start < end.
function past(window: DraftTimeWindowState, now: Date): boolean {
  return !isFutureBookableWindow(window, now);
}

function phaseOrderIssues(
  windows: DraftWindowsState | undefined,
  phases: readonly DraftPhase[],
  changed?: ReadonlySet<DraftPhase>,
): DraftIssue[] {
  const issues: DraftIssue[] = [];
  // Check all provided pairs, even when the middle phase is still missing.
  for (let i = 0; i < phases.length; i++) {
    const earlier = phases[i];
    const first = windows?.[earlier];
    if (!first) continue;
    for (const later of phases.slice(i + 1)) {
      const second = windows?.[later];
      if (!second || (changed && !changed.has(earlier) && !changed.has(later)))
        continue;
      if (Date.parse(first.endAt) > Date.parse(second.startAt)) {
        issues.push(
          issue(
            'WINDOWS_OUT_OF_ORDER',
            'windows.' + later,
            'The ' +
              later +
              ' window must start at or after the ' +
              earlier +
              ' window ends.',
          ),
        );
      }
    }
  }
  return issues;
}

function extraIssues(
  codes: readonly string[] | undefined,
  rules: ServiceRules,
): DraftIssue[] {
  return (codes ?? [])
    .filter(
      (code) => code === 'TEMPORARY_STORAGE' || !rules.extras.includes(code),
    )
    .map((code) =>
      issue(
        'EXTRA_NOT_ALLOWED',
        'extraComponentCodes',
        'The selected service or package does not support extra ' + code + '.',
      ),
    );
}

/**
 * Check supplied, structurally validated PATCH fields only.
 * Return immediate business errors (service maps to BusinessException).
 * Missing later fields and stale unrelated selections do not block saving.
 * All inputs are read-only; no DB, HTTP, pricing, or implicit submission.
 * For a package change, scope MUST describe the proposed package, not the old one.
 */
export function validateDraftPatch(
  kind: DraftServiceKind,
  current: DraftRuleState,
  patch: UpdateDraftOrderDto,
  now: Date,
  scope?: FullMovingScope,
  allowedExtras?: readonly string[],
): DraftIssue[] {
  const rules = rulesFor(kind, scope, allowedExtras);
  const issues: DraftIssue[] = [
    ...checkFields(patch.addresses, 'addresses', rules.addresses),
    ...checkFields(patch.windows, 'windows', rules.phases),
    ...checkFields(patch.contacts, 'contacts', rules.contacts),
  ];

  const scalars = [
    ['packageId', rules.package],
    ['propertyDetails', rules.property],
    ['boxQuantity', rules.boxQuantity],
    ['boxCalculator', kind === 'BOX_RENTAL' || kind === 'BOX_RENTAL_MOVING'],
    ['inspectionRequested', rules.inspection],
  ] as const;
  for (const [field, allowed] of scalars) {
    if (!allowed && patch[field] !== undefined) issues.push(rejectField(field));
  }

  // Full Moving optional scope is not guessed from a package ID.
  if (
    kind === 'FULL_MOVING' &&
    !scope &&
    (patch.extraComponentCodes?.length ?? 0) > 0
  ) {
    issues.push(
      issue(
        'PACKAGE_SCOPE_REQUIRED',
        'extraComponentCodes',
        'Resolve the package and supported components before choosing extras.',
      ),
    );
  } else {
    issues.push(...extraIssues(patch.extraComponentCodes, rules));
  }

  const changed = new Set<DraftPhase>();
  const mergedWindows: DraftWindowsState = { ...current.windows };
  for (const phase of rules.phases) {
    const supplied = patch.windows?.[phase];
    if (supplied === undefined) continue;
    changed.add(phase);
    mergedWindows[phase] = supplied; // Explicit null clears.
    if (supplied && past(supplied, now)) {
      issues.push(
        issue(
          'WINDOW_IN_PAST',
          'windows.' + phase,
          'A newly selected window cannot start in the past.',
        ),
      );
    }
  }
  issues.push(...phaseOrderIssues(mergedWindows, rules.phases, changed));

  if (patch.temporaryStorage) {
    issues.push(
      ...validateStoragePatch(
        current.temporaryStorage,
        patch.temporaryStorage,
        now,
      ),
    );
  }
  return issues;
}

/**
 * Report known local completion requirements for a saved draft.
 * The caller must ALSO verify catalog activation/eligibility, address coverage,
 * assessment policy, operational windows and other next-action prerequisites.
 * In particular this is not the final assessment or quote readiness decision.
 */
export function checkDraftRequirements(
  kind: DraftServiceKind,
  state: DraftRuleState,
  now: Date,
  scope?: FullMovingScope,
  allowedExtras?: readonly string[],
): DraftRequirements {
  const rules = rulesFor(kind, scope, allowedExtras);
  const missingFields: string[] = [];
  const issues: DraftIssue[] = [];
  for (const field of rules.addresses) {
    if (!state.addressFields.includes(field))
      missingFields.push('addresses.' + field);
  }
  for (const phase of rules.phases) {
    const window = state.windows?.[phase];
    if (!window) missingFields.push('windows.' + phase);
    else if (past(window, now)) {
      issues.push(
        issue(
          'WINDOW_IN_PAST',
          'windows.' + phase,
          'Choose a new future window.',
        ),
      );
    }
  }
  issues.push(...phaseOrderIssues(state.windows, rules.phases));

  if (
    (kind === 'BOX_RENTAL' || kind === 'BOX_RENTAL_MOVING') &&
    state.boxQuantity == null
  ) {
    missingFields.push('boxQuantity');
  }
  if (kind === 'FURNITURE_MOVING') {
    if (state.inspectionRequested === undefined) {
      missingFields.push('inspectionRequested');
    } else if (state.inspectionRequested === false && state.tripCount !== 1) {
      issues.push(
        issue(
          'SINGLE_TRIP_COUNT_MISMATCH',
          'tripCount',
          'A Single Trip draft must have tripCount equal to 1.',
        ),
      );
    } else if (
      state.inspectionRequested === true &&
      state.tripCount !== (state.approvedInspectionTripCount ?? null)
    ) {
      issues.push(
        issue(
          'INSPECTION_TRIP_COUNT_MISMATCH',
          'tripCount',
          'The trip count must match the approved inspection result, or remain unset before approval.',
        ),
      );
    }
  }

  if (kind === 'FULL_MOVING') {
    if (state.packageId == null) missingFields.push('packageId');
    if (state.inspectionRequested === true) {
      issues.push(
        issue(
          'FULL_MOVING_LEGACY_INSPECTION',
          'inspectionRequested',
          'Inspection is not part of an MVP Full Moving package. Restart this legacy draft to continue.',
        ),
      );
    }
    if (
      state.propertyDetails?.areaM2 == null &&
      state.propertyDetails?.roomsCount == null
    ) {
      missingFields.push('propertyDetails');
    }
    if (!scope) {
      issues.push(
        issue(
          'PACKAGE_SCOPE_REQUIRED',
          'packageId',
          'Package/component scope must be resolved before final quote readiness.',
        ),
      );
    }
  }
  if (kind !== 'FULL_MOVING' || scope) {
    issues.push(...extraIssues(state.extraComponentCodes, rules));
  }

  const storage = checkStorageRequirements(state.temporaryStorage, now);
  missingFields.push(...storage.missingFields);
  issues.push(...storage.issues);
  return { missingFields, issues };
}
