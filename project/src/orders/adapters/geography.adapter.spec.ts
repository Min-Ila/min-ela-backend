import { describe, expect, it, vi } from 'vitest';
import type { DataSource, EntityManager, Repository } from 'typeorm';

import type { AuditService } from '../../audit/audit.service.js';
import { Address } from '../../geography/entities/address.entity.js';
import { Area } from '../../geography/entities/area.entity.js';
import { Governorate } from '../../geography/entities/governorate.entity.js';
import { DeliveryZone } from '../../geography/entities/delivery-zone.entity.js';
import { AddressesService } from '../../geography/services/addresses.service.js';
import type { GeographyAccessService } from '../../geography/services/geography-access.service.js';
import { AreasService } from '../../geography/services/areas.service.js';
import { CoverageService } from '../../geography/services/coverage.service.js';
import type { GeographicValidator } from '../../geography/validators/geographic.validator.js';
import { OrdersGeographyAdapter } from './geography.adapter.js';

// Real Areas/Addresses/Coverage service implementations, actual adapter and
// entities; only DB repositories and external polygon data validation isolated.
vi.mock('../../geography/validators/geographic.validator.js', () => ({
  GeographicValidator: class GeographicValidator {},
}));

const id = '00000000-0000-4000-8000-000000000002';
const userId = '00000000-0000-4000-8000-000000000001';

function setup() {
  const gov = { id: 1, name: 'دمشق', isActive: true };
  const zone = { id: 2, isServiceable: true };

  const area = {
    id: '1',
    name: 'المزة',
    governorateId: 1,
    deliveryZoneId: 2,
    governorate: gov,
    deliveryZone: zone,
  };

  const address = {
    id,
    userId,
    areaId: '1',
    area,
    label: 'Home',
    addressLine: 'Street',
    building: null,
    floorNo: 0,
    elevatorType: 'NONE',
    propertyType: 'APARTMENT',
    latitude: 33.5,
    longitude: 36.2,
    accessNotes: null,
  };

  const addressRepo = {
    findOne: vi.fn().mockResolvedValue(address),
  };

  const areaRepo = {
    findOne: vi.fn().mockResolvedValue(area),
  };

  const govRepo = {
    findOne: vi.fn().mockResolvedValue(gov),
  };

  const zoneRepo = {
    findOne: vi.fn().mockResolvedValue(zone),
  };

  const repos = new Map<unknown, unknown>([
    [Address, addressRepo],
    [Area, areaRepo],
    [Governorate, govRepo],
    [DeliveryZone, zoneRepo],
  ]);

  const manager = {
    queryRunner: { isTransactionActive: true },
    getRepository: vi.fn((entity) => repos.get(entity)),
  };

  const validation = {
    assertPointInArea: vi.fn(),
  };

  const coverage = new CoverageService();

  const unusedRepo = {
    findOne: vi.fn(() => {
      throw new Error('nontransactional repository read');
    }),
  };

  const ds = {} as DataSource;

  const audit: AuditService = {
    append: vi.fn().mockResolvedValue(undefined),
  };

  const areas = new AreasService(
    unusedRepo as unknown as Repository<Area>,
    unusedRepo as unknown as Repository<Governorate>,
    ds,
    coverage,
    validation as unknown as GeographicValidator,
    audit,
    {} as GeographyAccessService,
  );

  const addresses = new AddressesService(
    unusedRepo as unknown as Repository<Address>,
    areas,
    coverage,
    ds,
  );

  return {
    adapter: new OrdersGeographyAdapter(addresses),
    manager,
    addressRepo,
    areaRepo,
    govRepo,
    zoneRepo,
    gov,
    zone,
    validation,
    unusedRepo,
  };
}

