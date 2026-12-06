import { ConfigService } from '@nestjs/config';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it, vi } from 'vitest';
import { DemoCustomerFlowPolicy } from '../../demo/demo-customer-flow.policy.js';
import type { CatalogReader } from '../../modules/catalog/catalog-reader.js';
import { ServiceSlug } from '../../modules/catalog/constants/service-components-by-slug.js';
import { UpdateDraftOrderDto } from '../dto/update-draft-order.dto.js';
import { BoxCalculatorInputDto } from './box-calculator.dto.js';
import {
  calculateBoxEstimate,
  makeBoxCalculatorSnapshot,
} from './box-calculator-estimator.js';
import type { BoxCalculatorDraftInput } from './box-calculator-estimator.js';
import { BoxCalculatorService } from './box-calculator.service.js';

describe('CUS-022 box count estimator', () => {
  it.each([
    ['HOME', 'low', 11],
    ['HOME', 'medium', 14],
    ['HOME', 'high', 21],
    ['OFFICE', 'low', 8],
    ['OFFICE', 'medium', 10],
    ['OFFICE', 'high', 15],
  ] as const)(
    'estimates three %s rooms at %s density',
    (propertyType, density, estimatedQuantity) => {
      expect(
        calculateBoxEstimate({ propertyType, roomsCount: 3, density }),
      ).toEqual({
        estimatedQuantity,
        formulaVersion: 'box-count-v2',
      });
    },
  );

  it('rounds up and increases estimates with room count', () => {
    expect(
      calculateBoxEstimate({
        propertyType: 'HOME',
        roomsCount: 1,
        density: 'medium',
      }).estimatedQuantity,
    ).toBe(5);
    expect(
      calculateBoxEstimate({
        propertyType: 'OFFICE',
        roomsCount: 2,
        density: 'medium',
      }).estimatedQuantity,
    ).toBe(7);
    expect(
      calculateBoxEstimate({
        propertyType: 'HOME',
        roomsCount: 200,
        density: 'high',
      }).estimatedQuantity,
    ).toBe(1368);
  });

  const valid = {
    propertyType: 'HOME',
    roomsCount: 3,
    density: 'medium',
  } as const;
  it.each([
    {},
    { ...valid, propertyType: undefined },
    { ...valid, propertyType: 'HOUSE' },
    { ...valid, propertyType: 'WAREHOUSE' },
    { ...valid, roomsCount: undefined },
    { ...valid, roomsCount: 2.5 },
    { ...valid, roomsCount: 0 },
    { ...valid, roomsCount: 201 },
    { ...valid, roomsCount: '3' },
    { ...valid, density: undefined },
    { ...valid, density: 'MEDIUM' },
    { ...valid, areaM2: 100 },
    { ...valid, estimatedQuantity: 1 },
  ])('rejects invalid or client-calculated input %o', (input) => {
    expect(() =>
      calculateBoxEstimate(input as BoxCalculatorDraftInput),
    ).toThrow();
  });

  it('retains manually selected quantities independently of the estimate', () => {
    expect(makeBoxCalculatorSnapshot(valid, 5)).toEqual({
      ...valid,
      estimatedQuantity: 14,
      selectedQuantity: 5,
      formulaVersion: 'box-count-v2',
    });
    expect(() => makeBoxCalculatorSnapshot(valid, 0)).toThrow();
  });

  it('DTO rejects malformed and spoofed fields before service calls', async () => {
    const options = { whitelist: true, forbidNonWhitelisted: true };
    const body = {
      serviceId: 3,
      propertyType: 'HOME',
      roomsCount: 3,
      density: 'medium',
    };
    expect(
      await validate(plainToInstance(BoxCalculatorInputDto, body), options),
    ).toHaveLength(0);
    for (const invalid of [
      { ...body, areaM2: 100 },
      { ...body, propertyType: 'HOUSE' },
      { ...body, propertyType: undefined },
      { ...body, roomsCount: undefined },
      { ...body, roomsCount: '3' },
      { ...body, roomsCount: null },
      { ...body, serviceId: 0 },
      { ...body, estimatedQuantity: 99 },
    ]) {
      expect(
        await validate(
          plainToInstance(BoxCalculatorInputDto, invalid),
          options,
        ),
      ).not.toHaveLength(0);
    }
    const patch = {
      expectedVersion: 1,
      boxQuantity: 20,
      boxCalculator: { propertyType: 'HOME', roomsCount: 3, density: 'medium' },
    };
    expect(
      await validate(plainToInstance(UpdateDraftOrderDto, patch), options),
    ).toHaveLength(0);
    for (const boxCalculator of [
      { ...patch.boxCalculator, estimatedQuantity: 10 },
      { ...patch.boxCalculator, areaM2: 100 },
      { ...patch.boxCalculator, propertyType: 'APARTMENT' },
      { ...patch.boxCalculator, roomsCount: undefined },
    ]) {
      expect(
        await validate(
          plainToInstance(UpdateDraftOrderDto, { ...patch, boxCalculator }),
          options,
        ),
      ).not.toHaveLength(0);
    }
  });
});

