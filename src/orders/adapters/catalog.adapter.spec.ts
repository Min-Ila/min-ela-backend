import 'reflect-metadata';
import type { EntityManager } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';
import { CatalogReader } from '../../modules/catalog/catalog-reader.js';
import {
  Package,
  PackagePropertyCategory,
} from '../../modules/catalog/entities/package.entity.js';
import { Service } from '../../modules/catalog/entities/service.entity.js';
import { OrdersCatalogAdapter } from './catalog.adapter.js';
import { getStopPlan } from '../services/draft-stops.js';
import {
  checkDraftRequirements,
  validateDraftPatch,
} from '../validators/draft-rules.js';
import { evaluateDraftSubmission } from '../validators/draft-submission.js';
import type { DraftRuleState } from '../validators/draft-rules.types.js';

const now = new Date('2026-12-01T00:00:00Z');

function setup(slug = 'full-moving') {
  const service = {
    id: 12,
    slug,
    nameAr: 'الخدمة',
    nameEn: 'Service',
    isActive: true,
  };
  const pkg = {
    id: 24,
    serviceId: 12,
    code: 'HOME_SMALL',
    nameAr: 'باقة',
    nameEn: 'Small',
    description: 'Test package',
    propertyCategory: PackagePropertyCategory.HOME,
    minAreaM2: '80.00',
    maxAreaM2: '120.00',
    minRooms: 2,
    maxRooms: 3,
    inspectionRequired: false,
    includedBoxes: 30,
    includedTrips: 1,
    includedRentalDays: 7,
    includesPacking: true,
    includesDisassembly: true,
    includesAssembly: true,
    includesArrangement: true,
    isActive: true,
  };
  const findOne = vi.fn(async (entity, options) => {
    if (entity === Service && options.where.id === service.id)
      return { ...service };
    if (entity === Package && options.where.id === pkg.id) return { ...pkg };
    return null;
  });
  const manager = {
    findOne,
    queryRunner: { isTransactionActive: true },
  } as unknown as EntityManager;
  const fallback = { findOne: vi.fn() } as unknown as EntityManager;
  return {
    service,
    pkg,
    manager,
    findOne,
    fallback,
    adapter: new OrdersCatalogAdapter(new CatalogReader(fallback)),
  };
}

