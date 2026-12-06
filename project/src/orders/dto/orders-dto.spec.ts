import 'reflect-metadata';

import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';

import { CreateDraftOrderDto } from './create-draft-order.dto.js';
import { DeleteDraftOrderQueryDto } from './delete-draft-order-query.dto.js';
import { DraftVersionDto } from './draft-version.dto.js';
import { OrderQueryDto } from './order-query.dto.js';
import { UpdateDraftOrderDto } from './update-draft-order.dto.js';
import { OrderStatus } from '../enums/order-status.enum.js';

const ADDRESS_ID = 'ba12b18a-3a9d-4108-82a9-6c4f92ac1420';
const START = '2026-12-10T09:00:00+03:00';
const END = '2026-12-10T11:00:00+03:00';

async function errorsFor<T extends object>(
  cls: new () => T,
  body: Record<string, unknown>,
) {
  const dto = plainToInstance(cls, body, {
    enableImplicitConversion: false,
  });

  return validate(dto, {
    whitelist: true,
    forbidNonWhitelisted: true,
    validationError: { target: false, value: false },
  });
}

describe('Orders draft DTOs', () => {
  it('creates a draft with serviceId only', async () => {
    expect(await errorsFor(CreateDraftOrderDto, { serviceId: 1 })).toHaveLength(
      0,
    );
  });

  it.each([0, -1, 1.5, '1', null, 2147483648])(
    'rejects invalid serviceId %s',
    async (serviceId) => {
      expect(
        (await errorsFor(CreateDraftOrderDto, { serviceId })).length,
      ).toBeGreaterThan(0);
    },
  );

  it('rejects missing serviceId and client-owned identity/status', async () => {
    expect((await errorsFor(CreateDraftOrderDto, {})).length).toBeGreaterThan(
      0,
    );
    expect(
      (
        await errorsFor(CreateDraftOrderDto, {
          serviceId: 1,
          customerId: ADDRESS_ID,
          status: 'CONFIRMED',
        })
      ).length,
    ).toBeGreaterThan(0);
  });

  it('accepts one partial step without requiring other steps', async () => {
    expect(
      await errorsFor(UpdateDraftOrderDto, {
        expectedVersion: 1,
        addresses: { originAddressId: ADDRESS_ID },
      }),
    ).toHaveLength(0);
  });

  it('enforces the expected version on updates and restart', async () => {
    expect(
      (await errorsFor(UpdateDraftOrderDto, { boxQuantity: 3 })).length,
    ).toBeGreaterThan(0);
    expect(
      (await errorsFor(DraftVersionDto, { expectedVersion: '2' })).length,
    ).toBeGreaterThan(0);
    expect(
      await errorsFor(DraftVersionDto, { expectedVersion: 2 }),
    ).toHaveLength(0);
  });

  it('rejects snapshots, state, service changes and server-owned values', async () => {
    for (const key of [
      'addressSnapshot',
      'serviceId',
      'status',
      'customerId',
      'createdBy',
      'orderNumber',
      'version',
      'warehouseId',
      'acceptedQuoteId',
      'transportMode',
      'tripCount',
      'internalNotes',
      'requestConfig',
    ]) {
      expect(
        (
          await errorsFor(UpdateDraftOrderDto, {
            expectedVersion: 1,
            [key]: 'not-client-owned',
          })
        ).length,
      ).toBeGreaterThan(0);
    }
    expect(
      (
        await errorsFor(UpdateDraftOrderDto, {
          expectedVersion: 1,
          addresses: { originAddressId: ADDRESS_ID, addressSnapshot: {} },
        })
      ).length,
    ).toBeGreaterThan(0);
  });

  it('checks numeric details and explicit inspection choice', async () => {
    expect(
      await errorsFor(UpdateDraftOrderDto, {
        expectedVersion: 1,
        boxQuantity: 20,
        inspectionRequested: true,
        propertyDetails: { areaM2: 85.5, roomsCount: 0 },
      }),
    ).toHaveLength(0);
    for (const payload of [
      { boxQuantity: -1 },
      { boxQuantity: null },
      { inspectionRequested: 'true' },
      { propertyDetails: { areaM2: -1 } },
      { propertyDetails: { roomsCount: -1 } },
    ]) {
      expect(
        (
          await errorsFor(UpdateDraftOrderDto, {
            expectedVersion: 1,
            ...payload,
          })
        ).length,
      ).toBeGreaterThan(0);
    }
  });

  it('validates timestamp format, offset and ordering', async () => {
    expect(
      await errorsFor(UpdateDraftOrderDto, {
        expectedVersion: 1,
        windows: { moving: { startAt: START, endAt: END } },
      }),
    ).toHaveLength(0);
    for (const window of [
      { startAt: END, endAt: START },
      { startAt: START, endAt: START },
      { startAt: '2026-12-10T09:00:00', endAt: END },
      { startAt: '2026-02-30T09:00:00+03:00', endAt: END },
      { startAt: START },
    ]) {
      expect(
        (
          await errorsFor(UpdateDraftOrderDto, {
            expectedVersion: 1,
            windows: { moving: window },
          })
        ).length,
      ).toBeGreaterThan(0);
    }
  });

  it('accepts explicit null for clearing an optional phase window', async () => {
    expect(
      await errorsFor(UpdateDraftOrderDto, {
        expectedVersion: 1,
        windows: { boxReturn: null },
      }),
    ).toHaveLength(0);
  });

  it('checks contact data and nested unknown fields', async () => {
    expect(
      await errorsFor(UpdateDraftOrderDto, {
        expectedVersion: 1,
        contacts: {
          pickup: { contactName: 'Contact', contactPhone: '+963912345678' },
        },
      }),
    ).toHaveLength(0);
    expect(
      (
        await errorsFor(UpdateDraftOrderDto, {
          expectedVersion: 1,
          contacts: {
            pickup: { contactName: ' ', contactPhone: '0912345678' },
          },
        })
      ).length,
    ).toBeGreaterThan(0);
  });

  it('accepts valid requested extras without duplicating the storage selection', async () => {
    expect(
      await errorsFor(UpdateDraftOrderDto, {
        expectedVersion: 1,
        extraComponentCodes: ['PACKING'],
        temporaryStorage: {
          requested: true,
          storageStartDate: '2026-12-10',
          storageEndDate: '2026-12-13',
        },
      }),
    ).toHaveLength(0);
    expect(
      await errorsFor(UpdateDraftOrderDto, {
        expectedVersion: 1,
        temporaryStorage: { requested: true },
      }),
    ).toHaveLength(0);
    for (const codes of [
      ['PACKING', 'PACKING'],
      ['TEMPORARY_STORAGE'],
      ['bad-code'],
    ]) {
      expect(
        (
          await errorsFor(UpdateDraftOrderDto, {
            expectedVersion: 1,
            extraComponentCodes: codes,
          })
        ).length,
      ).toBeGreaterThan(0);
    }
  });

  it('accepts partial calendar dates and rejects timestamps, impossible dates, old period and client duration', async () => {
    for (const temporaryStorage of [
      { requested: true, storageStartDate: '2028-02-29' },
      { requested: true, storageEndDate: null },
      { requested: false },
    ]) {
      expect(
        await errorsFor(UpdateDraftOrderDto, {
          expectedVersion: 1,
          temporaryStorage,
        }),
      ).toHaveLength(0);
    }
    for (const temporaryStorage of [
      { requested: true, storageStartDate: '2026-02-30' },
      { requested: true, storageStartDate: START },
      { requested: true, storageStartDate: 20261210 },
      { requested: true, storageDays: 3 },
      { requested: true, period: { startAt: START, endAt: END } },
    ]) {
      expect(
        (
          await errorsFor(UpdateDraftOrderDto, {
            expectedVersion: 1,
            temporaryStorage,
          })
        ).length,
      ).toBeGreaterThan(0);
    }
  });

  it('parses list and delete query integers without coercing body values', async () => {
    expect(
      await errorsFor(OrderQueryDto, {
        status: OrderStatus.DRAFT,
        serviceId: '1',
        page: '2',
        limit: '20',
      }),
    ).toHaveLength(0);
    expect(
      (await errorsFor(OrderQueryDto, { limit: '101' })).length,
    ).toBeGreaterThan(0);
    expect(
      (await errorsFor(OrderQueryDto, { customerId: ADDRESS_ID })).length,
    ).toBeGreaterThan(0);
    expect(
      await errorsFor(DeleteDraftOrderQueryDto, { expectedVersion: '2' }),
    ).toHaveLength(0);
    expect(
      (await errorsFor(DeleteDraftOrderQueryDto, { expectedVersion: '-1' }))
        .length,
    ).toBeGreaterThan(0);
  });
});
