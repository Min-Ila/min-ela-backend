import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, type TransformFnParams } from 'class-transformer';
import {
  IsInt,
  IsBoolean,
  IsString,
  IsUUID,
  Length,
  Max,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';

const maxDisplayOrder = 2_147_483_647;

function trimString({ value }: TransformFnParams): unknown {
  return typeof value === 'string' ? value.trim() : value;
}

export class UpdateServiceDto {
  @ApiPropertyOptional({ minLength: 1, maxLength: 150 })
  @Transform(trimString)
  // Validate this field when the patch is empty so an empty body fails validation.
  @ValidateIf(
    (patch: UpdateServiceDto, value: unknown) =>
      value !== undefined ||
      (patch.nameEn === undefined &&
        patch.description === undefined &&
        patch.displayOrder === undefined &&
        patch.imageFileId === undefined &&
        patch.isActive === undefined),
  )
  @IsString({
    message: ({ value }) =>
      value === undefined
        ? 'Provide at least one editable field'
        : 'nameAr must be a string',
  })
  @Length(1, 150)
  nameAr?: string;

  @ApiPropertyOptional({ minLength: 1, maxLength: 150 })
  @Transform(trimString)
  @ValidateIf((_patch, value: unknown) => value !== undefined)
  @IsString()
  @Length(1, 150)
  nameEn?: string;

  @ApiPropertyOptional({ minLength: 1 })
  @Transform(trimString)
  @ValidateIf((_patch, value: unknown) => value !== undefined)
  @IsString()
  @MinLength(1)
  description?: string;

  @ApiPropertyOptional({
    type: 'integer',
    minimum: 0,
    maximum: maxDisplayOrder,
  })
  @ValidateIf((_patch, value: unknown) => value !== undefined)
  @IsInt()
  @Min(0)
  @Max(maxDisplayOrder)
  displayOrder?: number;

  @ApiPropertyOptional({ type: String, format: 'uuid', nullable: true })
  @ValidateIf((_patch, value: unknown) => value !== undefined && value !== null)
  @IsUUID()
  imageFileId?: string | null;

  @ApiPropertyOptional({ type: Boolean })
  @ValidateIf((_patch, value: unknown) => value !== undefined)
  @IsBoolean()
  isActive?: boolean;
}
