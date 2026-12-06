import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DemoCustomerFlowPolicy } from '../../demo/demo-customer-flow.policy.js';
import type { AreasService } from '../../geography/services/areas.service.js';
import type { CatalogReader } from '../catalog/catalog-reader.js';
import { ServiceSlug } from '../catalog/constants/service-components-by-slug.js';
import {
  AvailabilityPhase,
  AvailabilityWindowsQueryDto,
} from './availability-windows.dto.js';
import { AvailabilityService } from './availability.service.js';
import {
  assertDemoAvailabilityPhase,
  demoWindowsForDate,
} from './demo-availability-windows.js';

const query = {
  serviceId: 1,
  areaId: '123',
  date: '2026-12-10',
  phase: AvailabilityPhase.MOVING,
};

describe('Demo candidate windows', () => {
  it('returns the four ordered slots, with no resource identities', () => {
    expect(
      demoWindowsForDate(query.date, new Date('2026-12-09T00:00:00Z')),
    ).toEqual(
      [
        ['09', '11'],
        ['11', '13'],
        ['14', '16'],
        ['16', '18'],
      ].map(([start, end]) => ({
        startAt: `2026-12-10T${start}:00:00+03:00`,
        endAt: `2026-12-10T${end}:00:00+03:00`,
      })),
    );
  });

  it('excludes already started windows and past dates', () => {
    const now = new Date('2026-12-10T08:00:01Z');
    expect(demoWindowsForDate(query.date, now).map((x) => x.startAt)).toEqual([
      '2026-12-10T14:00:00+03:00',
      '2026-12-10T16:00:00+03:00',
    ]);
    expect(demoWindowsForDate('2026-12-09', now)).toEqual([]);
  });

  it.each([
    ['05:59:59.999', 4],
    ['06:00:00.000', 3],
    ['06:00:00.001', 3],
  ])(
    'uses the strict start boundary at UTC %s for the local 09:00 slot',
    (time, count) => {
      expect(
        demoWindowsForDate(query.date, new Date(`${query.date}T${time}Z`)),
      ).toHaveLength(count);
    },
  );

  it('rejects invalid calendar dates', () => {
    expect(() => demoWindowsForDate('2026-02-30', new Date())).toThrow(
      'Provide a valid calendar date',
    );
  });

  it.each([
    [ServiceSlug.FURNITURE_MOVING, [AvailabilityPhase.MOVING]],
    [
      ServiceSlug.BOX_RENTAL,
      [AvailabilityPhase.BOX_DELIVERY, AvailabilityPhase.BOX_RETURN],
    ],
    [ServiceSlug.BOX_RENTAL_MOVING, Object.values(AvailabilityPhase)],
    [ServiceSlug.FULL_MOVING, Object.values(AvailabilityPhase)],
    ['unknown', []],
  ] as const)('applies the phase matrix for %s', (slug, supported) => {
    for (const phase of Object.values(AvailabilityPhase)) {
      if ((supported as readonly AvailabilityPhase[]).includes(phase))
        expect(() => assertDemoAvailabilityPhase(slug, phase)).not.toThrow();
      else
        expect(() => assertDemoAvailabilityPhase(slug, phase)).toThrow(
          'not applicable',
        );
    }
  });
});

describe('Availability query validation', () => {
  const dto = (overrides: Record<string, unknown> = {}) =>
    plainToInstance(AvailabilityWindowsQueryDto, {
      ...query,
      serviceId: '1',
      ...overrides,
    });
  it('coerces only the service ID and preserves the bigint area ID', async () => {
    const value = dto({ areaId: '9223372036854775807' });
    expect(await validate(value)).toEqual([]);
    expect(value.serviceId).toBe(1);
    expect(value.areaId).toBe('9223372036854775807');
  });
  it.each([
    { date: '2026-02-30' },
    { date: '2026-12-10T00:00:00Z' },
    { phase: 'UNKNOWN' },
    { areaId: '-1' },
    { areaId: ['1', '2'] },
    { serviceId: '1.5' },
    { serviceId: '2147483648' },
    { serviceId: '' },
  ])('rejects invalid query %j', async (overrides) => {
    expect(await validate(dto(overrides))).not.toEqual([]);
  });
});

describe('AvailabilityService', () => {
  const assertEnabled = vi.fn();
  const findServiceById = vi.fn<CatalogReader['findServiceById']>();
  const findCoverageByAreaId = vi.fn<AreasService['findCoverageByAreaId']>();
  const service = new AvailabilityService(
    { assertEnabled } as unknown as DemoCustomerFlowPolicy,
    { findServiceById } as unknown as CatalogReader,
    { findCoverageByAreaId } as unknown as AreasService,
  );
  const active = {
    id: 1,
    slug: ServiceSlug.FURNITURE_MOVING,
    isActive: true,
  } as NonNullable<Awaited<ReturnType<CatalogReader['findServiceById']>>>;
  beforeEach(() => {
    vi.resetAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-09T00:00:00Z'));
    findServiceById.mockResolvedValue(active);
    findCoverageByAreaId.mockResolvedValue(true);
  });
  afterEach(() => vi.useRealTimers());

  it('checks real catalog and coverage before returning candidate slots', async () => {
    expect(await service.listWindows(query)).toHaveLength(4);
    expect(assertEnabled).toHaveBeenCalledOnce();
    expect(findServiceById).toHaveBeenCalledWith(1);
    expect(findCoverageByAreaId).toHaveBeenCalledWith('123');
  });
  it('does not read dependencies when the demo gate denies access', async () => {
    assertEnabled.mockImplementation(() => {
      throw new Error('disabled');
    });
    await expect(service.listWindows(query)).rejects.toThrow('disabled');
    expect(findServiceById).not.toHaveBeenCalled();
    expect(findCoverageByAreaId).not.toHaveBeenCalled();
  });
  it('rejects an overflowing bigint before reading dependencies', async () => {
    await expect(
      service.listWindows({ ...query, areaId: '9223372036854775808' }),
    ).rejects.toMatchObject({ code: 'INVALID_AREA_ID' });
    expect(findServiceById).not.toHaveBeenCalled();
  });
  it('rejects a missing or inactive service', async () => {
    findServiceById.mockResolvedValueOnce(null);
    await expect(service.listWindows(query)).rejects.toMatchObject({
      code: 'SERVICE_NOT_FOUND',
    });
    findServiceById.mockResolvedValueOnce({ ...active, isActive: false });
    await expect(service.listWindows(query)).rejects.toMatchObject({
      code: 'SERVICE_INACTIVE',
    });
    expect(findCoverageByAreaId).not.toHaveBeenCalled();
  });
  it('rejects an inapplicable phase before coverage lookup', async () => {
    await expect(
      service.listWindows({ ...query, phase: AvailabilityPhase.BOX_RETURN }),
    ).rejects.toMatchObject({ code: 'AVAILABILITY_PHASE_NOT_APPLICABLE' });
    expect(findCoverageByAreaId).not.toHaveBeenCalled();
  });
  it('rejects a missing or uncovered area', async () => {
    findCoverageByAreaId.mockResolvedValueOnce(null);
    await expect(service.listWindows(query)).rejects.toMatchObject({
      code: 'AREA_NOT_FOUND',
    });
    findCoverageByAreaId.mockResolvedValueOnce(false);
    await expect(service.listWindows(query)).rejects.toMatchObject({
      code: 'AREA_NOT_COVERED',
    });
  });
});
