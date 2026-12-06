import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import type { EntityManager } from 'typeorm';

import {
  ElevatorType,
  PropertyType,
} from '../../geography/constants/address.enums.js';
import { AddressesService } from '../../geography/services/addresses.service.js';
import type {
  OrderGeographyPort,
  ResolvedOrderAddress,
} from '../services/order-geography.port.js';

const displayFields = {
  label: z
    .string()
    .min(1)
    .max(50)
    .refine((v) => v.trim().length > 0),
  addressLine: z
    .string()
    .min(1)
    .max(500)
    .refine((v) => v.trim().length > 0),
  areaId: z
    .string()
    .refine(
      (v) => /^[1-9][0-9]{0,18}$/.test(v) && BigInt(v) <= 9223372036854775807n,
    ),
  areaName: z.string().min(1).max(100),
  governorateName: z.string().min(1).max(100),
  building: z.string().max(100).nullable(),
  floorNo: z.number().int().min(-10).max(200),
  elevatorType: z.enum(ElevatorType),
  propertyType: z.enum(PropertyType),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  accessNotes: z.string().max(1000).nullable(),
};
const geographyFields = {
  governorateId: z.number().int().positive().max(2147483647),
  deliveryZoneId: z.number().int().positive().max(2147483647),
};
const sourceSchema = z.object({
  id: z.string().uuid(),
  isCovered: z.literal(true),
  ...displayFields,
  ...geographyFields,
});
const snapshotSchema = z.strictObject({
  schema_version: z.literal(1),
  ...displayFields,
  ...geographyFields,
});
const displaySchema = z.object(displayFields);

/** Maps authoritative Geography data to the Orders-owned versioned snapshot. */
@Injectable()
export class OrdersGeographyAdapter implements OrderGeographyPort {
  constructor(private readonly addresses: AddressesService) {}

  async resolveOwnedCoveredAddress(
    addressId: string,
    customerId: string,
    manager: EntityManager,
  ): Promise<ResolvedOrderAddress> {
    const value = sourceSchema.parse(
      await this.addresses.resolveOwnedCoveredAddressForOrder(
        customerId,
        addressId,
        manager,
      ),
    );

    if (value.id.toLowerCase() !== addressId.toLowerCase()) {
      throw new Error('Geography returned another address');
    }

    const { id, isCovered: _covered, ...address } = value;
    return {
      addressId: id,
      snapshot: snapshotSchema.parse({ schema_version: 1, ...address }),
    };
  }

  projectDraftAddressSnapshot(snapshot: Record<string, unknown>) {
    // Pure, allowlisted projection. Never resolve the live address again.
    return displaySchema.parse(snapshotSchema.parse(snapshot));
  }
}
