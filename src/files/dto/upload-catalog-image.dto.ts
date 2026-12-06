import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, type TransformFnParams } from 'class-transformer';
import {
  IsEnum,
  IsIn,
  IsInt,
  IsString,
  Length,
  Matches,
  Max,
  Min,
  ValidateIf,
} from 'class-validator';

import {
  CATALOG_IMAGE_MIME_TYPES,
  CatalogImagePurpose,
  MAX_CATALOG_IMAGE_BYTES,
} from '../constants/catalog-image-policy.js';

export class UploadCatalogImageDto {
  @ApiProperty({ enum: CATALOG_IMAGE_MIME_TYPES })
  @IsIn(CATALOG_IMAGE_MIME_TYPES)
  mimeType: string;

  @ApiProperty({
    type: 'integer',
    minimum: 1,
    maximum: MAX_CATALOG_IMAGE_BYTES,
  })
  @Transform(({ value }: TransformFnParams): unknown =>
    typeof value === 'string' && /^[0-9]+$/.test(value) ? Number(value) : value,
  )
  @IsInt()
  @Min(1)
  @Max(MAX_CATALOG_IMAGE_BYTES)
  sizeBytes: number;

  @ApiProperty({ enum: CatalogImagePurpose })
  @IsEnum(CatalogImagePurpose)
  purpose: CatalogImagePurpose;

  @ApiPropertyOptional({ pattern: '^[0-9a-fA-F]{64}$' })
  @ValidateIf((_body, value: unknown) => value !== undefined)
  @IsString()
  @Length(64, 64)
  @Matches(/^[0-9a-f]{64}$/i)
  checksum?: string;
}
