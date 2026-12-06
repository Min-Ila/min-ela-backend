import { ApiPropertyOptional, PickType } from '@nestjs/swagger';
import { Transform, type TransformFnParams } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsString,
  Length,
  Matches,
  Max,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';

import { PackagePropertyCategory } from '../entities/package.entity.js';
import { UpdateServiceDto } from './update-service.dto.js';

const maxInteger = 2_147_483_647;
const positiveArea = /^(?!0{1,8}(?:\.0{1,2})?$)[0-9]{1,8}(?:\.[0-9]{1,2})?$/;

export class UpdatePackageDto extends PickType(UpdateServiceDto, [
  'nameEn',
  'description',
  'displayOrder',
  'imageFileId',
  'isActive',
] as const) {
  @ApiPropertyOptional({ minLength: 1, maxLength: 150 })
  @Transform(({ value }: TransformFnParams): unknown =>
    typeof value === 'string' ? value.trim() : value,
  )
  @ValidateIf(
    (patch: UpdatePackageDto, value: unknown) =>
      value !== undefined ||
      Object.entries(patch).every(
        ([key, field]) => key === 'reason' || field === undefined,
      ),
  )
  @IsString({
    message: ({ value }) =>
      value === undefined
        ? 'Provide at least one editable field'
        : 'nameAr must be a string',
  })
  @Length(1, 150)
  nameAr?: string;

  @ApiPropertyOptional({
    minLength: 1,
    description: 'Required for image changes',
  })
  @Transform(({ value }: TransformFnParams): unknown =>
    typeof value === 'string' ? value.trim() : value,
  )
  @ValidateIf(
    (patch: UpdatePackageDto, value: unknown) =>
      value !== undefined || patch.imageFileId !== undefined,
  )
  @IsString()
  @MinLength(1)
  reason?: string;

  @ApiPropertyOptional({ enum: PackagePropertyCategory, nullable: true })
  @ValidateIf((_patch, value: unknown) => value !== undefined && value !== null)
  @IsEnum(PackagePropertyCategory)
  propertyCategory?: PackagePropertyCategory | null;

  @ApiPropertyOptional({ type: String, nullable: true, example: '50.25' })
  @ValidateIf((_patch, value: unknown) => value !== undefined && value !== null)
  @Matches(positiveArea, {
    message: 'minAreaM2 must be a positive DECIMAL(10,2) string',
  })
  minAreaM2?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, example: '125.00' })
  @ValidateIf((_patch, value: unknown) => value !== undefined && value !== null)
  @Matches(positiveArea, {
    message: 'maxAreaM2 must be a positive DECIMAL(10,2) string',
  })
  maxAreaM2?: string | null;

  @ApiPropertyOptional({
    type: 'integer',
    minimum: 0,
    maximum: maxInteger,
    nullable: true,
  })
  @ValidateIf((_patch, value: unknown) => value !== undefined && value !== null)
  @IsInt()
  @Min(0)
  @Max(maxInteger)
  minRooms?: number | null;

  @ApiPropertyOptional({
    type: 'integer',
    minimum: 0,
    maximum: maxInteger,
    nullable: true,
  })
  @ValidateIf((_patch, value: unknown) => value !== undefined && value !== null)
  @IsInt()
  @Min(0)
  @Max(maxInteger)
  maxRooms?: number | null;

  @ApiPropertyOptional()
  @ValidateIf((_patch, value: unknown) => value !== undefined)
  @IsBoolean()
  inspectionRequired?: boolean;

  @ApiPropertyOptional({ type: 'integer', minimum: 0, maximum: maxInteger })
  @ValidateIf((_patch, value: unknown) => value !== undefined)
  @IsInt()
  @Min(0)
  @Max(maxInteger)
  includedBoxes?: number;

  @ApiPropertyOptional({ type: 'integer', minimum: 0, maximum: maxInteger })
  @ValidateIf((_patch, value: unknown) => value !== undefined)
  @IsInt()
  @Min(0)
  @Max(maxInteger)
  includedTrips?: number;

  @ApiPropertyOptional({ type: 'integer', minimum: 0, maximum: maxInteger })
  @ValidateIf((_patch, value: unknown) => value !== undefined)
  @IsInt()
  @Min(0)
  @Max(maxInteger)
  includedRentalDays?: number;

  @ApiPropertyOptional()
  @ValidateIf((_patch, value: unknown) => value !== undefined)
  @IsBoolean()
  includesPacking?: boolean;

  @ApiPropertyOptional()
  @ValidateIf((_patch, value: unknown) => value !== undefined)
  @IsBoolean()
  includesDisassembly?: boolean;

  @ApiPropertyOptional()
  @ValidateIf((_patch, value: unknown) => value !== undefined)
  @IsBoolean()
  includesAssembly?: boolean;

  @ApiPropertyOptional()
  @ValidateIf((_patch, value: unknown) => value !== undefined)
  @IsBoolean()
  includesArrangement?: boolean;
}
