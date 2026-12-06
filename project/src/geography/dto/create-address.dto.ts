import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import { Transform } from 'class-transformer';

import {
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateBy,
} from 'class-validator';

import { ElevatorType, PropertyType } from '../constants/address.enums.js';

// Validate the same precision stored by PostgreSQL.
function IsCoordinatePrecision(): PropertyDecorator {
  return ValidateBy({
    name: 'isCoordinatePrecision',
    validator: {
      validate: (value: unknown) =>
        typeof value === 'number' &&
        Number.isFinite(value) &&
        Number(value.toFixed(6)) === value,
      defaultMessage: () => 'Coordinate must have at most 6 decimal places',
    },
  });
}

export class CreateAddressDto {
  @ApiProperty({ example: '1' })
  @ValidateBy({
    name: 'isPositiveBigintId',
    validator: {
      validate: (value: unknown) =>
        typeof value === 'string' &&
        /^[1-9]\d{0,18}$/.test(value) &&
        BigInt(value) <= 9223372036854775807n,
      defaultMessage: () => 'areaId must be a positive BIGINT string',
    },
  })
  areaId!: string;

  @ApiProperty({
    example: 'المنزل',
    maxLength: 50,
  })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  label!: string;

  @ApiProperty({
    example: 'الشارع الرئيسي بجانب الصيدلية',
    maxLength: 500,
  })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  addressLine!: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: 100,
  })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  building?: string | null;

  @ApiProperty({
    example: 2,
    minimum: -10,
    maximum: 200,
  })
  @IsInt()
  @Min(-10)
  @Max(200)
  floorNo!: number;

  @ApiProperty({ enum: ElevatorType })
  @IsEnum(ElevatorType)
  elevatorType!: ElevatorType;

  @ApiProperty({ enum: PropertyType })
  @IsEnum(PropertyType)
  propertyType!: PropertyType;

  @ApiProperty({ example: 33.513807 })
  @IsNumber()
  @Min(-90)
  @Max(90)
  @IsCoordinatePrecision()
  latitude!: number;

  @ApiProperty({ example: 36.276528 })
  @IsNumber()
  @Min(-180)
  @Max(180)
  @IsCoordinatePrecision()
  longitude!: number;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: 1000,
  })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  accessNotes?: string | null;
}