function serviceFor(slug: string, isActive = true, enabled = true) {
  const findServiceById = vi.fn().mockResolvedValue({ id: 3, slug, isActive });
  const catalog = { findServiceById } as unknown as CatalogReader;
  const service = new BoxCalculatorService(
    new DemoCustomerFlowPolicy(
      new ConfigService({ NODE_ENV: 'test', DEMO_CUSTOMER_FLOW: enabled }),
    ),
    catalog,
  );
  return { service, findServiceById };
}

describe('Catalog-bound optional estimate', () => {
  const input = {
    serviceId: 3,
    propertyType: 'HOME',
    roomsCount: 2,
    density: 'medium',
  } as const;
  it.each([ServiceSlug.BOX_RENTAL, ServiceSlug.BOX_RENTAL_MOVING])(
    'permits only eligible service %s',
    async (slug) => {
      const c = serviceFor(slug);
      expect(await c.service.estimate(input)).toEqual({
        estimatedQuantity: 10,
        formulaVersion: 'box-count-v2',
      });
      expect(c.findServiceById).toHaveBeenCalledExactlyOnceWith(3);
    },
  );
  it('accepts the actual transformed HTTP DTO', async () => {
    const dto = plainToInstance(BoxCalculatorInputDto, input);
    expect(
      await serviceFor(ServiceSlug.BOX_RENTAL).service.estimate(dto),
    ).toEqual({ estimatedQuantity: 10, formulaVersion: 'box-count-v2' });
  });
  it.each([ServiceSlug.FURNITURE_MOVING, ServiceSlug.FULL_MOVING])(
    'rejects unsupported service %s',
    async (slug) => {
      await expect(
        serviceFor(slug).service.estimate(input),
      ).rejects.toMatchObject({ code: 'BOX_CALCULATOR_NOT_APPLICABLE' });
    },
  );
  it('rejects missing/inactive services and gates the unapproved estimator', async () => {
    const missing = serviceFor(ServiceSlug.BOX_RENTAL);
    missing.findServiceById.mockResolvedValueOnce(null);
    await expect(missing.service.estimate(input)).rejects.toMatchObject({
      code: 'SERVICE_NOT_FOUND',
    });
    await expect(
      serviceFor(ServiceSlug.BOX_RENTAL, false).service.estimate(input),
    ).rejects.toMatchObject({ code: 'SERVICE_INACTIVE' });
    const disabled = serviceFor(ServiceSlug.BOX_RENTAL, true, false);
    await expect(disabled.service.estimate(input)).rejects.toMatchObject({
      code: 'DEMO_CUSTOMER_FLOW_DISABLED',
    });
    expect(disabled.findServiceById).not.toHaveBeenCalled();
  });
});
