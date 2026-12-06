import { describe, expect, it } from 'vitest';
import { checkDraftRequirements } from './draft-rules.js';
import { evaluateDraftSubmission } from './draft-submission.js';
import type { DraftRequirements, DraftRuleState } from './draft-rules.types.js';

const now = new Date('2026-12-01T00:00:00Z');
const future = {
  startAt: '2026-12-02T10:00:00Z',
  endAt: '2026-12-02T12:00:00Z',
};
const past = {
  startAt: '2026-11-30T10:00:00Z',
  endAt: '2026-11-30T12:00:00Z',
};

describe('local submission validation', () => {
  it('collects independent missing fields, stale dates and current-state conflicts, without mutating the input', () => {
    const state: DraftRuleState = {
      addressFields: [],
      windows: { moving: past },
      inspectionRequested: false,
      tripCount: 1,
      temporaryStorage: { requested: true },
    };
    const requirements = checkDraftRequirements('FURNITURE_MOVING', state, now);
    requirements.issues.push({
      code: 'SERVICE_INACTIVE',
      field: 'serviceId',
      message: 'This service is currently inactive.',
    });
    const before = structuredClone({ requirements, state });
    const report = evaluateDraftSubmission(
      requirements,
      'FURNITURE_MOVING',
      state,
    );
    expect(report.localChecksPassed).toBe(false);
    expect(report.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'REQUIRED_FIELD',
          field: 'addresses.originAddressId',
          severity: 'BLOCKING',
          section: 'ADDRESSES',
        }),
        expect.objectContaining({
          code: 'REQUIRED_FIELD',
          field: 'addresses.destinationAddressId',
        }),
        expect.objectContaining({
          code: 'REQUIRED_FIELD',
          field: 'temporaryStorage.storageStartDate',
          section: 'EXTRAS',
        }),
        expect.objectContaining({
          code: 'WINDOW_IN_PAST',
          section: 'WINDOWS',
          category: 'INPUT',
        }),
        expect.objectContaining({
          code: 'SERVICE_INACTIVE',
          category: 'CONFLICT',
          severity: 'BLOCKING',
        }),
      ]),
    );
    expect(report.blockingSections).toEqual(
      expect.arrayContaining(['ADDRESSES', 'EXTRAS', 'WINDOWS', 'SERVICE']),
    );
    expect({ requirements, state }).toEqual(before);
  });

  it('uses the more specific issue instead of duplicate dependent or missing-field prompts', () => {
    const specific = {
      code: 'ADDRESS_MAPPING_REVIEW_REQUIRED',
      field: 'addresses.originAddressId',
      message: 'Select the logical address again.',
    };
    const scope = {
      code: 'PACKAGE_SCOPE_REQUIRED',
      field: 'packageId',
      message: 'Resolve scope.',
    };
    const requirements = {
      missingFields: ['addresses.originAddressId', 'packageId', 'packageId'],
      issues: [specific, specific, scope],
    };
    const report = evaluateDraftSubmission(requirements, 'FULL_MOVING', {});
    expect(report.issues.map(({ code, field }) => ({ code, field }))).toEqual([
      { code: specific.code, field: specific.field },
      { code: 'REQUIRED_FIELD', field: 'packageId' },
    ]);
    expect(requirements.issues).toHaveLength(3);
  });

  it('retains distinct problems with the same field/code and blocks unknown integration issues', () => {
    const issue = (message: string) => ({
      code: 'NEW_CATALOG_RULE',
      field: 'extraComponentCodes',
      message,
    });
    const requirements: DraftRequirements = {
      missingFields: [],
      issues: [issue('Review packing.'), issue('Review assembly.')],
    };
    const report = evaluateDraftSubmission(requirements, 'FULL_MOVING', {});
    expect(report.localChecksPassed).toBe(false);
    expect(report.issues).toHaveLength(2);
    expect(
      report.issues.every(
        (item) =>
          item.severity === 'BLOCKING' && item.category === 'UNCLASSIFIED',
      ),
    ).toBe(true);
  });

  it('recomputes after correction; warnings and inspection information do not block, and final checks remain pending', () => {
    const state: DraftRuleState = {
      addressFields: ['originAddressId', 'destinationAddressId'],
      windows: { moving: past },
      inspectionRequested: true,
      tripCount: null,
    };
    const evaluate = (current: DraftRuleState) =>
      evaluateDraftSubmission(
        checkDraftRequirements('FURNITURE_MOVING', current, now),
        'FURNITURE_MOVING',
        current,
      );
    expect(evaluate(state).localChecksPassed).toBe(false);
    const corrected = evaluate({ ...state, windows: { moving: future } });
    expect(corrected.localChecksPassed).toBe(true);
    expect(corrected.blockingSections).toEqual([]);
    expect(
      corrected.issues.map(({ code, severity }) => ({ code, severity })),
    ).toEqual([
      { code: 'REQUESTED_WINDOW_NOT_CONFIRMED', severity: 'WARNING' },
      { code: 'INSPECTION_PRICE_PENDING', severity: 'INFO' },
    ]);
    expect(corrected.pendingChecks).toContain('GEOGRAPHY_COVERAGE');
    expect(corrected.pendingChecks).toContain('OPERATIONAL_AVAILABILITY');
    expect(corrected).not.toHaveProperty('readyForNextAction');
    expect(state.tripCount).toBeNull();
  });
});
