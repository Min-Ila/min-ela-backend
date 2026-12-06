import type { EntityManager } from 'typeorm';
import { checkDraftRequirements } from '../validators/draft-rules.js';
import { evaluateDraftSubmission } from '../validators/draft-submission.js';
import type {
  DraftIssue,
  EvaluatedDraftRequirements,
  DraftRuleState,
} from '../validators/draft-rules.types.js';
import type {
  OrderCatalogPort,
  OrderDraftPolicy,
} from './order-catalog.port.js';

/** Shared read/save review. Deliberately not final authorization for a quote. */
export async function reviewDraftRequirements(
  manager: EntityManager,
  catalog: OrderCatalogPort,
  policy: OrderDraftPolicy,
  state: DraftRuleState,
  stopIssues: DraftIssue[],
  originSnapshot: Record<string, unknown> | null,
  now: Date,
): Promise<EvaluatedDraftRequirements> {
  const issues: DraftIssue[] = [...stopIssues];
  if (!policy.serviceActive)
    issues.push({
      code: 'SERVICE_INACTIVE',
      field: 'serviceId',
      message: 'This service is currently inactive.',
    });
  if (state.packageId != null && policy.packageActive !== true)
    issues.push({
      code: 'PACKAGE_INACTIVE',
      field: 'packageId',
      message: 'Review the selected package.',
    });
  if (policy.kind === 'FULL_MOVING' && state.packageId != null) {
    issues.push(
      ...(await catalog.reviewPackageEligibility(
        state.packageId,
        originSnapshot,
        state.propertyDetails ?? { areaM2: null, roomsCount: null },
        manager,
      )),
    );
    if (
      state.boxQuantity !== undefined &&
      !policy.fullMovingScope?.allowsBoxQuantityUpdate
    ) {
      issues.push({
        code: 'BOX_QUANTITY_REVIEW_REQUIRED',
        field: 'boxQuantity',
        message:
          'Review the previous box quantity against the selected package.',
      });
    }
  }
  const requirements = checkDraftRequirements(
    policy.kind,
    state,
    now,
    policy.fullMovingScope,
    policy.allowedExtraComponentCodes,
  );
  // Project issue fields at the shared read/save boundary. Do not expose
  // additional properties accidentally returned by an integration.
  const result = {
    missingFields: requirements.missingFields,
    issues: [...requirements.issues, ...issues].map(
      ({ code, field, message }) => ({
        code,
        field,
        message,
      }),
    ),
  };
  return {
    ...result,
    validation: evaluateDraftSubmission(result, policy.kind, state),
  };
}
