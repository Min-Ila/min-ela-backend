import { ApiProperty } from '@nestjs/swagger';
import type { Area } from '../entities/area.entity.js';
import { AreaView } from './area-view.dto.js';

export class AdminAreaView extends AreaView {
  @ApiProperty({ example: 1 })
  governorateId!: number;

  @ApiProperty({ example: 'دمشق' })
  governorateName!: string;

  @ApiProperty({ example: true })
  governorateIsActive!: boolean;

  @ApiProperty({ type: Number, nullable: true })
  deliveryZoneId!: number | null;

  @ApiProperty({ type: String, nullable: true })
  deliveryZoneName!: string | null;

  @ApiProperty({ type: Boolean, nullable: true })
  deliveryZoneIsServiceable!: boolean | null;

  @ApiProperty()
  updatedAt!: Date;

  static from(area: Area, isCovered: boolean): AdminAreaView {
    return {
      ...AreaView.from(area, isCovered),
      governorateId: area.governorateId,
      governorateName: area.governorate.name,
      governorateIsActive: area.governorate.isActive,
      deliveryZoneId: area.deliveryZoneId,
      deliveryZoneName: area.deliveryZone?.name ?? null,
      deliveryZoneIsServiceable: area.deliveryZone?.isServiceable ?? null,
      updatedAt: area.updatedAt,
    };
  }
}
