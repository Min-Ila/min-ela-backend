import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsInt, Max, Min } from 'class-validator';
import {
  BOX_CALCULATOR_DENSITIES,
  BOX_CALCULATOR_SPEC,
  BOX_CALCULATOR_PROPERTY_TYPES,
  type BoxCalculatorPropertyType,
  type BoxCalculatorDensity,
} from './box-calculator-estimator.js';

/** All three inputs are required for the optional calculator. */
export class BoxCalculatorDraftInputDto {
  @ApiProperty({
    enum: BOX_CALCULATOR_PROPERTY_TYPES,
    enumName: 'BoxCalculatorPropertyType',
    example: 'HOME',
  })
  @IsIn(BOX_CALCULATOR_PROPERTY_TYPES)
  propertyType!: BoxCalculatorPropertyType;

  @ApiProperty({
    type: Number,
    example: 3,
    minimum: 1,
    maximum: BOX_CALCULATOR_SPEC.maxRooms,
  })
  @IsInt()
  @Min(1)
  @Max(BOX_CALCULATOR_SPEC.maxRooms)
  roomsCount!: number;

  @ApiProperty({
    enum: BOX_CALCULATOR_DENSITIES,
    enumName: 'BoxCalculatorDensity',
    example: 'medium',
  })
  @IsIn(BOX_CALCULATOR_DENSITIES)
  density!: BoxCalculatorDensity;
}

export class BoxCalculatorInputDto extends BoxCalculatorDraftInputDto {
  @ApiProperty({
    type: Number,
    minimum: 1,
    maximum: 2147483647,
    description:
      'Active box rental or box rental + moving service ID from Catalog.',
  })
  @IsInt()
  @Min(1)
  @Max(2147483647)
  serviceId!: number;
}

export class BoxCalculatorEstimateDto {
  @ApiProperty({ type: Number, minimum: 1, example: 14 })
  estimatedQuantity!: number;

  @ApiProperty({
    type: String,
    enum: ['box-count-v2'],
    example: 'box-count-v2',
  })
  formulaVersion!: 'box-count-v2';
}

export class BoxCalculatorSnapshotDto extends BoxCalculatorDraftInputDto {
  @ApiProperty({ type: Number, minimum: 1, example: 14 })
  estimatedQuantity!: number;

  @ApiProperty({ type: Number, minimum: 1, example: 20 })
  selectedQuantity!: number;

  @ApiProperty({
    type: String,
    enum: ['box-count-v2'],
    example: 'box-count-v2',
  })
  formulaVersion!: 'box-count-v2';
}

/** Read-only historical v1 snapshots; never accepted by a new request. */
export class LegacyBoxCalculatorSnapshotDto {
  @ApiPropertyOptional({
    type: Number,
    minimum: 0.01,
    maximum: 10_000,
    deprecated: true,
  })
  areaM2?: number;

  @ApiPropertyOptional({ type: Number, minimum: 1, maximum: 200 })
  roomsCount?: number;

  @ApiProperty({
    enum: BOX_CALCULATOR_DENSITIES,
    enumName: 'BoxCalculatorDensity',
  })
  density!: BoxCalculatorDensity;

  @ApiProperty({ type: Number, minimum: 1 })
  estimatedQuantity!: number;

  @ApiProperty({ type: Number, minimum: 1 })
  selectedQuantity!: number;

  @ApiProperty({
    type: String,
    enum: ['box-count-v1'],
    example: 'box-count-v1',
  })
  formulaVersion!: 'box-count-v1';
}
