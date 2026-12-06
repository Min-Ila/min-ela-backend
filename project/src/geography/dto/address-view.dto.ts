import { ApiProperty } from '@nestjs/swagger';

import { ElevatorType, PropertyType } from '../constants/address.enums.js';

import type { Address } from '../entities/address.entity.js';
import { ResolvedLocationView } from './resolved-location-view.dto.js';

export class AddressView {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'المنزل' })
  label!: string;

  @ApiProperty({ example: 'الشارع الرئيسي بجانب الصيدلية' })
  addressLine!: string;

  @ApiProperty({ type: String, nullable: true })
  building!: string | null;

  @ApiProperty({ example: 2 })
  floorNo!: number;

  @ApiProperty({ enum: ElevatorType })
  elevatorType!: ElevatorType;

  @ApiProperty({ enum: PropertyType })
  propertyType!: PropertyType;

  @ApiProperty({ example: 33.513807 })
  latitude!: number;

  @ApiProperty({ example: 36.276528 })
  longitude!: number;

  @ApiProperty({ type: String, nullable: true })
  accessNotes!: string | null;

  @ApiProperty({ example: '1' })
  areaId!: string;

  @ApiProperty({ example: 'المزة' })
  areaName!: string;

  @ApiProperty({ example: 1 })
  governorateId!: number;

  @ApiProperty({ example: 'دمشق' })
  governorateName!: string;

  @ApiProperty({ example: true })
  isCovered!: boolean;

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty()
  updatedAt!: Date;

  static from(address: Address, isCovered: boolean): AddressView {
    return {
      id: address.id,
      label: address.label,
      addressLine: address.addressLine,
      building: address.building,
      floorNo: address.floorNo,
      elevatorType: address.elevatorType,
      propertyType: address.propertyType,
      latitude: address.latitude,
      longitude: address.longitude,
      accessNotes: address.accessNotes,

      ...ResolvedLocationView.from(address.area, isCovered),

      createdAt: address.createdAt,
      updatedAt: address.updatedAt,
    };
  }
}
