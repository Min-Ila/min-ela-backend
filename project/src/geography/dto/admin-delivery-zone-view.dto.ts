import { ApiProperty } from '@nestjs/swagger';

import type { DeliveryZone } from '../entities/delivery-zone.entity.js';

export class AdminDeliveryZoneView {
  @ApiProperty({ example: 1 })
  id!: number;

  @ApiProperty({ example: 'دمشق المركزية' })
  name!: string;

  @ApiProperty({ example: false })
  isServiceable!: boolean;

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty()
  updatedAt!: Date;

  static from(zone: DeliveryZone): AdminDeliveryZoneView {
    return {
      id: zone.id,
      name: zone.name,
      isServiceable: zone.isServiceable,
      createdAt: zone.createdAt,
      updatedAt: zone.updatedAt,
    };
  }
}
