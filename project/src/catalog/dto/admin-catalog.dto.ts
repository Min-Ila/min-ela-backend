import {
  ApiProperty,
  ApiPropertyOptional,
  IntersectionType,
  OmitType,
} from '@nestjs/swagger';
import { Transform, type TransformFnParams } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsString,
  Max,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';

import { maxCatalogId, parseCatalogId } from './public-catalog-params.dto.js';
import { UpdatePackageDto } from './update-package.dto.js';

export class AdminPackagesQueryDto {
  @ApiPropertyOptional({ type: 'integer', minimum: 1, maximum: maxCatalogId })
  @Transform(parseCatalogId)
  @ValidateIf((_query, value: unknown) => value !== undefined)
  @IsInt()
  @Min(1)
  @Max(maxCatalogId)
  serviceId?: number;

  @ApiPropertyOptional({ type: Boolean })
  @Transform(({ value }: TransformFnParams): unknown =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @ValidateIf((_query, value: unknown) => value !== undefined)
  @IsBoolean()
  isActive?: boolean;
}

class PackageUpdateReasonDto {
  @ApiProperty({ minLength: 1 })
  @Transform(({ value }: TransformFnParams): unknown =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MinLength(1)
  reason: string;
}

export class AdminUpdatePackageDto extends IntersectionType(
  OmitType(UpdatePackageDto, ['reason']),
  PackageUpdateReasonDto,
) {}
