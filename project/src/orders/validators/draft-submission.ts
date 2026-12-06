import {
  DraftPendingCheck,
  DraftValidationCategory,
  DraftValidationSection,
  DraftValidationSeverity,
} from '../dto/draft-readiness-response.dto.js';
import type {
  DraftSubmissionValidationReportDto,
  DraftValidationIssueDto,
} from '../dto/draft-readiness-response.dto.js';
import type {
  DraftRequirements,
  DraftRuleState,
  DraftServiceKind,
} from './draft-rules.types.js';

/** Stable backend sections, independent of the frontend's page ordering. */
function sectionFor(field: string): DraftValidationSection {
  switch (field.split('.')[0]) {
    case 'serviceId':
    case 'packageId':
      return DraftValidationSection.SERVICE;
    case 'addresses':
      return DraftValidationSection.ADDRESSES;
    case 'windows':
      return DraftValidationSection.WINDOWS;
    case 'contacts':
      return DraftValidationSection.CONTACTS;
    case 'boxQuantity':
    case 'propertyDetails':
    case 'inspectionRequested':
    case 'tripCount':
    case 'customerNotes':
      return DraftValidationSection.DETAILS;
    case 'extraComponentCodes':
    case 'temporaryStorage':
      return DraftValidationSection.EXTRAS;
    default:
      return DraftValidationSection.OTHER;
  }
}

// A deactivated selection and a stale configuration are current-state
// conflicts, not malformed fields. Do not guess the category of a new
// integration code: it remains blocking until its contract is reviewed.
const CONFLICT_CODES = new Set([
  'SERVICE_INACTIVE',
  'PACKAGE_INACTIVE',
  'PACKAGE_CONFIGURATION_REVIEW_REQUIRED',
  'FULL_MOVING_LEGACY_INSPECTION',
  'STOP_SCOPE_REVIEW_REQUIRED',
  'SINGLE_TRIP_COUNT_MISMATCH',
  'INSPECTION_TRIP_COUNT_MISMATCH',
  'ADDRESS_RESELECTION_REQUIRED',
  'ADDRESS_NOT_FOUND',
  'AREA_NOT_FOUND',
  'LOCATION_NOT_COVERED',
  'LOCATION_OUTSIDE_AREA',
]);
const INPUT_CODES = new Set([
  'FIELD_NOT_APPLICABLE',
  'WINDOWS_OUT_OF_ORDER',
  'WINDOW_IN_PAST',
  'EXTRA_NOT_ALLOWED',
  'STORAGE_DATE_NOT_ALLOWED',
  'STORAGE_START_IN_PAST',
  'STORAGE_END_NOT_FUTURE',
  'STORAGE_DATES_OUT_OF_ORDER',
  'ADDRESS_MAPPING_REVIEW_REQUIRED',
  'BOX_QUANTITY_REVIEW_REQUIRED',
]);

const ADVISORY_CODES = new Set([
  'PACKAGE_AREA_OUTSIDE_RANGE',
  'PACKAGE_ROOMS_OUTSIDE_RANGE',
]);

function categoryFor(code: string): DraftValidationCategory {
  if (CONFLICT_CODES.has(code)) return DraftValidationCategory.CONFLICT;
  if (INPUT_CODES.has(code)) return DraftValidationCategory.INPUT;
  return DraftValidationCategory.UNCLASSIFIED;
}

function missingMessage(field: string): string {
  if (field.startsWith('addresses.')) return 'Select a required address.';
  if (field.startsWith('windows.')) return 'Select a required time window.';
  switch (field) {
    case 'packageId':
      return 'Choose a package.';
    case 'boxQuantity':
      return 'Enter the required box quantity.';
    case 'inspectionRequested':
      return 'Choose Single Trip or request an inspection.';
    case 'propertyDetails':
      return 'Enter the property area or room count.';
    case 'temporaryStorage.storageStartDate':
      return 'Choose the storage start date.';
    case 'temporaryStorage.storageEndDate':
      return 'Choose the storage end date.';
    default:
      return 'Complete the required field.';
  }
}

