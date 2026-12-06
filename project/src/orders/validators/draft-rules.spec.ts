import { describe, expect, it } from 'vitest';

import { checkDraftRequirements, validateDraftPatch } from './draft-rules.js';
import type { DraftRuleState, FullMovingScope } from './draft-rules.types.js';

const NOW = new Date('2026-12-01T00:00:00Z');
const empty: DraftRuleState = { addressFields: [] };
const delivery = {
  startAt: '2026-12-10T08:00:00Z',
  endAt: '2026-12-10T10:00:00Z',
};
const moving = {
  startAt: '2026-12-10T10:00:00Z',
  endAt: '2026-12-10T12:00:00Z',
};
const returning = {
  startAt: '2026-12-11T08:00:00Z',
  endAt: '2026-12-11T10:00:00Z',
};
const scope: FullMovingScope = {
  phases: ['boxDelivery', 'moving', 'boxReturn'],
  contacts: ['boxDelivery', 'pickup', 'dropoff', 'boxReturnPickup'],
  allowsBoxQuantityUpdate: false,
  allowedExtraComponentCodes: ['PACKING'],
};

describe('Orders draft business rules', () => {
  it('permits a partial step while reporting incomplete requirements', () => {
    expect(
      validateDraftPatch(
        'BOX_RENTAL',
        empty,
        { expectedVersion: 1, boxQuantity: 20 },
        NOW,
      ),
    ).toEqual([]);
    const result = checkDraftRequirements(
      'BOX_RENTAL',
      { ...empty, boxQuantity: 20 },
      NOW,
    );
    expect(result.missingFields).toEqual([
      'addresses.boxDeliveryAddressId',
      'addresses.boxReturnAddressId',
      'windows.boxDelivery',
      'windows.boxReturn',
    ]);
  });

  it('rejects fields and extras from a different service', () => {
    const result = validateDraftPatch(
      'FURNITURE_MOVING',
      empty,
      {
        expectedVersion: 1,
        boxQuantity: 20,
        packageId: 1,
        extraComponentCodes: ['PACKING'],
      },
      NOW,
    );
    expect(result.map((i) => i.field)).toEqual([
      'packageId',
      'boxQuantity',
      'extraComponentCodes',
    ]);
    expect(
      validateDraftPatch(
        'BOX_RENTAL_MOVING',
        empty,
        {
          expectedVersion: 1,
          inspectionRequested: false,
        },
        NOW,
      ),
    ).toMatchObject([
      { code: 'FIELD_NOT_APPLICABLE', field: 'inspectionRequested' },
    ]);
  });

  it('checks a new window against persisted phases, including a missing middle phase', () => {
    const current: DraftRuleState = {
      ...empty,
      windows: { boxDelivery: delivery },
    };
    expect(
      validateDraftPatch(
        'BOX_RENTAL_MOVING',
        current,
        {
          expectedVersion: 1,
          windows: {
            boxReturn: {
              startAt: '2026-12-10T09:00:00Z',
              endAt: '2026-12-10T10:00:00Z',
            },
          },
        },
        NOW,
      ),
    ).toMatchObject([
      { code: 'WINDOWS_OUT_OF_ORDER', field: 'windows.boxReturn' },
    ]);
    expect(
      validateDraftPatch(
        'BOX_RENTAL_MOVING',
        current,
        {
          expectedVersion: 1,
          windows: { moving, boxReturn: returning },
        },
        NOW,
      ),
    ).toEqual([]);
    expect(
      validateDraftPatch(
        'BOX_RENTAL_MOVING',
        current,
        {
          expectedVersion: 1,
          windows: { boxDelivery: null },
        },
        NOW,
      ),
    ).toEqual([]);
  });

  it('preserves stale windows on unrelated edits but reports them for completion', () => {
    const now = new Date('2026-12-12T00:00:00Z');
    const current: DraftRuleState = {
      ...empty,
      windows: { boxDelivery: delivery },
    };
    expect(
      validateDraftPatch(
        'BOX_RENTAL',
        current,
        { expectedVersion: 1, customerNotes: 'note' },
        now,
      ),
    ).toEqual([]);
    expect(
      checkDraftRequirements('BOX_RENTAL', current, now).issues,
    ).toMatchObject([{ code: 'WINDOW_IN_PAST', field: 'windows.boxDelivery' }]);
    expect(
      validateDraftPatch(
        'BOX_RENTAL',
        empty,
        {
          expectedVersion: 1,
          windows: { boxDelivery: delivery },
        },
        now,
      ),
    ).toMatchObject([{ code: 'WINDOW_IN_PAST' }]);
  });

  it.each([
    ['one millisecond before start', -1, []],
    ['exactly at start', 0, ['WINDOW_IN_PAST']],
    ['one millisecond after start', 1, ['WINDOW_IN_PAST']],
  ])('applies the shared strict start boundary %s', (_label, offset, codes) => {
    const now = new Date(Date.parse(delivery.startAt) + offset);
    expect(
      validateDraftPatch(
        'BOX_RENTAL',
        empty,
        { expectedVersion: 1, windows: { boxDelivery: delivery } },
        now,
      ).map((issue) => issue.code),
    ).toEqual(codes);
    expect(
      checkDraftRequirements(
        'BOX_RENTAL',
        { ...empty, windows: { boxDelivery: delivery } },
        now,
      ).issues.map((issue) => issue.code),
    ).toEqual(codes);
  });

  it('requires an explicit furniture choice and enforces the backend-derived trip count', () => {
    const state: DraftRuleState = {
      addressFields: ['originAddressId', 'destinationAddressId'],
      windows: { moving },
    };
    expect(
      checkDraftRequirements('FURNITURE_MOVING', state, NOW).missingFields,
    ).toEqual(['inspectionRequested']);

    expect(
      checkDraftRequirements(
        'FURNITURE_MOVING',
        { ...state, inspectionRequested: false, tripCount: 1 },
        NOW,
      ),
    ).toEqual({ missingFields: [], issues: [] });

    expect(
      checkDraftRequirements(
        'FURNITURE_MOVING',
        { ...state, inspectionRequested: true, tripCount: null },
        NOW,
      ),
    ).toEqual({ missingFields: [], issues: [] });

    expect(
      checkDraftRequirements(
        'FURNITURE_MOVING',
        { ...state, inspectionRequested: false, tripCount: 2 },
        NOW,
      ).issues,
    ).toMatchObject([
      { code: 'SINGLE_TRIP_COUNT_MISMATCH', field: 'tripCount' },
    ]);

    expect(
      checkDraftRequirements(
        'FURNITURE_MOVING',
        { ...state, inspectionRequested: true, tripCount: 1 },
        NOW,
      ).issues,
    ).toMatchObject([
      { code: 'INSPECTION_TRIP_COUNT_MISMATCH', field: 'tripCount' },
    ]);
  });

  it('accepts optional storage for all services but rejects contradictory selection', () => {
    for (const kind of [
      'BOX_RENTAL',
      'BOX_RENTAL_MOVING',
      'FURNITURE_MOVING',
      'FULL_MOVING',
    ] as const) {
      expect(
        validateDraftPatch(
          kind,
          empty,
          {
            expectedVersion: 1,
            temporaryStorage: { requested: true },
          },
          NOW,
        ),
      ).toEqual([]);
      expect(
        validateDraftPatch(
          kind,
          empty,
          {
            expectedVersion: 1,
            temporaryStorage: {
              requested: false,
              storageStartDate: '2026-12-11',
            },
          },
          NOW,
        ),
      ).toMatchObject([{ code: 'STORAGE_DATE_NOT_ALLOWED' }]);
      expect(
        checkDraftRequirements(
          kind,
          { ...empty, temporaryStorage: { requested: true } },
          NOW,
        ).missingFields,
      ).toEqual(
        expect.arrayContaining([
          'temporaryStorage.storageStartDate',
          'temporaryStorage.storageEndDate',
        ]),
      );
    }
  });

  it('requires a Full Moving package and does not accept an inspection choice', () => {
    expect(
      validateDraftPatch(
        'FULL_MOVING',
        empty,
        { expectedVersion: 1, inspectionRequested: true },
        NOW,
        scope,
      ),
    ).toMatchObject([
      { field: 'inspectionRequested', code: 'FIELD_NOT_APPLICABLE' },
    ]);
    const requirements = checkDraftRequirements(
      'FULL_MOVING',
      { ...empty, inspectionRequested: true },
      NOW,
    );
    expect(requirements.missingFields).toContain('packageId');
    expect(requirements.issues).toContainEqual(
      expect.objectContaining({ code: 'FULL_MOVING_LEGACY_INSPECTION' }),
    );
    expect(
      validateDraftPatch(
        'BOX_RENTAL_MOVING',
        empty,
        { expectedVersion: 1, extraComponentCodes: ['PACKING'] },
        NOW,
        undefined,
        [],
      ),
    ).toMatchObject([{ code: 'EXTRA_NOT_ALLOWED' }]);
  });

  it('uses only server-resolved Full Moving scope and never accepts arbitrary extras', () => {
    expect(
      validateDraftPatch(
        'FULL_MOVING',
        empty,
        {
          expectedVersion: 1,
          extraComponentCodes: ['PACKING'],
        },
        NOW,
      ),
    ).toMatchObject([{ code: 'PACKAGE_SCOPE_REQUIRED' }]);
    expect(
      validateDraftPatch(
        'FULL_MOVING',
        empty,
        {
          expectedVersion: 1,
          extraComponentCodes: ['PACKING'],
          windows: { boxDelivery: delivery },
        },
        NOW,
        scope,
      ),
    ).toEqual([]);
    expect(
      validateDraftPatch(
        'FULL_MOVING',
        empty,
        {
          expectedVersion: 1,
          boxQuantity: 10,
          extraComponentCodes: ['DISASSEMBLY'],
        },
        NOW,
        scope,
      ),
    ).toMatchObject([
      { field: 'boxQuantity', code: 'FIELD_NOT_APPLICABLE' },
      { field: 'extraComponentCodes', code: 'EXTRA_NOT_ALLOWED' },
    ]);
    const current: DraftRuleState = {
      ...empty,
      packageId: 2,
      extraComponentCodes: ['DISASSEMBLY'],
    };
    expect(
      validateDraftPatch(
        'FULL_MOVING',
        current,
        {
          expectedVersion: 1,
          propertyDetails: { roomsCount: 0 },
        },
        NOW,
        scope,
      ),
    ).toEqual([]);
    expect(
      checkDraftRequirements('FULL_MOVING', current, NOW, scope).issues,
    ).toMatchObject([{ code: 'EXTRA_NOT_ALLOWED' }]);
  });
});