describe('Orders Catalog integration', () => {
  it('maps actual Catalog slugs, not numeric IDs, and uses the actual supported components', async () => {
    for (const [slug, kind, extras] of [
      ['box-rental', 'BOX_RENTAL', []],
      ['box-rental-moving', 'BOX_RENTAL_MOVING', ['PACKING']],
      ['furniture-moving', 'FURNITURE_MOVING', []],
      ['full-moving', 'FULL_MOVING', []],
    ] as const) {
      const ctx = setup(slug);
      await ctx.adapter.assertServiceCanStartDraft(12, ctx.manager);
      expect(
        await ctx.adapter.resolveDraftPolicy(12, null, ctx.manager),
      ).toMatchObject({
        kind,
        serviceActive: true,
        packageActive: null,
        allowedExtraComponentCodes: extras,
      });
    }
  });

  it('rejects missing, unknown and inactive services for new drafts, but allows reading an existing inactive selection', async () => {
    const ctx = setup();
    await expect(
      ctx.adapter.assertServiceCanStartDraft(99, ctx.manager),
    ).rejects.toMatchObject({ code: 'SERVICE_NOT_FOUND', status: 404 });
    ctx.service.slug = 'unknown';
    await expect(
      ctx.adapter.assertServiceCanStartDraft(12, ctx.manager),
    ).rejects.toMatchObject({ code: 'SERVICE_NOT_SUPPORTED' });
    ctx.service.slug = 'full-moving';
    ctx.service.isActive = false;
    ctx.pkg.isActive = false;
    await expect(
      ctx.adapter.assertServiceCanStartDraft(12, ctx.manager),
    ).rejects.toMatchObject({ code: 'SERVICE_INACTIVE', status: 409 });
    expect(
      await ctx.adapter.resolveDraftPolicy(12, 24, ctx.manager, 'read'),
    ).toMatchObject({ serviceActive: false, packageActive: false });
  });

  it('reads service then package with the caller lock, and read-only mode does not lock or fall back', async () => {
    const ctx = setup();
    await ctx.adapter.resolveDraftPolicy(12, 24, ctx.manager);
    await ctx.adapter.resolveDraftPolicy(12, 24, ctx.manager, 'read');
    expect(ctx.findOne.mock.calls).toEqual([
      [Service, { where: { id: 12 }, lock: { mode: 'pessimistic_write' } }],
      [Package, { where: { id: 24 }, lock: { mode: 'pessimistic_write' } }],
      [Service, { where: { id: 12 } }],
      [Package, { where: { id: 24 } }],
    ]);
    expect(ctx.fallback.findOne).not.toHaveBeenCalled();
    await expect(
      ctx.adapter.resolveDraftPolicy(12, 24, ctx.fallback),
    ).rejects.toThrow('active transaction');
  });

  it('rejects unknown packages, wrong service ownership and package selection for a non-package service', async () => {
    const ctx = setup();
    await expect(
      ctx.adapter.resolveDraftPolicy(12, 99, ctx.manager),
    ).rejects.toMatchObject({ code: 'PACKAGE_NOT_FOUND' });
    ctx.pkg.serviceId = 17;
    await expect(
      ctx.adapter.resolveDraftPolicy(12, 24, ctx.manager),
    ).rejects.toMatchObject({ code: 'PACKAGE_NOT_FOR_SERVICE', status: 422 });
    ctx.service.slug = 'furniture-moving';
    await expect(
      ctx.adapter.resolveDraftPolicy(12, 24, ctx.manager),
    ).rejects.toMatchObject({ code: 'PACKAGE_NOT_APPLICABLE' });
  });

  it('maps the agreed two-address Full Moving plan, prohibits duplicate included extras and keeps package quantities server-owned', async () => {
    const ctx = setup();
    const policy = await ctx.adapter.resolveDraftPolicy(12, 24, ctx.manager);
    expect(
      getStopPlan(policy).map(({ stopType, address }) => ({
        stopType,
        address,
      })),
    ).toEqual([
      { stopType: 'BOX_DELIVERY', address: 'originAddressId' },
      { stopType: 'PICKUP', address: 'originAddressId' },
      { stopType: 'DROPOFF', address: 'destinationAddressId' },
      { stopType: 'BOX_RETURN_PICKUP', address: 'destinationAddressId' },
    ]);
    expect(policy.fullMovingPackage).toMatchObject({
      id: 24,
      serviceId: 12,
      includedBoxes: 30,
      includedTrips: ctx.pkg.includedTrips,
      includedRentalDays: ctx.pkg.includedRentalDays,
      includesPacking: true,
    });
    expect(policy.fullMovingScope?.allowedExtraComponentCodes).toEqual([]);
    expect(policy.fullMovingScope?.allowsBoxQuantityUpdate).toBe(false);
    expect(
      validateDraftPatch(
        'FULL_MOVING',
        { addressFields: [] },
        {
          expectedVersion: 1,
          extraComponentCodes: ['PACKING'],
          boxQuantity: 31,
        },
        now,
        policy.fullMovingScope,
      ).map((i) => i.code),
    ).toEqual(['FIELD_NOT_APPLICABLE', 'EXTRA_NOT_ALLOWED']);
    ctx.pkg.includesPacking = false;
    ctx.pkg.includedBoxes = 0;
    const withoutBoxes = await ctx.adapter.resolveDraftPolicy(
      12,
      24,
      ctx.manager,
    );
    expect(withoutBoxes.fullMovingScope?.allowedExtraComponentCodes).toEqual([
      'PACKING',
    ]);
    expect(getStopPlan(withoutBoxes).map((s) => s.stopType)).toEqual([
      'PICKUP',
      'DROPOFF',
    ]);
  });

  it('reports size ranges as nonblocking advice, ignores property category restrictions, and flags invalid inspection configuration', async () => {
    const ctx = setup();
    const state: DraftRuleState = {
      addressFields: ['originAddressId', 'destinationAddressId'],
      packageId: 24,
      propertyDetails: { areaM2: 200, roomsCount: 5 },
      windows: {
        boxDelivery: {
          startAt: '2026-12-10T08:00:00Z',
          endAt: '2026-12-10T10:00:00Z',
        },
        moving: {
          startAt: '2026-12-11T08:00:00Z',
          endAt: '2026-12-11T10:00:00Z',
        },
        boxReturn: {
          startAt: '2026-12-12T08:00:00Z',
          endAt: '2026-12-12T10:00:00Z',
        },
      },
    };
    const policy = await ctx.adapter.resolveDraftPolicy(12, 24, ctx.manager);
    const requirements = checkDraftRequirements(
      'FULL_MOVING',
      state,
      now,
      policy.fullMovingScope,
    );
    requirements.issues.push(
      ...(await ctx.adapter.reviewPackageEligibility(
        24,
        { propertyType: 'OFFICE' },
        state.propertyDetails!,
        ctx.manager,
      )),
    );
    const review = evaluateDraftSubmission(requirements, 'FULL_MOVING', state);
    expect(review.localChecksPassed).toBe(true);
    expect(
      review.issues
        .filter((i) => i.code.startsWith('PACKAGE_'))
        .map((i) => [i.code, i.severity]),
    ).toEqual([
      ['PACKAGE_AREA_OUTSIDE_RANGE', 'WARNING'],
      ['PACKAGE_ROOMS_OUTSIDE_RANGE', 'WARNING'],
    ]);
    ctx.pkg.inspectionRequired = true;
    expect(
      await ctx.adapter.resolveDraftPolicy(12, 24, ctx.manager),
    ).toMatchObject({ packageRequiresInspection: true });
    expect(
      await ctx.adapter.reviewPackageEligibility(
        24,
        null,
        { areaM2: null, roomsCount: null },
        ctx.manager,
      ),
    ).toMatchObject([{ code: 'PACKAGE_CONFIGURATION_REVIEW_REQUIRED' }]);
  });
});