/**
 * Read-only evaluation of the results already produced by the local rules
 * and shared Catalog/stop review. It does not rerun rules, perform external
 * calls, write a draft, authorize a submission, or imply quote readiness.
 * Final submission must recompute the requirements in its own transaction
 * and perform the pending checks; never trust a previously returned report.
 */
export function evaluateDraftSubmission(
  requirements: DraftRequirements,
  kind: DraftServiceKind,
  state: Pick<DraftRuleState, 'inspectionRequested' | 'windows'>,
): DraftSubmissionValidationReportDto {
  const issues: DraftValidationIssueDto[] = [];
  const seen = new Set<string>();
  const add = (issue: DraftValidationIssueDto) => {
    const key = JSON.stringify([issue.code, issue.field, issue.message]);
    if (!seen.has(key)) {
      seen.add(key);
      issues.push(issue);
    }
  };
  const missingFields = new Set(requirements.missingFields);

  for (const issue of requirements.issues) {
    // Missing package selection already explains why its scope is unavailable.
    // Keep the legacy issue list intact, but avoid prompting twice in this report.
    if (
      issue.code === 'PACKAGE_SCOPE_REQUIRED' &&
      missingFields.has('packageId')
    )
      continue;

    const { code, field, message } = issue;
    add({
      code,
      field,
      message,
      severity: ADVISORY_CODES.has(code)
        ? DraftValidationSeverity.WARNING
        : DraftValidationSeverity.BLOCKING,
      category: ADVISORY_CODES.has(code)
        ? DraftValidationCategory.NOTICE
        : categoryFor(code),
      section: sectionFor(field),
    });
  }

  for (const field of missingFields) {
    // A specific blocking error such as ADDRESS_MAPPING_REVIEW_REQUIRED
    // already tells the customer how to complete this field.
    if (
      issues.some(
        (issue) =>
          issue.field === field &&
          issue.severity === DraftValidationSeverity.BLOCKING,
      )
    )
      continue;
    add({
      code: 'REQUIRED_FIELD',
      field,
      message: missingMessage(field),
      severity: DraftValidationSeverity.BLOCKING,
      category: DraftValidationCategory.INPUT,
      section: sectionFor(field),
    });
  }

  // These notices do not change the approved business rules or block saving.
  if (
    Object.values(state.windows ?? {}).some((window) => window != null) &&
    !issues.some((issue) => issue.section === DraftValidationSection.WINDOWS)
  ) {
    add({
      code: 'REQUESTED_WINDOW_NOT_CONFIRMED',
      field: 'windows',
      message: 'Your requested time window is not a confirmed appointment.',
      severity: DraftValidationSeverity.WARNING,
      category: DraftValidationCategory.NOTICE,
      section: DraftValidationSection.WINDOWS,
    });
  }
  if (kind === 'FURNITURE_MOVING' && state.inspectionRequested === true) {
    add({
      code: 'INSPECTION_PRICE_PENDING',
      field: 'inspectionRequested',
      message:
        'The final moving price is determined after the inspection report is approved.',
      severity: DraftValidationSeverity.INFO,
      category: DraftValidationCategory.NOTICE,
      section: DraftValidationSection.DETAILS,
    });
  }

  const blockingSections = [
    ...new Set(
      issues
        .filter((issue) => issue.severity === DraftValidationSeverity.BLOCKING)
        .map((issue) => issue.section),
    ),
  ];

  return {
    localChecksPassed: blockingSections.length === 0,
    blockingSections,
    issues,
    pendingChecks: [
      DraftPendingCheck.CATALOG_RECHECK,
      DraftPendingCheck.GEOGRAPHY_COVERAGE,
      DraftPendingCheck.OPERATIONAL_AVAILABILITY,
      DraftPendingCheck.WORKFLOW_PREREQUISITES,
    ],
  };
}