describe('Orders Geography integration', () => {
  it('validates and takes row locks in the supplied transaction, builds and projects snapshot', async () => {
    const ctx = setup();

    const result = await ctx.adapter.resolveOwnedCoveredAddress(
      id,
      userId,
      ctx.manager as unknown as EntityManager,
    );

    const lock = { mode: 'pessimistic_read' };

    expect(ctx.addressRepo.findOne).toHaveBeenNthCalledWith(1, {
      where: { id, userId },
      lock,
    });

    expect(ctx.areaRepo.findOne).toHaveBeenCalledWith({
      where: { id: '1' },
      lock,
    });

    expect(ctx.govRepo.findOne).toHaveBeenCalledWith({
      where: { id: 1 },
      lock,
    });

    expect(ctx.zoneRepo.findOne).toHaveBeenCalledWith({
      where: { id: 2 },
      lock,
    });

    expect(ctx.validation.assertPointInArea).toHaveBeenCalledWith(
      '1',
      33.5,
      36.2,
    );

    expect(ctx.unusedRepo.findOne).not.toHaveBeenCalled();

    expect(result.snapshot).toMatchObject({
      schema_version: 1,
      deliveryZoneId: 2,
      governorateId: 1,
    });

    expect(
      ctx.adapter.projectDraftAddressSnapshot(result.snapshot),
    ).toMatchObject({ floorNo: 0 });
  });

  it('rejects wrong owner and uncovered governorate, and refuses unlocked calls', async () => {
    const ctx = setup();

    ctx.addressRepo.findOne.mockResolvedValueOnce(null);

    await expect(
      ctx.adapter.resolveOwnedCoveredAddress(
        id,
        userId,
        ctx.manager as unknown as EntityManager,
      ),
    ).rejects.toMatchObject({ code: 'ADDRESS_NOT_FOUND' });

    expect(ctx.areaRepo.findOne).not.toHaveBeenCalled();

    ctx.gov.isActive = false;

    await expect(
      ctx.adapter.resolveOwnedCoveredAddress(
        id,
        userId,
        ctx.manager as unknown as EntityManager,
      ),
    ).rejects.toMatchObject({ code: 'LOCATION_NOT_COVERED' });

    ctx.manager.queryRunner.isTransactionActive = false;

    await expect(
      ctx.adapter.resolveOwnedCoveredAddress(
        id,
        userId,
        ctx.manager as unknown as EntityManager,
      ),
    ).rejects.toThrow('active Geography transaction');
  });

  it('rejects a disabled delivery zone and a missing zone', async () => {
    const ctx = setup();

    ctx.zone.isServiceable = false;

    await expect(
      ctx.adapter.resolveOwnedCoveredAddress(
        id,
        userId,
        ctx.manager as unknown as EntityManager,
      ),
    ).rejects.toMatchObject({ code: 'LOCATION_NOT_COVERED' });

    ctx.areaRepo.findOne.mockResolvedValueOnce({
      id: '1',
      governorateId: 1,
      deliveryZoneId: null,
    });

    await expect(
      ctx.adapter.resolveOwnedCoveredAddress(
        id,
        userId,
        ctx.manager as unknown as EntityManager,
      ),
    ).rejects.toMatchObject({ code: 'LOCATION_NOT_COVERED' });
  });

  it('keeps the snapshot independent from future address changes, and rejects unknown versions', async () => {
    const ctx = setup();

    const result = await ctx.adapter.resolveOwnedCoveredAddress(
      id,
      userId,
      ctx.manager as unknown as EntityManager,
    );

    const saved = structuredClone(result.snapshot);

    ctx.addressRepo.findOne.mockResolvedValue(null);
    ctx.gov.isActive = false;

    const view = ctx.adapter.projectDraftAddressSnapshot(saved);

    expect(view).toMatchObject({
      addressLine: 'Street',
      floorNo: 0,
    });

    expect(view).not.toHaveProperty('governorateId');
    expect(view).not.toHaveProperty('deliveryZoneId');
    expect(view).not.toHaveProperty('userId');
    expect(saved).not.toHaveProperty('userId');
    expect(saved).not.toHaveProperty('id');

    expect(ctx.addressRepo.findOne).toHaveBeenCalledTimes(2);

    expect(() =>
      ctx.adapter.projectDraftAddressSnapshot({
        ...saved,
        schema_version: 99,
      }),
    ).toThrow();

    expect(() =>
      ctx.adapter.projectDraftAddressSnapshot({
        ...saved,
        floorNo: '0',
      }),
    ).toThrow();
  });

  it('propagates an invalid location and never falls back to a different address', async () => {
    const ctx = setup();

    const failure = new Error('Coordinates not inside the area');

    ctx.validation.assertPointInArea.mockImplementationOnce(() => {
      throw failure;
    });

    await expect(
      ctx.adapter.resolveOwnedCoveredAddress(
        id,
        userId,
        ctx.manager as unknown as EntityManager,
      ),
    ).rejects.toBe(failure);

    expect(ctx.addressRepo.findOne).toHaveBeenCalledTimes(1);
  });
});
